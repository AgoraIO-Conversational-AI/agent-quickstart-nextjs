import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { credentialFieldName, llmVendorFromSaved } from "../src/lib/agent-config.mjs";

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
    assert.equal(credentialFieldName(stage, vendor), field, `${stage} ${vendor}`);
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
  assert.deepEqual(mentions, ["agent-studio-panel.tsx"]);
  const panel = await readFile(`${root}components/agent-studio-panel.tsx`, "utf8");
  assert.doesNotMatch(panel, /value: "humeai"/);
  assert.match(panel, /Hume AI TTS is no longer supported\. Select another TTS vendor\./);
});
