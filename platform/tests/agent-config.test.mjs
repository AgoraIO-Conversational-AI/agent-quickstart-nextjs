import assert from "node:assert/strict";
import test from "node:test";

import { credentialFieldName } from "../src/lib/agent-config.mjs";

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
