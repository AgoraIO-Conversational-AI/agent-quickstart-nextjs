import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { isValidPhoneNumber } from "libphonenumber-js";

import {
  agentUpdatePatch,
  campaignContactsFromText,
  agentUpdate,
  checkStage,
  credentialFields,
  diffAgentPatch,
  isCampaignContact,
  llmVendorFromSaved,
  ttsFormParams,
  ttsStage,
  llmFormValues,
  llmStage,
  managedModels,
  ownKeyCredential,
  supportsManaged,
  withoutOwnKeySettings,
} from "../src/lib/agent-config.mjs";

test("own-key credentials use each provider's field name", () => {
  for (const [stage, vendor, field] of [
    ["asr", "google", "adc_credentials_string"],
    ["asr", "microsoft", "key"],
    ["asr", "speechmatics", "key"],
    ["asr", "deepgram", "api_key"],
    ["llm", "openai", "api_key"],
    ["llm", "vertexai", "api_key"],
    ["tts", "elevenlabs", "key"],
    ["tts", "google", "credentials"],
    ["tts", "microsoft", "key"],
    ["tts", "minimax", "key"],
    ["tts", "sarvam", "api_subscription_key"],
    ["tts", "cartesia", "api_key"],
  ]) {
    assert.deepEqual(credentialFields(stage, vendor), [field], `${stage} ${vendor}`);
  }
});

test("agents saved with the old Vertex AI LLM name load as vertexai", () => {
  assert.equal(llmVendorFromSaved("google"), "vertexai");
  assert.equal(llmVendorFromSaved("vertexai"), "vertexai");
  assert.equal(llmVendorFromSaved("gemini"), "gemini");
});

test("Hume AI TTS is only mentioned to explain that it is gone", async () => {
  const root = new URL("../src/", import.meta.url).pathname;
  const mentions = [];
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ts|tsx|mjs|json)$/.test(entry.name)) continue;
    const text = await readFile(`${entry.parentPath}/${entry.name}`, "utf8");
    if (/hume/i.test(entry.name + text)) mentions.push(entry.name);
  }
  assert.deepEqual(mentions.sort(), ["agent-config.mjs", "agent-studio-panel.tsx"]);
  const panel = await readFile(`${root}components/agent-studio-panel.tsx`, "utf8");
  assert.doesNotMatch(panel, /value: "humeai"/);
  assert.throws(() => checkStage("tts", { vendor: "humeai" }), /Hume AI TTS is no longer supported\. Select another TTS vendor\./);
});

const speechDefaults = {
  turn_detection: { start_of_speech: { type: "vad", prefix_padding_ms: 800 } },
  silence_config: { enabled: true, action: "think", content: "still there?", timeout_ms: 10000 },
};
const managed = { mode: "managed" };
const ownKey = (field, reference = "$secrets.providers.key") => ({
  mode: "byok",
  fields: { [field]: reference },
});
// The form body for a saved agent: no tools, MCP servers, turn detection or other hidden settings.
const form = (stages = {}) => ({
  agent_name: "Support",
  instructions: "Be concise.",
  greeting: { mode: "text", text: "Hello" },
  variables: { outcome: { type: "str", extract: true, required: true, description: "Outcome" } },
  pipeline: {
    mode: "cascaded",
    asr: { vendor: "ares", language: "en-US", credential: managed },
    llm: { vendor: "openai", params: { model: "gpt-4o-mini" }, max_history: 10, credential: managed },
    tts: { vendor: "minimax", params: { voice_setting: { voice_id: "v", speed: 1 } }, credential: managed },
    ...stages,
  },
});
const savedAgent = (stages = {}) => {
  const body = form(stages);
  return {
    ...body,
    messages: [{ role: "user", content: "Hi" }],
    pipeline: {
      ...body.pipeline,
      llm: { tools: [{ name: "lookup" }], mcp_servers: [{ name: "crm" }], ...body.pipeline.llm },
      tts: { model: "speech-2.8-turbo", ...body.pipeline.tts },
      turn_detection: { speech_threshold: 0.7 },
    },
  };
};
const update = (saved, baseline, next) => agentUpdatePatch({ saved, baseline, next, speechDefaults });
const without = (stage, ...keys) =>
  Object.fromEntries(Object.entries(stage).filter(([key]) => !keys.includes(key)));
const keep = (stage) => without(stage, "credential");

