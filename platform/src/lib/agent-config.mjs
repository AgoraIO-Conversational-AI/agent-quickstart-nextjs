// Framework-free agent and campaign helpers for the Agent Studio.
// Kept in plain ESM so `node --test` can exercise them directly.

/** @typedef {"asr" | "llm" | "tts"} Stage */

/** Own-key credential fields (`credential.fields.<name>`) that are not just `api_key`.
 * The API rejects any other name, and any extra one.
 * @type {Record<Stage, Record<string, string[]>>} */
const CREDENTIAL_FIELDS = {
  asr: {
    amazon: ["access_key_id", "secret_access_key"],
    google: ["adc_credentials_string"],
    microsoft: ["key"],
    rtzr: ["client_id", "client_secret"],
    speechmatics: ["key"],
  },
  llm: {},
  tts: {
    amazon: ["aws_access_key_id", "aws_secret_access_key"],
    elevenlabs: ["key"],
    google: ["credentials"],
    microsoft: ["key"],
    minimax: ["key"],
    sarvam: ["api_subscription_key"],
    tencent: ["secret_id", "secret_key"],
  },
};

/** @param {Stage} stage @param {string} vendor */
export function credentialFields(stage, vendor) {
  return CREDENTIAL_FIELDS[stage][vendor] ?? ["api_key"];
}

/**
 * @param {Stage} stage
 * @param {string} vendor
 * @param {string[]} references one `$secrets.<set>.<key>` per field, in `credentialFields` order
 */
export function ownKeyCredential(stage, vendor, references) {
  return {
    mode: "byok",
    fields: Object.fromEntries(
      credentialFields(stage, vendor).map((name, index) => [name, references[index]]),
    ),
  };
}

/** Vendors that work with Agora managed credentials, and the models each allows.
 * An empty list means any model.
 * @type {Record<Stage, Record<string, string[]>>} */
