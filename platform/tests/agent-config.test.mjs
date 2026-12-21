import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { isValidPhoneNumber } from "libphonenumber-js";

import {
  agentPatch,
  campaignContactsFromText,
  diffAgentPatch,
  isCampaignContact,
} from "../src/lib/agent-config.mjs";

const cascaded = (overrides = {}) => ({
  mode: "cascaded",
  asr: { vendor: "ares", language: "en-US", credential: { mode: "managed" } },
  llm: { vendor: "openai", model: "gpt-4o-mini", credential: { mode: "managed" } },
  tts: { vendor: "minimax", params: { voice_setting: { voice_id: "v", speed: 1 } }, credential: { mode: "managed" } },
  turn_detection: {
    start_of_speech: { type: "vad", prefix_padding_ms: 800 },
    end_of_speech: { type: "vad", silence_duration_ms: 480 },
  },
  silence_config: { enabled: true, action: "think", content: "still there?", timeout_ms: 10000 },
  ...overrides,
});

test("managed credentials are sent as {mode: managed} without fields", () => {
  const previous = {
    agent_name: "A",
    pipeline: cascaded({
      llm: { vendor: "openai", credential: { mode: "byok" }, url: "https://api.openai.com/v1/chat/completions" },
    }),
  };
  const patch = agentPatch(previous, {
    agent_name: "A",
    pipeline: cascaded({ llm: { vendor: "openai", credential: { mode: "managed", fields: null } } }),
  });
  assert.deepEqual(patch.pipeline.llm.credential, { mode: "managed" });
  assert.equal(patch.pipeline.llm.url, null);
  assert.ok(!JSON.stringify(patch).includes('"fields":null'));
});

test("write-only BYOK credentials are never diffed or cleared implicitly", () => {
  const previous = { pipeline: cascaded({ tts: { vendor: "minimax", params: {}, credential: { mode: "byok" } } }) };
  const kept = agentPatch(previous, { pipeline: cascaded({ tts: { vendor: "minimax", params: {} } }) });
  assert.equal("credential" in kept.pipeline.tts, false);
  const rotated = agentPatch(previous, {
    pipeline: cascaded({
      tts: { vendor: "minimax", params: {}, credential: { mode: "byok", fields: { api_key: "$secrets.p.k" } } },
    }),
  });
  assert.deepEqual(rotated.pipeline.tts.credential, { mode: "byok", fields: { api_key: "$secrets.p.k" } });
});

test("pipeline is never null or empty, and removed keys become null", () => {
  const previous = { agent_name: "A", greeting: { mode: "text", text: "Hi" }, pipeline: cascaded() };
  assert.deepEqual(agentPatch(previous, { agent_name: "B" }), { agent_name: "B", greeting: null });
  assert.deepEqual(agentPatch(previous, { agent_name: "B", greeting: null, pipeline: {} }), { agent_name: "B", greeting: null });
  assert.deepEqual(agentPatch(null, { agent_name: "B", pipeline: null }), { agent_name: "B" });
  assert.equal("pipeline" in agentPatch({ pipeline: null }, { agent_name: "B" }), false);
});

test("the read-only TTS model is never echoed back", () => {
  const previous = { pipeline: cascaded({ tts: { vendor: "minimax", model: "speech-2.8-turbo", params: {} } }) };
  const patch = agentPatch(previous, { pipeline: cascaded({ tts: { vendor: "minimax", params: {}, model: "x" } }) });
  assert.equal("model" in patch.pipeline.tts, false);
});

test("switching realtime to cascaded replaces turn detection and silence settings whole", () => {
  const realtime = {
    mode: "realtime",
    mllm: { vendor: "openai", model: "gpt-realtime", credential: { mode: "byok" }, max_history: 32 },
    turn_detection: { type: "server_vad", threshold: 0.5, start_of_speech_sensitivity: "high" },
    silence_config: { enabled: true, action: "speak", content: "Hello?", timeout_ms: 5000 },
  };
  const next = cascaded();
  const patch = agentPatch({ pipeline: realtime }, { pipeline: next });
  // The API drops the inactive mode's stages; never send `mllm: null`.
  assert.equal("mllm" in patch.pipeline, false);
  // No realtime members (type/threshold) leak into the cascaded turn detection as nulls.
  assert.deepEqual(patch.pipeline.turn_detection, next.turn_detection);
  assert.deepEqual(patch.pipeline.silence_config, next.silence_config);
  assert.equal(patch.pipeline.mode, "cascaded");
});

test("switching cascaded to realtime keeps turn detection on the pipeline, not on mllm", () => {
  const next = {
    mode: "realtime",
    mllm: { vendor: "openai", credential: { mode: "byok", fields: { api_key: "$secrets.p.k" } } },
    turn_detection: { type: "agora_vad", speaking_interrupt_duration_ms: 300 },
  };
  const patch = agentPatch({ pipeline: cascaded() }, { pipeline: next });
  assert.equal("asr" in patch.pipeline || "llm" in patch.pipeline || "tts" in patch.pipeline, false);
  assert.deepEqual(patch.pipeline.turn_detection, next.turn_detection);
  assert.equal(patch.pipeline.silence_config, null);
  assert.equal("turn_detection" in patch.pipeline.mllm, false);
});

