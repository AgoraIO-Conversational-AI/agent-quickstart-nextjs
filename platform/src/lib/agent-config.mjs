// Framework-free agent and campaign helpers for the Agent Studio.
// Kept in plain ESM so `node --test` can exercise the Clause GA rules directly.

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const PIPELINE_STAGES = new Set(["asr", "llm", "tts", "mllm", "avatar"]);
const CASCADED_ONLY = ["asr", "llm", "tts"];

/**
 * Build a JSON merge patch (`PATCH /agents/{id}`) from the loaded agent to the
 * edited one, following the Clause GA `AgentUpdate` rules:
 *
 * - Keys removed from the agent become `null`.
 * - `pipeline` is optional but never `null`: omitting it keeps the saved one.
 * - Stage credentials are never diffed. A managed credential is sent as
 *   `{"mode":"managed"}` without `fields`.
 * - The read-only `pipeline.tts.model` is never echoed back.
 * - Switching `pipeline.mode` neither clears the other mode's stages (the API
 *   drops them) nor merges `turn_detection`/`silence_config`, whose shapes differ
 *   between modes; those objects are replaced as a whole.
 *
 * @param {unknown} previous
 * @param {Record<string, unknown>} next
 * @returns {Record<string, unknown>}
 */
export function agentPatch(previous, next) {
  /**
   * @param {Record<string, unknown>} old
   * @param {Record<string, unknown>} desired
   * @param {string} path
   * @returns {Record<string, unknown>}
   */
  const merge = (old, desired, path) => {
    const stage = path.startsWith("pipeline.") && PIPELINE_STAGES.has(path.slice(9));
    /** @type {Record<string, unknown>} */
    const patch = { ...desired };
    if (stage && isRecord(desired.credential)) {
      patch.credential =
        desired.credential.mode === "managed"
          ? { mode: "managed" }
          : desired.credential;
    }
    if (path === "pipeline.tts") delete patch.model;

    for (const [key, value] of Object.entries(old)) {
      if (stage && key === "credential") continue;
      if (path === "pipeline.tts" && key === "model") continue;
      if (path === "" && key === "pipeline" && !(key in desired)) continue;
      if (path === "pipeline") {
        const switched =
          old.mode !== undefined &&
          desired.mode !== undefined &&
          old.mode !== desired.mode;
        if (
          desired.mode === "realtime"
            ? CASCADED_ONLY.includes(key)
            : key === "mllm"
        ) {
          continue;
        }
        if (
          (key === "turn_detection" && (switched || desired.mode === "realtime")) ||
          (key === "silence_config" && switched)
        ) {
          if (!(key in desired) && value !== null && value !== undefined) patch[key] = null;
          continue;
        }
      }
      const nextValue = desired[key];
      if (!(key in desired)) {
        if (value !== null && value !== undefined) patch[key] = null;
      } else if (isRecord(value) && isRecord(nextValue)) {
        patch[key] = merge(value, nextValue, path ? `${path}.${key}` : key);
      }
    }
    return patch;
  };

  if (!isRecord(next.pipeline) || Object.keys(next.pipeline).length === 0) {
    // Never send `pipeline: null` or `{}`.
    next = Object.fromEntries(Object.entries(next).filter(([key]) => key !== "pipeline"));
  }
  return merge(isRecord(previous) ? previous : {}, next, "");
}

const VARIABLE_BOOLEAN_FIELDS = new Set(["extract", "required"]);

/** @param {unknown} a @param {unknown} b @returns {boolean} */
function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (typeof a === "object") {
    const recordA = /** @type {Record<string, unknown>} */ (a);
    const recordB = /** @type {Record<string, unknown>} */ (b);
    const keysA = Object.keys(recordA);
    const keysB = Object.keys(recordB);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(recordB, key) &&
        deepEqual(recordA[key], recordB[key]),
    );
  }
  return false;
}