const MANAGED_MODELS = {
  asr: { ares: [], deepgram: ["nova-3", "nova-2"] },
  llm: { openai: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-5-nano", "gpt-5-mini", "gpt-5.6-luna"] },
  tts: {
    cartesia: [],
    fishaudio: [],
    minimax: ["speech-2.8-turbo", "speech-2.6-turbo"],
    openai: ["tts-1"],
  },
};

/** @param {Stage} stage @param {string} vendor */
export function supportsManaged(stage, vendor) {
  return Object.hasOwn(MANAGED_MODELS[stage], vendor);
}

/** @param {Stage} stage @param {string} vendor */
export function managedModels(stage, vendor) {
  return MANAGED_MODELS[stage][vendor] ?? [];
}

/** Agents saved before the rename use `google` for the Vertex AI LLM.
 * @param {string} vendor */
export function llmVendorFromSaved(vendor) {
  return vendor === "google" ? "vertexai" : vendor;
}

// Settings that only make sense with the user's own key: endpoints and the MiniMax account.
const OWN_KEY_PARAMS = ["url", "base_url", "ws_url", "uri", "group_id"];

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
 * Agora-managed credentials always use Agora's own endpoint and account, so drop the user's.
 * @param {Record<string, unknown>} stage
 */
export function withoutOwnKeySettings(stage) {
  const result = { ...stage };
  delete result.url;
  if (isRecord(result.params)) {
    const params = { ...result.params };
    for (const key of OWN_KEY_PARAMS) delete params[key];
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

/** @type {Record<string, string>} */
const LLM_STYLES = {
  azure: "openai",
  gemini: "gemini",
  vertexai: "gemini",
  anthropic: "anthropic",
  amazon: "bedrock",
  dify: "dify",
  custom: "openai",
};

/**
 * Build the LLM stage. `url`, `model` and `headers` belong to the stage; other provider
 * settings go in `params`.
 * @param {string} vendor
 * @param {Record<string, unknown>} values the form's values
 * @returns {Record<string, unknown> & {vendor: string}}
 */
export function llmStage(vendor, values) {
  const { url, model, headers, params, ...extra } = values;
  const allParams = { ...asRecord(params), ...extra };
  return {
    vendor,
    ...(LLM_STYLES[vendor] ? { style: LLM_STYLES[vendor] } : {}),
    ...(url === undefined ? {} : { url }),
    ...(model === undefined ? {} : { model }),
    ...(headers === undefined ? {} : { headers }),
    ...(Object.keys(allParams).length > 0 ? { params: allParams } : {}),
  };
}

/**
 * A saved LLM stage as the form's values. The SDKs save the model as `llm.model`,
 * this app as `llm.params.model`, so offer it to the form under both.
 * @param {Record<string, unknown>} stage
 */
export function llmFormValues(stage) {
  const params = asRecord(stage.params);
  const model = stage.model ?? params.model;
  return model == null ? stage : { ...stage, model, params: { ...params, model } };
}

/**
 * Keep one model: change it where it was saved, never in both places.
 * @param {Record<string, unknown>} patch
 * @param {Record<string, unknown>} saved
 * @param {Record<string, unknown>} next
 */
function keepOneModelField(patch, saved, next) {
  const params = { ...asRecord(patch.params) };
  if (saved.model != null && !("model" in next) && "model" in params) {
    patch.model = params.model;
    delete params.model;
  }
  if (patch.model != null && asRecord(saved.params).model != null) params.model = null;
  if (Object.keys(params).length > 0) patch.params = params;
  else delete patch.params;
}

/**
 * Clear what the form cannot see but the edit makes invalid: the old provider's
 * settings after a vendor change, and own-key settings after a switch to managed.
 *
 * @param {Stage} stage
 * @param {Record<string, unknown>} patch
 * @param {Record<string, unknown>} saved
 * @param {Record<string, unknown>} next
 * @param {boolean} [replace] treat it as a vendor change even if the vendor is the same
 */
function finishStagePatch(stage, patch, saved, next, replace = false) {
  const rawVendor = typeof saved.vendor === "string" ? saved.vendor : "";
  const savedVendor = stage === "llm" ? llmVendorFromSaved(rawVendor) : rawVendor;
  const result = { ...patch };
  if (rawVendor !== savedVendor) result.vendor = next.vendor;

  if (replace || savedVendor !== next.vendor) {
    const params = diffAgentPatch(asRecord(saved.params), asRecord(next.params));
    if (Object.keys(params).length > 0) result.params = params;
    else delete result.params;
    if (saved.url != null && !("url" in next)) result.url = null;
    // The TTS stage's own `model` is read-only, so it is never sent.
    if (stage !== "tts" && saved.model != null && !("model" in next)) result.model = null;
    // Saved headers are never returned; clear them so they don't reach the new provider.
    if (stage !== "asr" && !("headers" in next)) result.headers = null;
  } else if (stage === "llm") {
    keepOneModelField(result, saved, next);
  }

  if (asRecord(next.credential).mode === "managed") {
    if (saved.url != null) result.url = null;
    const savedParams = asRecord(saved.params);
    const ownKeyParams = OWN_KEY_PARAMS.filter((key) => savedParams[key] != null);
    if (ownKeyParams.length > 0) {
      result.params = {
        ...asRecord(result.params),
        ...Object.fromEntries(ownKeyParams.map((key) => [key, null])),
      };
    }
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
 * @typedef {{
 *   saved: Record<string, unknown>,
 *   baseline: Record<string, unknown>,
 *   next: Record<string, unknown>,
 *   speechDefaults: Record<string, unknown>,
 * }} AgentEdit
 *
 * @param {AgentEdit} edit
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
  for (const stage of STAGES) {
    const changes = pipeline[stage];
    if (!isRecord(savedPipeline[stage])) {
      // Nothing saved to change, and the API needs every stage of an edited pipeline.
      if (isRecord(nextPipeline[stage])) pipeline[stage] = nextPipeline[stage];
    } else if (isRecord(changes)) {
      pipeline[stage] = finishStagePatch(
        stage,
        changes,
        asRecord(savedPipeline[stage]),
        asRecord(nextPipeline[stage]),
      );
    }
  }
  return { ...patch, pipeline };
}

/** @type {Stage[]} */
const STAGES = ["asr", "llm", "tts"];

/** Managed stages that hold no credential fields. See `agentUpdate`.
 * @type {Record<Stage, Record<string, unknown>>} */
const INTERIM_STAGES = {
  asr: { vendor: "ares", params: {}, credential: { mode: "managed" } },
  llm: {
    vendor: "openai",
    style: "openai",
    params: { model: "gpt-4o-mini" },
    credential: { mode: "managed" },
  },
  tts: {
    vendor: "minimax",
    params: {
      model: "speech-2.8-turbo",
      voice_setting: { voice_id: "English_radiant_girl", speed: 1 },
      audio_setting: { sample_rate: 24000 },
    },
    credential: { mode: "managed" },
  },
};
const PROVIDER_KEYS = ["vendor", "style", "url", "model", "headers", "params", "credential"];

/** @param {Record<string, unknown>} value @param {string[]} keys */
const omit = (value, keys) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

/**
 * Whether a new own key would leave the old provider's credential fields behind.
 * @param {Stage} stage
 * @param {Record<string, unknown>} saved
 * @param {Record<string, unknown>} next
 */
function leavesOldFields(stage, saved, next) {
  const credential = asRecord(next.credential);
  if (credential.mode !== "byok" || asRecord(saved.credential).mode !== "byok") return false;
  const vendor = String(saved.vendor ?? "");
  // Amazon Bedrock may hold an API key or an AWS key pair, and the API doesn't say which.
  if (stage === "llm" && vendor === "amazon") return next.vendor !== "amazon";
  const fields = asRecord(credential.fields);
  return credentialFields(stage, vendor).some((name) => !(name in fields));
}

/**
 * Plan an update as one PATCH, or two when an own key replaces one with other field names.
 *
 * The API merges `credential.fields`, rejects null values there, and rejects leftover
 * names, so `{key}` cannot become `{api_key}` directly. Only a managed credential clears
 * the fields. `interim` therefore moves those stages to an Agora managed provider first;
 * `patch` then sets the chosen one.
 *
 * If `patch` fails after `interim` succeeded, use the interim response as `saved` and
 * `interim.baseline` as `baseline` for the next try.
 *
 * @param {AgentEdit} edit
 * @returns {{
 *   interim: { patch: Record<string, unknown>, baseline: Record<string, unknown>, stages: Stage[] } | null,
 *   patch: Record<string, unknown>,
 * }}
 */
export function agentUpdate(edit) {
  const savedPipeline = asRecord(edit.saved.pipeline);
  const basePipeline = asRecord(edit.baseline.pipeline);
  const nextPipeline = asRecord(edit.next.pipeline);
  const stages =
    savedPipeline.mode === nextPipeline.mode
      ? STAGES.filter((stage) =>
          leavesOldFields(stage, asRecord(savedPipeline[stage]), asRecord(nextPipeline[stage])),
        )
      : [];
  if (stages.length === 0) return { interim: null, patch: agentUpdatePatch(edit) };

  /** @type {Record<string, unknown>} */
  const interimPipeline = {};
  const saved = { ...savedPipeline };
  const baseline = { ...basePipeline };
  for (const stage of stages) {
    const interim = INTERIM_STAGES[stage];
    const old = asRecord(savedPipeline[stage]);
    interimPipeline[stage] = finishStagePatch(stage, interim, old, interim, true);
    saved[stage] = { ...omit(old, PROVIDER_KEYS), ...interim };
    baseline[stage] = { ...omit(asRecord(basePipeline[stage]), PROVIDER_KEYS), ...interim };
  }
  const interimBaseline = { ...edit.baseline, pipeline: baseline };
  return {
    interim: { patch: { pipeline: interimPipeline }, baseline: interimBaseline, stages },
    patch: agentUpdatePatch({
      ...edit,
      saved: { ...edit.saved, pipeline: saved },
      baseline: interimBaseline,
    }),
  };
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
 * Check what the API would reject, with a message the user can act on.
 * @param {Stage} stage
 * @param {Record<string, unknown>} config
 */
export function checkStage(stage, config) {
  const vendor = String(config.vendor);
  if (stage === "tts" && vendor === "humeai") {
    throw new Error("Hume AI TTS is no longer supported. Select another TTS vendor.");
  }
  if (asRecord(config.credential).mode === "managed" && !supportsManaged(stage, vendor)) {
    throw new Error(
      `Agora managed credentials are not available for this ${stage.toUpperCase()} vendor. Choose a stored secret.`,
    );
  }
  if (vendor === "generic_http" && !String(config.url ?? "").startsWith("https://")) {
    throw new Error("Generic HTTP TTS requires an HTTPS endpoint.");
  }
  const { keywords } = asRecord(config.params);
  if (vendor === "ares" && Array.isArray(keywords) && keywords.length > MAX_ARES_KEYWORDS) {
    throw new Error(`ARES accepts at most ${MAX_ARES_KEYWORDS} keywords.`);
  }
}

export const MAX_ARES_KEYWORDS = 128;
/** The API's limit on `llm.max_history`. */
export const MAX_HISTORY = 1024;
