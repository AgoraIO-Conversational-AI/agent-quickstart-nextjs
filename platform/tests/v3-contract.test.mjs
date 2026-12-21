import assert from "node:assert/strict";
import test from "node:test";

import {
  CALL_INPUT_ERROR,
  V3RouteError,
  V3_BODY_OPERATIONS,
  callSessionRequest,
  executeV3Operation,
  idempotencyKeyFor,
  listQuery,
  parseCallInput,
  resolveV3Operation,
  v3ErrorResponse,
  validateV3Body,
} from "../src/lib/v3-contract.mjs";
import {
  AgoraClient,
  Area,
  IdempotencyKeyConflictError,
  PreconditionFailedError,
  V3ConfigurationError,
  V3ConnectionError,
  V3Error,
  V3TimeoutError,
  V3ValidationError,
} from "agora-agents";

const rawResponse = (status, headers = {}) => ({
  status,
  statusText: "",
  url: "https://preview.ai.agora.io/",
  redirected: false,
  type: "basic",
  headers: new Headers(headers),
});

test("route table maps methods to v3 operations", () => {
  assert.deepEqual(resolveV3Operation("GET", ["agents"]), { resource: "agents", op: "list" });
  assert.deepEqual(resolveV3Operation("POST", ["numbers"]), { resource: "numbers", op: "create" });
  assert.deepEqual(resolveV3Operation("PATCH", ["campaigns", "c1"]), { resource: "campaigns", id: "c1", op: "update" });
  assert.deepEqual(resolveV3Operation("DELETE", ["secrets", "prod"]), { resource: "secrets", id: "prod", op: "delete" });
  assert.deepEqual(resolveV3Operation("POST", ["campaigns", "c1", "pause"]), { resource: "campaigns", id: "c1", op: "pause" });
  assert.deepEqual(resolveV3Operation("POST", ["sessions", "s1", "stop"]), { resource: "sessions", id: "s1", op: "stop" });
  assert.deepEqual(resolveV3Operation("GET", ["sessions", "s1"]), { resource: "sessions", id: "s1", op: "get" });
  for (const action of ["speak", "inject", "interrupt"]) {
    assert.deepEqual(resolveV3Operation("POST", ["sessions", "s1", action]), { resource: "sessions", id: "s1", op: action });
  }
  assert.deepEqual([...V3_BODY_OPERATIONS].sort(), ["create", "inject", "speak", "update"]);
});

test("route table rejects unsupported resources and methods", () => {
  const status = (method, parts) => {
    try {
      resolveV3Operation(method, parts);
    } catch (error) {
      assert.ok(error instanceof V3RouteError);
      return error.status;
    }
    return 200;
  };
  assert.equal(status("GET", ["credentials"]), 404);
  assert.equal(status("GET", []), 404);
  assert.equal(status("POST", ["sessions"]), 405);
  assert.equal(status("PATCH", ["sessions", "s1"]), 405);
  assert.equal(status("DELETE", ["sessions", "s1"]), 405);
  assert.equal(status("GET", ["sessions", "s1", "stop"]), 405);
  assert.equal(status("GET", ["sessions", "s1", "speak"]), 405);
  assert.equal(status("POST", ["sessions", "s1", "think"]), 404);
  assert.equal(status("POST", ["agents", "a1", "speak"]), 404);
  assert.equal(status("POST", ["agents", "a1", "pause"]), 404);
  assert.throws(() => resolveV3Operation("POST", ["agents", "a1", "pause"]), /Unknown API endpoint/);
  assert.throws(() => resolveV3Operation("GET", ["agents", "a1", "x", "y"]), /Unknown API endpoint/);
  assert.equal(status("PUT", ["agents", "a1"]), 405);
});

