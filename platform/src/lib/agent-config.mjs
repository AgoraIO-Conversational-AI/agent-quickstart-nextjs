// Framework-free agent and campaign helpers for the Agent Studio.
// Kept in plain ESM so `node --test` can exercise them directly.

/** @typedef {"asr" | "llm" | "tts"} Stage */

/** Own-key credential field names (`credential.fields.<name>`) that are not `api_key`.
 * @type {Record<Stage, Record<string, string>>} */
const CREDENTIAL_FIELDS = {
  asr: { google: "adc_credentials_string", microsoft: "key", speechmatics: "key" },
  llm: {},
  tts: {
    elevenlabs: "key",
    google: "credentials",
    microsoft: "key",
    minimax: "key",
    sarvam: "api_subscription_key",
  },
};

/** @param {Stage} stage @param {string} vendor */
export function credentialFieldName(stage, vendor) {
  return CREDENTIAL_FIELDS[stage][vendor] ?? "api_key";
}

/** Agents saved before the rename use `google` for the Vertex AI LLM.
 * @param {string} vendor */
export function llmVendorFromSaved(vendor) {
  return vendor === "google" ? "vertexai" : vendor;
}