test("cascaded edits still null removed turn-detection members", () => {
  const previous = {
    pipeline: cascaded({
      turn_detection: {
        speech_threshold: 0.5,
        start_of_speech: { type: "vad", prefix_padding_ms: 800 },
        end_of_speech: { type: "vad", silence_duration_ms: 480 },
      },
    }),
  };
  const patch = agentPatch(previous, { pipeline: cascaded() });
  assert.equal(patch.pipeline.turn_detection.speech_threshold, null);
});

test("diffAgentPatch sends only agent_name on rename and preserves unmanaged tools, mcp_servers, and VAD", () => {
  const baseline = {
    agent_name: "Support",
    instructions: "Be concise.",
    greeting: { mode: "text", text: "Hello" },
    variables: { outcome: { type: "str", extract: true, description: "Outcome" } },
    pipeline: {
      mode: "cascaded",
      asr: { vendor: "ares", language: "en-US", credential: { mode: "managed" } },
      llm: { vendor: "openai", model: "gpt-4o-mini", max_history: 10, credential: { mode: "managed" } },
      tts: { vendor: "minimax", params: { voice_setting: { voice_id: "v", speed: 1 } }, credential: { mode: "managed" } },
    },
  };
  const renamePatch = diffAgentPatch(baseline, {
    ...baseline,
    agent_name: "Billing Support",
  });
  assert.deepEqual(renamePatch, { agent_name: "Billing Support" });

  // Editing only LLM model emits only pipeline.llm.model (no tools: null, mcp_servers: null, or turn_detection reset).
  const modelPatch = diffAgentPatch(baseline, {
    ...baseline,
    pipeline: {
      ...baseline.pipeline,
      llm: { ...baseline.pipeline.llm, model: "gpt-4.1" },
    },
  });
  assert.deepEqual(modelPatch, { pipeline: { llm: { model: "gpt-4.1" } } });

  // Explicit clears on form-managed fields still send null (or false for variable booleans).
  const clearPatch = diffAgentPatch(baseline, {
    ...baseline,
    greeting: null,
    variables: { outcome: { type: "str", description: "Outcome" } },
  });
  assert.deepEqual(clearPatch, {
    greeting: null,
    variables: { outcome: { extract: false } },
  });
});

test("campaign contacts accept E.164 numbers and SIP usernames", () => {
  const valid = (value) => isCampaignContact(value, isValidPhoneNumber);
  for (const contact of ["+12025550123", "10086", "ext-1234", "alice.smith", "a".repeat(30)]) {
    assert.ok(valid(contact), contact);
  }
  for (const contact of ["", "+1", "+12", "-1234", "bad contact", "a".repeat(31), "sip:alice@example.com"]) {
    assert.equal(valid(contact), false, contact);
  }

  assert.deepEqual(campaignContactsFromText("+12025550123\n10086\nAlice,ext-1234\n+14155550100,Bob", isValidPhoneNumber), [
    { phone: "+12025550123" },
    { phone: "10086" },
    { phone: "ext-1234", values: { contact_name: "Alice" } },
    { phone: "+14155550100" },
  ]);
  assert.deepEqual(
    campaignContactsFromText("phone_number,first_name\n10086,Ann\n+12025550123,", isValidPhoneNumber),
    [{ phone: "10086", values: { first_name: "Ann" } }, { phone: "+12025550123" }],
  );
  assert.throws(() => campaignContactsFromText("phone_number\n+1", isValidPhoneNumber), /CSV row 2/);
  assert.throws(() => campaignContactsFromText("not a number", isValidPhoneNumber), /Recipient row 1/);
});

async function sourceFiles(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /\.(ts|tsx|mjs|json)$/.test(entry.name))
    .map((entry) => `${entry.parentPath}/${entry.name}`);
}

test("the retired humeai TTS vendor is not offered anywhere", async () => {
  for (const file of await sourceFiles(new URL("../src", import.meta.url).pathname)) {
    const text = await readFile(file, "utf8");
    assert.equal(/humeai|hume\.ai/i.test(text), false, `${file} still references humeai`);
  }
});

test("studio TTS defaults follow the GA contract", async () => {
  const fields = await readFile(new URL("../src/components/provider-config-fields.tsx", import.meta.url), "utf8");
  const sarvam = fields.match(/^\s*sarvam: \[f\("model".*$/m)?.[0] ?? "";
  assert.match(sarvam, /defaultValue: "bulbul:v3"/);
  // pitch and loudness are bulbul:v2 controls: no default, so they are not sent for bulbul:v3.
  assert.doesNotMatch(sarvam, /f\("pitch"[^)]*defaultValue/);
  assert.doesNotMatch(sarvam, /f\("loudness"[^)]*defaultValue/);
  assert.match(fields, /voice_setting\.speed", "Speed", \{ type: "number", defaultValue: "1"/);
  assert.match(fields, /generic_http: \[f\("url"/);
  assert.match(fields, /ares: \[f\("keywords"/);
  const panel = await readFile(new URL("../src/components/agent-studio-panel.tsx", import.meta.url), "utf8");
  assert.match(panel, /voice_setting: \{\s*voice_id: "English_radiant_girl",\s*speed: 1,/);
});