test("list query keeps only documented keys and parses integers", () => {
  const params = new URLSearchParams("limit=10&cursor=abc&status=RUNNING,STOPPED&foo=bar&started_after=5&order=create_ts.asc");
  // GA session statuses are lowercase, and GET /sessions has no `order` parameter.
  assert.deepEqual(listQuery("sessions", params), {
    limit: 10,
    cursor: "abc",
    status: "running,stopped",
    started_after: 5,
  });
  assert.deepEqual(listQuery("agents", params), { limit: 10, cursor: "abc", order: "create_ts.asc" });
  assert.throws(() => listQuery("agents", new URLSearchParams("limit=x")), V3RouteError);
});

function fakeResource(calls, etag = '"v1"') {
  const record = (name) => (request) => {
    calls.push([name, request]);
    const promise = Promise.resolve({ ok: true });
    promise.withRawResponse = async () => ({
      data: { ok: true },
      rawResponse: { headers: new Headers({ etag }) },
    });
    return promise;
  };
  return Object.fromEntries(
    ["list", "create", "get", "update", "delete", "stop", "pause", "speak", "inject", "interrupt"].map((name) => [name, record(name)]),
  );
}

test("conditional writes read the current ETag first", async () => {
  const calls = [];
  const v3 = { agents: fakeResource(calls), secrets: fakeResource(calls) };
  await executeV3Operation(v3, { resource: "agents", id: "a1", op: "update" }, { agent_name: "x" });
  assert.deepEqual(calls, [
    ["get", { id: "a1" }],
    ["update", { agent_name: "x", id: "a1", ifMatch: '"v1"' }],
  ]);

  calls.length = 0;
  await executeV3Operation(v3, { resource: "secrets", id: "prod", op: "delete" });
  assert.deepEqual(calls, [
    ["get", { name: "prod" }],
    ["delete", { name: "prod", ifMatch: '"v1"' }],
  ]);

  calls.length = 0;
  await executeV3Operation(v3, { resource: "secrets", id: "prod", op: "update" }, { secrets: { k: null } });
  assert.deepEqual(calls, [["update", { secrets: { k: null }, name: "prod" }]]);
});

test("sessions use agentSessionId and stop without a body", async () => {
  const calls = [];
  const v3 = { sessions: fakeResource(calls) };
  await executeV3Operation(v3, { resource: "sessions", id: "s1", op: "stop" });
  await executeV3Operation(v3, { resource: "sessions", id: "s1", op: "interrupt" }, { ignored: true });
  await executeV3Operation(v3, { resource: "sessions", id: "s1", op: "speak" }, { text: "Hi", if_busy: "queue" });
  await executeV3Operation(v3, { resource: "sessions", id: "s1", op: "inject" }, {
    messages: [{ role: "user", content: "Hello" }],
  });
  assert.deepEqual(calls, [
    ["stop", { agentSessionId: "s1" }],
    ["interrupt", { agentSessionId: "s1" }],
    ["speak", { text: "Hi", if_busy: "queue", agentSessionId: "s1" }],
    ["inject", { messages: [{ role: "user", content: "Hello" }], agentSessionId: "s1" }],
  ]);
  // The browser can never retarget the action at another session or project.
  for (const key of ["agentSessionId", "appid"]) {
    await assert.rejects(
      executeV3Operation(v3, { resource: "sessions", id: "s1", op: "speak" }, { text: "Hi", [key]: "evil" }),
      (error) => error instanceof V3RouteError && error.status === 400,
    );
  }
});

test("secret creation forwards an optional Idempotency-Key; other writes ignore it", async () => {
  const headers = new Headers({ "Idempotency-Key": " key-1 " });
  assert.equal(idempotencyKeyFor({ resource: "secrets", op: "create" }, headers), "key-1");
  assert.equal(idempotencyKeyFor({ resource: "numbers", op: "create" }, headers), undefined);
  assert.equal(idempotencyKeyFor({ resource: "secrets", op: "update" }, headers), undefined);
  assert.equal(idempotencyKeyFor({ resource: "secrets", op: "create" }, new Headers()), undefined);

  const calls = [];
  const v3 = { secrets: fakeResource(calls), numbers: fakeResource(calls) };
  await executeV3Operation(v3, { resource: "secrets", op: "create" }, { name: "prod", secrets: { k: "v" } }, {}, { idempotencyKey: "key-1" });
  await executeV3Operation(v3, { resource: "numbers", op: "create" }, { number: "+15551234567" }, {}, { idempotencyKey: "key-1" });
  assert.deepEqual(calls, [
    ["create", { name: "prod", secrets: { k: "v" }, idempotencyKey: "key-1" }],
    ["create", { number: "+15551234567" }],
  ]);

  const { client, requests } = mockClient(() => Response.json({ name: "prod", keys: ["k"] }, { status: 201 }));
  await executeV3Operation(client, { resource: "secrets", op: "create" }, { name: "prod", secrets: { k: "v" } }, {}, { idempotencyKey: "key-1" });
  assert.equal(requests[0].headers.get("idempotency-key"), "key-1");
  assert.deepEqual(await requests[0].json(), { name: "prod", secrets: { k: "v" } });
});