test("an update holds only what changed", () => {
  const saved = savedAgent();
  assert.deepEqual(update(saved, form(), form()), {});
  assert.deepEqual(update(saved, form(), { ...form(), agent_name: "Billing" }), { agent_name: "Billing" });
  const llm = { ...form().pipeline.llm, params: { model: "gpt-4.1" } };
  assert.deepEqual(update(saved, form(), form({ llm })), {
    pipeline: { llm: { params: { model: "gpt-4.1" } } },
  });
  const tts = { ...form().pipeline.tts, params: { voice_setting: { voice_id: "w", speed: 1 } } };
  assert.deepEqual(update(saved, form(), form({ tts })), {
    pipeline: { tts: { params: { voice_setting: { voice_id: "w" } } } },
  });
  // A null pipeline is rejected by the API, so it is left out.
  assert.deepEqual(update(saved, form(), { ...form(), pipeline: null }), {});
});

test("removed values become null and variable flags become false", () => {
  assert.deepEqual(
    diffAgentPatch(form(), { ...form(), greeting: null, variables: { outcome: { type: "str", description: "Outcome" } } }),
    { greeting: null, variables: { outcome: { extract: false, required: false } } },
  );
  assert.deepEqual(diffAgentPatch(form(), { ...form(), variables: {} }), { variables: { outcome: null } });
  // `credential` is only special on a pipeline stage.
  assert.deepEqual(diffAgentPatch({ variables: { credential: { type: "str" } } }, { variables: {} }), {
    variables: { credential: null },
  });
});

test("a kept own key is never sent or cleared, and a new one is sent whole", () => {
  const stage = { vendor: "deepgram", language: "en-US", params: {} };
  const saved = savedAgent({ asr: { ...stage, credential: { mode: "byok" } } });
  const baseline = form({ asr: stage });
  assert.deepEqual(update(saved, baseline, { ...baseline, agent_name: "B" }), { agent_name: "B" });
  assert.deepEqual(update(saved, baseline, form({ asr: { ...stage, credential: ownKey("api_key") } })), {
    pipeline: { asr: { credential: ownKey("api_key") } },
  });
});

test("switching to managed credentials clears the saved endpoint", () => {
  const url = "https://llm.example.com/v1";
  const llm = { ...form().pipeline.llm, url, credential: { mode: "byok" } };
  const patch = update(savedAgent({ llm }), form({ llm: keep(llm) }), form());
  assert.deepEqual(patch, { pipeline: { llm: { url: null, credential: managed } } });

  // The TTS form does not show the stage URL, but it still has to go.
  const tts = { ...form().pipeline.tts, url, params: { base_url: url, voice: "a" }, credential: { mode: "byok" } };
  const shown = without(tts, "credential", "url");
  assert.deepEqual(
    update(savedAgent({ tts }), form({ tts: shown }), form({ tts: { ...withoutOwnKeySettings(shown), credential: managed } })),
    { pipeline: { tts: { url: null, params: { base_url: null }, credential: managed } } },
  );
  assert.deepEqual(withoutOwnKeySettings({ vendor: "x", url, params: { url, uri: url, ws_url: url, base_url: url, model: "m" } }), {
    vendor: "x",
    params: { model: "m" },
  });
});

test("changing the vendor clears the old provider's settings but keeps tools", () => {
  const llm = {
    vendor: "openai",
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
    params: { model: "gpt-4o-mini", reasoning_effort: "low" },
    credential: { mode: "byok" },
  };
  const next = { vendor: "gemini", style: "gemini", url: "https://g.example.com", params: { model: "g" }, credential: ownKey("api_key") };
  const shown = without(llm, "credential", "model");
  const patch = update(savedAgent({ llm }), form({ llm: { ...shown, params: { model: "gpt-4o-mini" } } }), form({ llm: next }));
  assert.deepEqual(patch.pipeline.llm, {
    vendor: "gemini",
    style: "gemini",
    url: "https://g.example.com",
    model: null,
    params: { model: "g", reasoning_effort: null },
    headers: null,
    credential: ownKey("api_key"),
  });

  const tts = { vendor: "elevenlabs", params: { voice_id: "a" }, credential: { mode: "byok" } };
  const openai = { vendor: "openai", params: { voice: "coral" }, credential: ownKey("api_key") };
  assert.deepEqual(update(savedAgent({ tts }), form({ tts: keep(tts) }), form({ tts: openai })).pipeline.tts, {
    vendor: "openai",
    params: { voice: "coral", voice_id: null },
    headers: null,
    // The API accepts exactly the new provider's field, so the old one is removed.
    credential: { mode: "byok", fields: { api_key: "$secrets.providers.key" } },
  });
});

