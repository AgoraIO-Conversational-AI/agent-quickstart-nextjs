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

/** Providers whose saved own-key credentials can hold more than one field.
 * @type {Record<Stage, Record<string, string[]>>} */
const MULTI_FIELD_CREDENTIALS = {
  asr: {
    amazon: ["access_key_id", "secret_access_key"],
    rtzr: ["client_id", "client_secret"],
  },
  llm: { amazon: ["api_key", "access_key", "secret_key"] },
  tts: {
    amazon: ["aws_access_key_id", "aws_secret_access_key"],
    tencent: ["secret_id", "secret_key"],
  },
};

const ENDPOINT_PARAMS = ["url", "base_url", "ws_url", "uri"];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {Record<string, unknown>} */
const asRecord = (value) => (isRecord(value) ? value : {});

/** @param {unknown} a @param {unknown} b @returns {boolean} */
function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]))
  );
}

/**
 * Agora-managed credentials always use Agora's own endpoint, so drop any custom one.
 * @param {Record<string, unknown>} stage
 */
export function withoutEndpoints(stage) {
  const result = { ...stage };
  delete result.url;
  if (isRecord(result.params)) {
    const params = { ...result.params };
    for (const key of ENDPOINT_PARAMS) delete params[key];
    result.params = params;
  }
  return result;
}

/**
 * JSON merge patch from one form snapshot to another: changed keys only, `null` for removed keys.
 * A credential is sent whole and never cleared, because its saved values cannot be read back.
 *
 * @param {Record<string, unknown>} old
 * @param {Record<string, unknown>} next
 * @param {string[]} [path]
 * @returns {Record<string, unknown>}
 */
export function diffAgentPatch(old, next, path = []) {
  const inStage = path.length === 2 && path[0] === "pipeline";
  const inVariable = path.length === 2 && path[0] === "variables";
  /** @type {Record<string, unknown>} */
  const patch = {};
  for (const [key, value] of Object.entries(next)) {
    const previous = old[key];
    if (isRecord(previous) && isRecord(value) && !(inStage && key === "credential")) {
      const nested = diffAgentPatch(previous, value, [...path, key]);
      if (Object.keys(nested).length > 0) patch[key] = nested;
    } else if (!(key in old) || !deepEqual(previous, value)) {
      patch[key] = value;
    }
  }
  for (const [key, value] of Object.entries(old)) {
    if (key in next || value === null || value === undefined) continue;
    if (inStage && key === "credential") continue;
    // A variable's flags are booleans that default to false.
    patch[key] = inVariable && (key === "extract" || key === "required") ? false : null;
  }
  return patch;
}

/**
 * Clear what the form cannot see but the edit makes invalid: the old provider's
 * settings after a vendor change, a custom endpoint after a switch to managed
 * credentials, and credential fields under another name.
 *
 * @param {Stage} stage
 * @param {Record<string, unknown>} patch
 * @param {Record<string, unknown>} saved
 * @param {Record<string, unknown>} next
 */
function finishStagePatch(stage, patch, saved, next) {
  const rawVendor = typeof saved.vendor === "string" ? saved.vendor : "";
  const savedVendor = stage === "llm" ? llmVendorFromSaved(rawVendor) : rawVendor;
  const result = { ...patch };
  if (rawVendor !== savedVendor) result.vendor = next.vendor;

  if (savedVendor && savedVendor !== next.vendor) {
    const params = diffAgentPatch(asRecord(saved.params), asRecord(next.params));
    if (Object.keys(params).length > 0) result.params = params;
    else delete result.params;
    if (saved.url != null && !("url" in next)) result.url = null;
    // The TTS stage's own `model` is read-only, so it is never sent.
    if (stage !== "tts" && saved.model != null && !("model" in next)) result.model = null;
    // Saved headers are never returned; clear them so they don't reach the new provider.
    if (stage !== "asr" && !("headers" in next)) result.headers = null;
  }

  if (asRecord(next.credential).mode === "managed") {
    if (saved.url != null) result.url = null;
    const savedParams = asRecord(saved.params);
    const endpoints = ENDPOINT_PARAMS.filter((key) => savedParams[key] != null);
    if (endpoints.length > 0) {
      result.params = {
        ...asRecord(result.params),
        ...Object.fromEntries(endpoints.map((key) => [key, null])),
      };
    }
  }

  const credential = asRecord(result.credential);
  if (credential.mode === "byok" && asRecord(saved.credential).mode === "byok") {
    const fields = asRecord(credential.fields);
    // Earlier versions of this app stored every key as `api_key`.
    const stale = [
      "api_key",
      ...(MULTI_FIELD_CREDENTIALS[stage][savedVendor] ?? [credentialFieldName(stage, savedVendor)]),
    ].filter((name) => !(name in fields));
    result.credential = {
      ...credential,
      fields: { ...Object.fromEntries(stale.map((name) => [name, null])), ...fields },
    };
  }
  return result;
}

/**
 * Build the `PATCH /agents/{id}` body. It holds only what the user changed in the
 * form, so settings the form does not show (tools, MCP servers, turn detection,
 * messages and so on) keep their saved values.
 *
 * `baseline` is the form as it was right after loading `saved`; `next` is the form now.
 * `speechDefaults` is used only when the pipeline changes to cascaded, because turn
 * detection has a different shape in each mode.
 *
 * @param {{
 *   saved: Record<string, unknown>,
 *   baseline: Record<string, unknown>,
 *   next: Record<string, unknown>,
 *   speechDefaults: Record<string, unknown>,
 * }} input
 * @returns {Record<string, unknown>}
 */