test("errors map by SDK category to the shared response shape", () => {
  const body = { detail: "stale", reason: "PreconditionFailed" };
  const stale = new PreconditionFailedError(body, rawResponse(412, { "Agora-Request-Id": "r1" }), async () => ({}));
  assert.deepEqual(v3ErrorResponse(stale), {
    status: 412,
    body: { error: "stale", reason: "PreconditionFailed", requestId: "r1", details: body },
  });
  const missing = new V3Error(404, { reason: "AgentNotFound" }, rawResponse(404));
  assert.deepEqual(v3ErrorResponse(missing).body, {
    error: "AgentNotFound",
    reason: "AgentNotFound",
    requestId: null,
    details: { reason: "AgentNotFound" },
  });
  // A 2xx response that violates the API contract is the upstream's fault: 502, never a 2xx.
  const violation = new V3Error(200, "<html>", rawResponse(200, { "Agora-Request-Id": "r2" }), {
    message: "v3 response is not valid JSON (200)",
  });
  const mapped = v3ErrorResponse(violation);
  assert.equal(mapped.status, 502);
  assert.equal(mapped.body.requestId, "r2");
  assert.match(mapped.body.error, /invalid response/);

  assert.deepEqual(v3ErrorResponse(new V3ValidationError("bad uid")), { status: 400, body: { error: "bad uid" } });
  assert.deepEqual(v3ErrorResponse(new V3ConfigurationError("Missing AGORA_APP_ID")), {
    status: 500,
    body: { error: "Missing AGORA_APP_ID" },
  });
  assert.equal(v3ErrorResponse(new V3TimeoutError("timed out")).status, 504);
  const quiet = { warn: console.warn, error: console.error };
  console.warn = () => {};
  console.error = () => {};
  try {
    assert.equal(v3ErrorResponse(new V3ConnectionError("refused", { cause: new Error("ECONNREFUSED") })).status, 502);
    for (const unexpected of [new TypeError("x is undefined"), new Error("plain")]) {
      assert.deepEqual(v3ErrorResponse(unexpected), { status: 500, body: { error: "Internal server error." } });
    }
  } finally {
    Object.assign(console, quiet);
  }
  const duplicate = new IdempotencyKeyConflictError({ reason: "IdempotencyKeyConflict" }, rawResponse(409, { "Agora-Request-Id": "r3" }));
  const conflict = v3ErrorResponse(duplicate);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.reason, "IdempotencyKeyConflict");
  assert.equal(conflict.body.requestId, "r3");
  assert.match(conflict.body.error, /same Idempotency-Key/);
  assert.deepEqual(v3ErrorResponse(new V3RouteError(405, "Method not allowed")), {
    status: 405,
    body: { error: "Method not allowed" },
  });
});

test("call input requires E.164 and v3 identifiers", () => {
  assert.equal(parseCallInput({ to: "15551234567", agentId: "a", phoneNumberId: "n" }), null);
  assert.equal(parseCallInput({ to: "+15551234567", agentId: "a", phoneNumberId: 42 }), null);
  assert.equal(parseCallInput(null), null);
  assert.ok(CALL_INPUT_ERROR.includes("v3 agentId"));
  const input = parseCallInput({ to: " +15551234567 ", agentId: "a", phoneNumberId: "n" });
  assert.deepEqual(callSessionRequest(input), {
    agent_id: "a",
    transport: { type: "telephony", from: "n", to: "+15551234567" },
    lifecycle: { idle_timeout_ms: 120000, max_duration_ms: 300000 },
    labels: { source: "quickstart", agent_id: "a" },
  });
});

