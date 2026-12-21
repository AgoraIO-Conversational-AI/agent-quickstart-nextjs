# v3 test-call lifecycle

1. Browser posts `to`, `agentId` (v3 agent UUID), and `phoneNumberId` (v3 number UUID) to `/api/call`.
2. Server validates authentication, the E.164 destination, and non-empty IDs.
3. Server calls `client.sessions.start` with `agent_id`, `transport: {type: "telephony", from: phoneNumberId, to}`, a 120 s idle timeout, a 300 s max duration, and labels `{source: "quickstart", agent_id}`.
4. Agora answers `201` with the unified GA `Session`; the server returns `{ok, agentSessionId, status}` with its lowercase status (for example `starting`).
5. Browser polls `GET /api/v3/sessions/{agentSessionId}`.
6. The live panel renders session status, timestamps, structured `failure`, and `analysis` (extracted agent variables) when present. While `running`, it can `speak` (512 UTF-8 bytes max, queued behind current speech) and `interrupt` through `POST /api/v3/sessions/{id}/{speak|interrupt}`.
7. Session history uses `GET /api/v3/sessions` with explicit statuses; the API has no agent filter.

No PSTN webhook starts the agent. No RTM browser subscription carries the transcript. No app database stores the call record. v3 exposes no transcript or recording.