export function agentUpdatePatch({ saved, baseline, next, speechDefaults }) {
  const patch = diffAgentPatch(baseline, next);
  // The API rejects a null pipeline; leaving it out keeps the saved one.
  if (!isRecord(patch.pipeline)) {
    delete patch.pipeline;
    return patch;
  }

  const savedPipeline = asRecord(saved.pipeline);
  const nextPipeline = asRecord(next.pipeline);
  if (savedPipeline.mode !== nextPipeline.mode) {
    // The API drops the old mode's stages itself, so send the new pipeline whole.
    const pipeline = { ...speechDefaults, ...nextPipeline };
    if (savedPipeline.silence_config != null) delete pipeline.silence_config;
    return { ...patch, pipeline };
  }

  const pipeline = { ...patch.pipeline };
  for (const stage of /** @type {const} */ (["asr", "llm", "tts"])) {
    const changes = pipeline[stage];
    if (!isRecord(changes)) continue;
    pipeline[stage] = finishStagePatch(
      stage,
      changes,
      asRecord(savedPipeline[stage]),
      asRecord(nextPipeline[stage]),
    );
  }
  return { ...patch, pipeline };
}

// A campaign contact is an E.164 number or a SIP username/extension (1–30 characters).
const SIP_CONTACT = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const CAMPAIGN_CONTACT_MAX_LENGTH = 30;

/**
 * @param {string} value
 * @param {(value: string) => boolean} isValidPhoneNumber
 */
export function isCampaignContact(value, isValidPhoneNumber) {
  if (!value || value.length > CAMPAIGN_CONTACT_MAX_LENGTH) return false;
  if (value.startsWith("+")) return isValidPhoneNumber(value);
  return SIP_CONTACT.test(value);
}

/** @param {string} value @returns {string[][]} */
export function parseCsvRows(value) {
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === '"') {
      if (quoted && value[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(field.trim());
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && value[index + 1] === "\n") index += 1;
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

/**
 * Parse pasted or uploaded recipients into campaign contacts. Accepts a CSV with a
 * `phone_number` column (other columns become contact values), or one recipient
 * per line as `number` or `name,number`. Recipients are E.164 numbers or SIP
 * usernames/extensions.
 *
 * @param {string} value
 * @param {(value: string) => boolean} isValidPhoneNumber
 * @returns {Array<{phone: string, values?: Record<string, string>}>}
 */
export function campaignContactsFromText(value, isValidPhoneNumber) {
  const rows = parseCsvRows(value);
  if (rows.length === 0) return [];
  const valid = (/** @type {string} */ phone) => isCampaignContact(phone, isValidPhoneNumber);

  const headers = rows[0].map((header) => header.replace(/^\uFEFF/, "").trim());
  const normalizedHeaders = headers.map((header) => header.toLowerCase());
  const phoneIndex = normalizedHeaders.indexOf("phone_number");

  if (phoneIndex >= 0) {
    return rows.slice(1).map((values, index) => {
      const phone = values[phoneIndex]?.trim() || "";
      if (!valid(phone)) {
        throw new Error(`CSV row ${index + 2} has an invalid phone_number.`);
      }
      // Extra columns become per-contact values for the agent's declared variables.
      const contactValues = Object.fromEntries(
        headers.flatMap((header, columnIndex) => {
          const cell = values[columnIndex]?.trim();
          return header && cell && columnIndex !== phoneIndex
            ? [[normalizedHeaders[columnIndex], cell]]
            : [];
        }),
      );
      return Object.keys(contactValues).length > 0
        ? { phone, values: contactValues }
        : { phone };
    });
  }

  return rows.map((values, index) => {
    const first = values[0]?.trim() || "";
    const second = values[1]?.trim() || "";
    // Prefer an E.164 number in either column, then `name,extension`.
    const phone =
      second.startsWith("+") && valid(second)
        ? second
        : first.startsWith("+") && valid(first)
          ? first
          : second && valid(second)
            ? second
            : first;
    if (!valid(phone)) {
      throw new Error(`Recipient row ${index + 1} has an invalid phone number or SIP username.`);
    }
    return phone === second && first
      ? { phone, values: { contact_name: first } }
      : { phone };
  });
}

/**
 * Build the TTS stage. Generic HTTP takes its endpoint as the stage `url`; other
 * providers keep theirs in `params`.
 * @param {string} vendor
 * @param {Record<string, unknown>} params the form's values, endpoint included
 * @returns {Record<string, unknown> & {vendor: string}}
 */
export function ttsStage(vendor, params) {
  if (vendor !== "generic_http") return { vendor, params };
  const { url, ...rest } = params;
  return { vendor, url, params: rest };
}

/**
 * The reverse of `ttsStage`: a saved stage as the form's values.
 * @param {Record<string, unknown>} stage
 * @returns {Record<string, unknown>}
 */
export function ttsFormParams(stage) {
  const params = asRecord(stage.params);
  return stage.vendor === "generic_http" && stage.url ? { ...params, url: stage.url } : params;
}

/**
 * Generic HTTP TTS runs on the user's own server, so Agora has no key for it.
 * @param {Record<string, unknown>} stage
 */
export function checkTtsStage(stage) {
  if (stage.vendor !== "generic_http") return;
  if (asRecord(stage.credential).mode === "managed") {
    throw new Error("Generic HTTP TTS needs a stored secret, not Agora managed credentials.");
  }
  if (typeof stage.url !== "string" || !stage.url.startsWith("https://")) {
    throw new Error("Generic HTTP TTS requires an HTTPS endpoint.");
  }
}

export const MAX_ARES_KEYWORDS = 128;

/** @param {Record<string, unknown>} params */
export function checkAresKeywords(params) {
  if (Array.isArray(params.keywords) && params.keywords.length > MAX_ARES_KEYWORDS) {
    throw new Error(`ARES accepts at most ${MAX_ARES_KEYWORDS} keywords.`);
  }
}