test("bodies accept only documented fields, never server-owned SDK options", async () => {
  for (const key of ["appid", "id", "agentSessionId", "ifMatch", "ifNoneMatch", "idempotencyKey", "unknown_field"]) {
    assert.throws(
      () => validateV3Body("agents", "create", { agent_name: "x", [key]: "evil" }),
      (error) => error instanceof V3RouteError && error.status === 400 && error.message.includes(key),
    );
  }
  assert.throws(() => validateV3Body("agents", "create", []), (error) => error.status === 400);
  assert.throws(() => validateV3Body("agents", "create", null), (error) => error.status === 400);
  assert.throws(() => validateV3Body("secrets", "update", { name: "prod", secrets: {} }), (error) => error.status === 400);
  assert.deepEqual(validateV3Body("secrets", "create", { name: "prod", secrets: { k: "v" } }), { name: "prod", secrets: { k: "v" } });

  const calls = [];
  const v3 = { agents: fakeResource(calls) };
  await assert.rejects(
    executeV3Operation(v3, { resource: "agents", op: "create" }, { appid: "other-project" }),
    V3RouteError,
  );
  assert.equal(calls.length, 0);
});

const BASE = "https://preview.ai.agora.io/conversational-ai/v1/projects/project/sessions";

function mockClient(respond) {
  const requests = [];
  const client = new AgoraClient({
    area: Area.US,
    appId: "project",
    customerId: "customer",
    customerSecret: "secret",
    v3: { baseUrl: "https://preview.ai.agora.io" },
    fetch: async (url, init) => {
      const request = new Request(url, init);
      requests.push(request);
      return respond(request.clone(), init);
    },
  });
  return { client, requests };
}

/** The unified Clause GA `Session`. */
function gaSession(status, extra = {}) {
  return {
    agent_session_id: "runtime",
    agent_name: "Support",
    agent_id: "3f6c2a9e-8d1b-4e7a-9c55-0b2f7d1e4a10",
    status,
    create_ts: 123,
    start_ts: status === "starting" ? null : 124,
    stop_ts: null,
    labels: { source: "quickstart" },
    failure: null,
    ...extra,
  };
}

test("PSTN uses Basic auth and retrieves the session by its runtime ID", async () => {
  const { client, requests } = mockClient((request) => {
    const url = request.url;
    if (request.method === "POST" && url === BASE) return Response.json(gaSession("starting"), { status: 201 });
    return Response.json(gaSession(url.endsWith(":stop") ? "stopping" : "running"));
  });
  const input = callSessionRequest({ to: "+15551234567", agentId: "3f6c2a9e-8d1b-4e7a-9c55-0b2f7d1e4a10", phoneNumberId: "92e68758-3d3a-4f27-8b93-3fd8d834467c" });
  const session = await client.sessions.start(input);
  // Clause GA: 201 Created with the unified, lowercase Session.
  assert.equal(session.status, "starting");
  assert.equal(session.stop_ts, null);
  assert.equal(session.failure, null);
  const detail = await executeV3Operation(client, resolveV3Operation("GET", ["sessions", session.agent_session_id]));
  const base = BASE;
  const stopping = await executeV3Operation(client, resolveV3Operation("POST", ["sessions", session.agent_session_id, "stop"]));
  assert.equal(stopping.status, "stopping");
  assert.deepEqual(requests.map(r => [r.method, r.url]), [["POST", base], ["GET", base + "/runtime"], ["POST", base + "/runtime:stop"]]);
  assert.equal(requests[2].body, null);
  assert.deepEqual(await requests[0].json(), input);
  for (const req of requests) {
    assert.equal(req.headers.get("authorization"), "Basic " + btoa("customer:secret"));
  }
  assert.equal(detail.status, "running");
});