test("Amazon speech stages take two secrets", () => {
  assert.deepEqual(ownKeyCredential("tts", "amazon", ["$secrets.a.id", "$secrets.a.key"]), {
    mode: "byok",
    fields: { aws_access_key_id: "$secrets.a.id", aws_secret_access_key: "$secrets.a.key" },
  });
  assert.deepEqual(credentialFields("asr", "amazon"), ["access_key_id", "secret_access_key"]);
});

test("managed credentials are offered only where the API accepts them", () => {
  assert.ok(supportsManaged("asr", "ares") && supportsManaged("llm", "openai") && supportsManaged("tts", "minimax"));
  for (const [stage, vendor] of [["asr", "openai"], ["llm", "gemini"], ["tts", "elevenlabs"]]) {
    assert.equal(supportsManaged(stage, vendor), false);
    assert.throws(() => checkStage(stage, { vendor, credential: managed }), /stored secret/);
  }
  assert.deepEqual(managedModels("tts", "openai"), ["tts-1"]);
  assert.deepEqual(withoutOwnKeySettings({ vendor: "minimax", params: { group_id: "1", model: "m" } }).params, { model: "m" });
});

test("an own key with other field names goes through a managed provider", () => {
  const tts = { vendor: "elevenlabs", params: { voice_id: "v" }, credential: { mode: "byok" } };
  const saved = savedAgent({ tts });
  const baseline = form({ tts: keep(tts) });
  const deepgram = { vendor: "deepgram", params: { model: "aura" }, credential: ownKeyCredential("tts", "deepgram", ["$secrets.p.k"]) };
  const edit = { saved, baseline, next: form({ tts: deepgram }), speechDefaults: {} };
  const { interim, patch } = agentUpdate(edit);
  assert.deepEqual(interim.stages, ["tts"]);
  assert.deepEqual(Object.keys(interim.patch.pipeline), ["tts"]);
  assert.deepEqual(interim.patch.pipeline.tts.credential, managed);
  assert.equal(interim.patch.pipeline.tts.params.voice_id, null);
  assert.deepEqual(patch.pipeline.tts, {
    ...deepgram,
    params: { model: "aura", voice_setting: null, audio_setting: null },
    headers: null,
  });

  // A retry after the second request failed needs no interim step.
  const moved = { ...saved, pipeline: { ...saved.pipeline, tts: interim.patch.pipeline.tts } };
  assert.equal(agentUpdate({ ...edit, saved: moved, baseline: interim.baseline }).interim, null);

  // The same field name is simply overwritten.
  const newKey = { ...tts, credential: ownKeyCredential("tts", "elevenlabs", ["$secrets.p.k2"]) };
  assert.deepEqual(agentUpdate({ ...edit, next: form({ tts: newKey }) }), {
    interim: null,
    patch: { pipeline: { tts: { credential: newKey.credential } } },
  });
});

test("a stage the saved agent lacks is sent whole", () => {
  const saved = savedAgent();
  delete saved.pipeline.tts;
  const next = form({ llm: { ...form().pipeline.llm, max_history: 20 } });
  assert.deepEqual(update(saved, form(), next), {
    pipeline: { llm: { max_history: 20 }, tts: next.pipeline.tts },
  });
});

test("the LLM model is edited where it was saved", () => {
  const llm = { ...form().pipeline.llm, model: "gpt-4o-mini", params: { temperature: 0.5 } };
  assert.equal(llmFormValues(llm).params.model, "gpt-4o-mini");
  const shown = { ...without(llm, "model"), params: { temperature: 0.5, model: "gpt-4o-mini" } };
  const edited = { ...shown, params: { ...shown.params, model: "gpt-4.1-mini" } };
  assert.deepEqual(update(savedAgent({ llm }), form({ llm: shown }), form({ llm: edited })), {
    pipeline: { llm: { model: "gpt-4.1-mini" } },
  });
  const both = { ...llm, params: { model: "old" } };
  assert.deepEqual(update(savedAgent({ llm: both }), form({ llm: shown }), form({ llm: edited })).pipeline.llm, {
    model: "gpt-4.1-mini",
    params: { model: null },
  });
  assert.deepEqual(llmStage("custom", { url: "https://x.example", params: {} }), {
    vendor: "custom",
    style: "openai",
    url: "https://x.example",
  });
});

