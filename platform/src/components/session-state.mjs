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
  // Explicit null marks an ephemeral session. Older preview responses omit the ID.
  if (session.agent_id !== undefined) return session.agent_id === id;
  if (session.labels?.agent_id) return session.labels.agent_id === id;
  return Boolean(name) && session.agent_name === name;
}