test("session actions hit :speak, :inject and bodyless :interrupt and return receipts", async () => {
  const receipt = { agent_session_id: "runtime", channel: "ch", start_ts: 1 };
  const { client, requests } = mockClient(() => Response.json(receipt));
  const run = (action, body) =>
    executeV3Operation(client, resolveV3Operation("POST", ["sessions", "runtime", action]), body);
  assert.deepEqual(await run("speak", { text: "Hold on", if_busy: "queue", interruption: "off" }), receipt);
  assert.deepEqual(await run("inject", { messages: [{ role: "user", content: "Summarize" }], if_busy: { listening: "merge" } }), receipt);
  assert.deepEqual(await run("interrupt"), receipt);
  assert.deepEqual(requests.map((r) => [r.method, r.url]), [
    ["POST", BASE + "/runtime:speak"],
    ["POST", BASE + "/runtime:inject"],
    ["POST", BASE + "/runtime:interrupt"],
  ]);
  assert.deepEqual(await requests[0].json(), { text: "Hold on", if_busy: "queue", interruption: "off" });
  assert.deepEqual(await requests[1].json(), { messages: [{ role: "user", content: "Summarize" }], if_busy: { listening: "merge" } });
  assert.equal(requests[2].body, null);

  // :speak text is capped at 512 UTF-8 bytes; the SDK rejects longer text before any request.
  requests.length = 0;
  const tooLong = "é".repeat(257); // 514 bytes
  const error = await run("speak", { text: tooLong }).catch((caught) => caught);
  assert.ok(error instanceof V3ValidationError);
  assert.deepEqual(v3ErrorResponse(error), { status: 400, body: { error: "speak text must be at most 512 UTF-8 bytes" } });
  assert.equal(requests.length, 0);
});

test("upstream idempotency conflicts and timeouts map to 409 and 504", async () => {
  const conflict = mockClient(() =>
    Response.json({ reason: "IdempotencyKeyConflict", detail: "duplicate" }, { status: 409 }),
  );
  const error = await executeV3Operation(
    conflict.client,
    { resource: "secrets", op: "create" },
    { name: "prod", secrets: { k: "v" } },
    {},
    { idempotencyKey: "key-1" },
  ).catch((caught) => caught);
  assert.ok(error instanceof IdempotencyKeyConflictError);
  assert.equal(v3ErrorResponse(error).status, 409);

  // Node's fetch rejects with the abort reason; the SDK still reports V3TimeoutError.
  const slow = mockClient(
    (_request, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal.reason));
      }),
  );
  const timeout = await slow.client.sessions
    .get({ agentSessionId: "runtime" }, { timeoutInSeconds: 0.01, maxRetries: 0 })
    .catch((caught) => caught);
  assert.ok(timeout instanceof V3TimeoutError);
  assert.equal(v3ErrorResponse(timeout).status, 504);
});

test("reject malformed phone numbers before dialing", () => {
  for (const to of ["+", "+01", "+1234567890123456", "+1-555"]) {
    assert.equal(parseCallInput({ to, agentId: "a", phoneNumberId: "n" }), null);
  }
});

test("history uses saved IDs and recognizes terminal statuses across previews", async () => {
  const { sessionIsFinal, sessionMatchesAgent } = await import("../src/components/session-state.mjs");
  for (const status of ["stopped", "failed", "STOPPED", "FAILED"]) assert.ok(sessionIsFinal(status));
  for (const status of ["running", "stopping", undefined]) assert.equal(sessionIsFinal(status), false);
  const matches = session => sessionMatchesAgent(session, "a", "Support");
  assert.ok(matches({ agent_id: "a", agent_name: "Before rename" }));
  assert.ok(matches({ labels: { agent_id: "a" } }));
  assert.ok(matches({ agent_name: "Support" }));
  assert.equal(matches({ agent_id: "b", agent_name: "Support" }), false);
  assert.equal(matches({ agent_id: null, agent_name: "Support" }), false);
});
