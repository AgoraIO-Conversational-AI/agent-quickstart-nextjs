/** @param {string} [status] */
export function sessionIsFinal(status) {
  const normalized = status?.toLowerCase();
  return normalized === "stopped" || normalized === "failed";
}

/**
 * @param {import("./v3-api").SessionDetail} session
 * @param {string} id
 * @param {string} name
 */
export function sessionMatchesAgent(session, id, name) {
  // Explicit null marks an ephemeral session. Some responses omit the ID.
  if (session.agent_id !== undefined) return session.agent_id === id;
  if (session.labels?.agent_id) return session.labels.agent_id === id;
  return Boolean(name) && session.agent_name === name;
}

/** Whether the session can still be asked to end.
 * @param {string} [status] */
export function sessionCanStop(status) {
  return Boolean(status) && !sessionIsFinal(status) && status?.toLowerCase() !== "stopping";
}

/** One line for a failed session, for example `runtime_error (openai): Bad key`.
 * @param {import("./v3-api").SessionFailure | null} [failure] */
export function failureText(failure) {
  if (!failure) return "";
  const provider = failure.provider ? ` (${failure.provider})` : "";
  return `${failure.code}${provider}: ${failure.message}`;
}

/** The API's limit on the text of one spoken line, in UTF-8 bytes. */
export const SPEAK_MAX_BYTES = 512;

/** @param {string} text */
export function utf8ByteLength(text) {
  return new TextEncoder().encode(text).length;
}

/** @param {string} text */
export function canSpeak(text) {
  return Boolean(text.trim()) && utf8ByteLength(text) <= SPEAK_MAX_BYTES;
}