test("an edited LLM saved as `google` moves to `vertexai`", () => {
  const llm = { vendor: "google", style: "gemini", url: "https://v.example.com", params: { model: "a" }, credential: { mode: "byok" } };
  const shown = { ...keep(llm), vendor: "vertexai" };
  const saved = savedAgent({ llm });
  assert.deepEqual(update(saved, form({ llm: shown }), form({ llm: shown })), {});
  assert.deepEqual(update(saved, form({ llm: shown }), form({ llm: { ...shown, params: { model: "b" } } })), {
    pipeline: { llm: { vendor: "vertexai", params: { model: "b" } } },
  });
});

test("a realtime agent switches to cascaded only when its pipeline is edited", () => {
  const saved = {
    ...form(),
    pipeline: {
      mode: "realtime",
      mllm: { vendor: "openai", credential: { mode: "byok" } },
      turn_detection: { type: "server_vad", threshold: 0.5 },
      avatar: { vendor: "anam" },
    },
  };
  assert.deepEqual(update(saved, form(), { ...form(), agent_name: "B" }), { agent_name: "B" });
  const next = form({ llm: { ...form().pipeline.llm, max_history: 20 } });
  assert.deepEqual(update(saved, form(), next), { pipeline: { ...next.pipeline, ...speechDefaults } });
  const silent = { ...saved, pipeline: { ...saved.pipeline, silence_config: { enabled: false } } };
  assert.equal("silence_config" in update(silent, form(), next).pipeline, false);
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
  // Spreadsheet exports can start with a byte order mark.
  assert.deepEqual(campaignContactsFromText("\uFEFFphone_number\n10086", isValidPhoneNumber), [{ phone: "10086" }]);
  assert.throws(() => campaignContactsFromText("phone_number\n+1", isValidPhoneNumber), /CSV row 2/);
  assert.throws(() => campaignContactsFromText("not a number", isValidPhoneNumber), /Recipient row 1/);
});

test("Generic HTTP TTS sends its endpoint as the stage URL and needs an own key", () => {
  const url = "https://tts.example.com/v1/audio/speech";
  const values = { url, model: "tts-1", voice: "alloy", response_format: "pcm", sample_rate: 24000 };
  const { url: _url, ...params } = values;
  const stage = ttsStage("generic_http", values);
  assert.deepEqual(stage, { vendor: "generic_http", url: _url, params });
  assert.deepEqual(ttsFormParams(stage), values); // loading gives the form its values back
  const minimax = { vendor: "minimax", params: { url } };
  assert.deepEqual(ttsStage("minimax", { url }), minimax);
  assert.deepEqual(ttsFormParams({ ...minimax, url: "https://other.example.com" }), { url });

  checkStage("tts", { ...stage, credential: ownKey("api_key") });
  checkStage("tts", stage); // a kept saved key is not repeated
  assert.throws(() => checkStage("tts", { ...stage, credential: managed }), /stored secret/);
  for (const bad of [undefined, "http://tts.example.com"]) {
    assert.throws(() => checkStage("tts", { ...stage, url: bad }), /HTTPS endpoint/);
  }

  // Edit the endpoint, then switch away.
  const saved = savedAgent({ tts: { ...stage, credential: { mode: "byok" } } });
  const baseline = form({ tts: stage });
  assert.deepEqual(update(saved, baseline, form({ tts: { ...stage, url: `${url}/v2` } })), {
    pipeline: { tts: { url: `${url}/v2` } },
  });
  const openai = { vendor: "openai", params: { voice: "coral" }, credential: ownKey("api_key") };
  assert.deepEqual(update(saved, baseline, form({ tts: openai })).pipeline.tts, {
    ...openai,
    params: { voice: "coral", model: null, response_format: null, sample_rate: null },
    url: null,
    headers: null,
  });
});

test("ARES keywords stop at 128, stay managed, and are removed when cleared", () => {
  const keywords = (count) => ({ keywords: Array.from({ length: count }, (_, index) => `word${index}`) });
  checkStage("asr", { vendor: "ares", params: {} });
  checkStage("asr", { vendor: "ares", params: keywords(128) });
  assert.throws(() => checkStage("asr", { vendor: "ares", params: keywords(129) }), /at most 128 keywords/);

  const ares = (params) => ({ vendor: "ares", language: "en-US", params, credential: managed });
  const asr = ares({ keywords: ["Agora"], other: 1 });
  const saved = savedAgent({ asr });
  assert.deepEqual(update(saved, form({ asr }), form({ asr: ares({ keywords: ["Agora", "ConvoAI"], other: 1 }) })), {
    pipeline: { asr: { params: { keywords: ["Agora", "ConvoAI"] } } },
  });
  assert.deepEqual(update(saved, form({ asr }), form({ asr: ares({ other: 1 }) })), {
    pipeline: { asr: { params: { keywords: null } } },
  });
});
