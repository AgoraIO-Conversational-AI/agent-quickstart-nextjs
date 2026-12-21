import assert from "node:assert/strict";
import test from "node:test";

import {
  CALL_INPUT_ERROR,
  V3RouteError,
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
  url: "https://agents.api.agora.io/",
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
  const params = new URLSearchParams("limit=10&cursor=abc&status=running,stopped&foo=bar&started_after=5");
  assert.deepEqual(listQuery("sessions", params), {
    limit: 10,
    cursor: "abc",
    status: "running,stopped",
    started_after: 5,
  });
  assert.deepEqual(listQuery("agents", params), { limit: 10, cursor: "abc" });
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
    ["list", "create", "get", "update", "delete", "stop", "pause"].map((name) => [name, record(name)]),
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

test("the API's success status reaches the proxy", async () => {
  const { client } = await mockClient(() => Response.json({ agent_id: "a1", agent_name: "x" }, { status: 201 }));
  const statuses = [];
  const onStatus = (status) => statuses.push(status);
  const created = await executeV3Operation(client, { resource: "agents", op: "create" }, { agent_name: "x" }, {}, { onStatus });
  assert.equal(created.agent_id, "a1");
  assert.deepEqual(statuses, [201]);
});

test("sessions use agentSessionId and stop without a body", async () => {
  const calls = [];
  const v3 = { sessions: fakeResource(calls) };
  await executeV3Operation(v3, { resource: "sessions", id: "s1", op: "stop" });
  assert.deepEqual(calls, [["stop", { agentSessionId: "s1" }]]);
});

/** A real SDK client whose requests go to `respond` instead of the network. */
async function mockClient(respond) {
  const { AgoraClient } = await import("agora-agents");
  const requests = [];
  const client = new AgoraClient({
    appId: "project",
    customerId: "customer",
    customerSecret: "secret",
    v3: { baseUrl: "https://agents.api.agora.io" },
    fetch: async (url, init) => {
      const request = new Request(url, init);
      requests.push(request);
      return respond(request);
    },
  });
  return { client, requests };
}

test("secret and campaign creation forward an optional Idempotency-Key; other writes ignore it", async () => {
  const headers = new Headers({ "Idempotency-Key": " key-1 " });
  assert.equal(idempotencyKeyFor({ resource: "secrets", op: "create" }, headers), "key-1");
  assert.equal(idempotencyKeyFor({ resource: "campaigns", op: "create" }, headers), "key-1");
  assert.equal(idempotencyKeyFor({ resource: "numbers", op: "create" }, headers), undefined);
  assert.equal(idempotencyKeyFor({ resource: "secrets", op: "update" }, headers), undefined);
  assert.equal(idempotencyKeyFor({ resource: "secrets", op: "create" }, new Headers()), undefined);

  const { client, requests } = await mockClient(() => Response.json({ name: "prod", keys: ["k"] }, { status: 201 }));
  const body = { name: "prod", secrets: { k: "v" } };
  await executeV3Operation(client, { resource: "secrets", op: "create" }, body, {}, { idempotencyKey: "key-1" });
  await executeV3Operation(client, { resource: "secrets", op: "create" }, body);
  assert.deepEqual(requests.map((r) => r.headers.get("idempotency-key")), ["key-1", null]);
  assert.deepEqual(await requests[0].json(), body);
});

test("the SDK sends campaign and agent bodies unchanged", async () => {
  const { client, requests } = await mockClient(() => Response.json({}, { headers: { ETag: '"v1"' } }));
  const campaign = {
    name: "Follow-up",
    agent_id: "3f6c2a9e-8d1b-4e7a-9c55-0b2f7d1e4a10",
    transport: { type: "telephony", from: ["92e68758-3d3a-4f27-8b93-3fd8d834467c"] },
    contacts: [{ phone: "+12025550123" }, { phone: "alice.smith" }],
    schedule: { mode: "immediate" },
  };
  await executeV3Operation(client, { resource: "campaigns", op: "create" }, campaign);
  assert.deepEqual(await requests[0].json(), campaign);

  // Nulls clear saved values, so they must survive the trip.
  const patch = {
    pipeline: {
      llm: { url: null, headers: null, credential: { mode: "managed" } },
      tts: { credential: { mode: "byok", fields: { key: "$secrets.providers.key" } } },
    },
  };
  await executeV3Operation(client, { resource: "agents", id: "a1", op: "update" }, patch);
  assert.equal(requests.at(-1).method, "PATCH");
  assert.deepEqual(await requests.at(-1).json(), patch);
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
    transport: {
      type: "telephony",
      from: "n",
      to: "+15551234567",
      call_policy: { end_call: { on_user_request: true } },
    },
    lifecycle: { idle_timeout_ms: 120000, max_duration_ms: 300000 },
    labels: { source: "quickstart", agent_id: "a" },
  });
  const off = parseCallInput({ to: "+15551234567", agentId: "a", phoneNumberId: "n", hangUpOnGoodbye: false });
  assert.deepEqual(callSessionRequest(off).transport.call_policy, { end_call: { on_user_request: false } });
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

for (const [name, baseUrl, base] of [
  ["the default host", undefined, "https://agents.api.agora.io/v1/projects/project/sessions"],
  ["another origin", "https://preview.ai.agora.io", "https://preview.ai.agora.io/conversational-ai/v1/projects/project/sessions"],
]) test(`PSTN uses Basic auth and retrieves the session by its runtime ID on ${name}`, async (t) => {
  // Check the SDK's own default, not an origin set in the shell.
  const envBaseUrl = process.env.AGORA_AGENTS_V3_BASE_URL;
  delete process.env.AGORA_AGENTS_V3_BASE_URL;
  t.after(() => {
    if (envBaseUrl !== undefined) process.env.AGORA_AGENTS_V3_BASE_URL = envBaseUrl;
  });
  const { AgoraClient } = await import("agora-agents");
  const requests = [];
  const client = new AgoraClient({
    appId: "project",
    customerId: "customer",
    customerSecret: "secret",
    v3: { baseUrl },
    fetch: async (url, init) => {
      requests.push(new Request(url, init));
      return Response.json({
        agent_session_id: "runtime",
        status: String(url).endsWith(":stop") ? "stopping" : "running",
        create_ts: 123,
      });
    },
  });
  const input = callSessionRequest({ to: "+15551234567", agentId: "3f6c2a9e-8d1b-4e7a-9c55-0b2f7d1e4a10", phoneNumberId: "92e68758-3d3a-4f27-8b93-3fd8d834467c" });
  const session = await client.sessions.start(input);
  const detail = await executeV3Operation(client, resolveV3Operation("GET", ["sessions", session.agent_session_id]));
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

test("reject malformed phone numbers before dialing", () => {
  for (const to of ["+", "+01", "+1234567890123456", "+1-555"]) {
    assert.equal(parseCallInput({ to, agentId: "a", phoneNumberId: "n" }), null);
  }
});

test("history uses saved IDs and recognizes terminal statuses in any case", async () => {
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

test("the call panel offers End session only while it can work, and explains failures", async () => {
  const { failureText, sessionCanStop } = await import("../src/components/session-state.mjs");
  for (const status of ["idle", "starting", "running", "RUNNING"]) assert.ok(sessionCanStop(status), status);
  for (const status of ["stopping", "STOPPING", "stopped", "failed", undefined]) {
    assert.equal(sessionCanStop(status), false, String(status));
  }
  assert.equal(failureText({ code: "runtime_error", provider: "openai", message: "Bad key" }), "runtime_error (openai): Bad key");
  assert.equal(failureText({ code: "runtime_error", message: "Failed" }), "runtime_error: Failed");
  assert.equal(failureText(null), "");
});

test("speak, inject and interrupt reach the session with valid bodies only", async () => {
  const receipt = { agent_session_id: "runtime", channel: "ch", start_ts: 1 };
  const { client, requests } = await mockClient(() => Response.json(receipt));
  const run = (action, body) =>
    executeV3Operation(client, resolveV3Operation("POST", ["sessions", "runtime", action]), body);
  const base = "https://agents.api.agora.io/v1/projects/project/sessions/runtime";
  const speak = { text: "é".repeat(256), if_busy: "queue" }; // exactly 512 bytes
  const inject = { messages: [{ role: "user", content: "Summarize" }], if_busy: { listening: "merge" } };
  assert.deepEqual(await run("speak", speak), receipt);
  assert.deepEqual(await run("inject", inject), receipt);
  assert.deepEqual(await run("interrupt", { ignored: true }), receipt);
  assert.deepEqual(requests.map((r) => [r.method, r.url]), [
    ["POST", `${base}:speak`],
    ["POST", `${base}:inject`],
    ["POST", `${base}:interrupt`],
  ]);
  assert.deepEqual(await requests[0].json(), speak);
  assert.deepEqual(await requests[1].json(), inject);
  assert.equal(await requests[2].text(), "");

  requests.length = 0;
  for (const [action, body] of [
    ["speak", undefined],
    ["speak", { text: " " }],
    ["speak", { text: "é".repeat(257) }],
    ["speak", { text: "Hi", if_busy: "later" }],
    // The browser cannot retarget an action at another session or project.
    ["speak", { text: "Hi", agentSessionId: "other" }],
    ["speak", { text: "Hi", appid: "other" }],
    ["inject", { messages: [] }],
    ["inject", { messages: [{ role: "system", content: "Hi" }] }],
    ["inject", { text: "Hi" }],
  ]) {
    const error = await run(action, body).then(() => null, (caught) => caught);
    assert.equal(v3ErrorResponse(error).status, 400, `${action} ${JSON.stringify(body)}`);
  }
  assert.equal(requests.length, 0);
});

test("the speak box counts UTF-8 bytes", async () => {
  const { canSpeak, utf8ByteLength } = await import("../src/components/session-state.mjs");
  assert.equal(utf8ByteLength("é"), 2);
  assert.ok(canSpeak("é".repeat(256)));
  assert.equal(canSpeak("é".repeat(257)), false);
  assert.equal(canSpeak("  "), false);
});