/**
 * Build a minimal JSON merge patch (`PATCH /agents/{id}`) by diffing only the
 * form-managed baseline snapshot against the edited form body.
 *
 * Unmanaged server fields (such as `pipeline.llm.tools`, `mcp_servers`,
 * `turn_detection`, `silence_config`, `messages`, or `filler_words`) are never
 * in `baseline` and are therefore never implicitly nulled or overwritten.
 *
 * @param {Record<string, unknown>} baseline
 * @param {Record<string, unknown>} next
 * @returns {Record<string, unknown>}
 */
export function diffAgentPatch(baseline, next) {
  /**
   * @param {Record<string, unknown>} old
   * @param {Record<string, unknown>} desired
   * @param {string} path
   * @returns {Record<string, unknown>}
   */
  const diff = (old, desired, path) => {
    const stage = path.startsWith("pipeline.") && PIPELINE_STAGES.has(path.slice(9));
    const segments = path ? path.split(".") : [];
    const inVariable = segments.length === 2 && segments[0] === "variables";

    if (
      path === "pipeline" &&
      old.mode !== undefined &&
      desired.mode !== undefined &&
      old.mode !== desired.mode
    ) {
      return agentPatch({ pipeline: old }, { pipeline: desired }).pipeline
        ? /** @type {Record<string, unknown>} */ (agentPatch({ pipeline: old }, { pipeline: desired }).pipeline)
        : {};
    }

    if (stage && old.vendor !== undefined && desired.vendor !== undefined && old.vendor !== desired.vendor) {
      const stagePatch = agentPatch({ [path]: old }, { [path]: desired })[path];
      if (isRecord(stagePatch)) {
        if (path === "pipeline.tts") delete stagePatch.model;
        if (isRecord(stagePatch.credential) && stagePatch.credential.mode === "managed") {
          stagePatch.credential = { mode: "managed" };
        }
        return stagePatch;
      }
    }

    /** @type {Record<string, unknown>} */
    const patch = {};
    for (const [key, rawNext] of Object.entries(desired)) {
      if (path === "pipeline.tts" && key === "model") continue;
      const nextVal =
        stage && key === "credential" && isRecord(rawNext) && rawNext.mode === "managed"
          ? { mode: "managed" }
          : rawNext;
      const childPath = path ? `${path}.${key}` : key;
      if (!(key in old)) {
        patch[key] = nextVal;
      } else if (deepEqual(old[key], nextVal)) {
        continue;
      } else if (isRecord(old[key]) && isRecord(nextVal) && !(stage && key === "credential")) {
        const nested = diff(old[key], nextVal, childPath);
        if (Object.keys(nested).length > 0) patch[key] = nested;
      } else {
        patch[key] = nextVal;
      }
    }

    for (const [key, oldVal] of Object.entries(old)) {
      if (stage && key === "credential") continue;
      if (path === "pipeline.tts" && key === "model") continue;
      if (path === "" && key === "pipeline") continue;
      if (!(key in desired)) {
        if (oldVal === null || oldVal === undefined) continue;
        patch[key] = inVariable && VARIABLE_BOOLEAN_FIELDS.has(key) ? false : null;
      }
    }

    return patch;
  };

  const sanitizedNext =
    !isRecord(next.pipeline) || Object.keys(next.pipeline).length === 0
      ? Object.fromEntries(Object.entries(next).filter(([key]) => key !== "pipeline"))
      : next;
  const result = diff(isRecord(baseline) ? baseline : {}, sanitizedNext, "");
  if ("pipeline" in result && (!isRecord(result.pipeline) || Object.keys(result.pipeline).length === 0)) {
    delete result.pipeline;
  }
  return result;
}

// A campaign contact is an E.164 number or a SIP username/extension (1–30 characters).
const SIP_CONTACT = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const CAMPAIGN_CONTACT_MAX_LENGTH = 30;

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

  const headers = rows[0].map((header) => header.replace(/^﻿/, "").trim());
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
