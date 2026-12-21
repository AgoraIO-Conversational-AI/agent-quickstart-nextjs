# Gotchas

- v3 lives at `https://preview.ai.agora.io/conversational-ai/v1/projects/{appid}` (the SDK builds this path). A blank `AGORA_AGENTS_V3_BASE_URL=` counts as unset (SDK default origin).
- Session statuses are lowercase (`idle`, `starting`, `running`, `stopping`, `stopped`, `failed`). The list defaults to `status=running`; pass comma-separated statuses for history. `GET /sessions` rejects `order`. Failed sessions carry a structured `failure` (`code`, `provider`, `message`, `ts`), not `message`. Fetch session detail for `agent_id`. A null ID marks an ephemeral session.
- Agora Console project APIs use `/dev/v1/*` on `api.agora.io`, unlike v3 resources. Their responses contain `sign_key`; sanitize every success response before returning it to the browser.
- The API currently exposes more than one response-envelope family.
- Agent detail may omit the documented `state`. The demo treats agents returned by the Studio list API as live resources.
- The demo does not request version history or use the versions-list response to determine whether an agent can serve traffic.
- The internal design describes `/draft` routes, but the deployed API returns `404` for them. This demo creates and updates complete live agent configurations through the public agent routes.
- Publishing replaces complete nested provider blocks.
- Duplicating is a create operation, not an update: fetch detail, clear the agent ID, then reuse the create form and POST path.
- Agent deletion is irreversible and removes immutable version history. Re-read campaigns immediately before deletion and block while any `scheduled` or `running` campaign references the agent.
- v3 agent PATCH is a JSON merge patch: send `null` to clear a field, and never null a `credential` object you did not change, because its secret values cannot be read back. Send managed credentials as `{"mode":"managed"}` (never `fields: null`), never send `pipeline: null` or `{}`, never echo the read-only `pipeline.tts.model`, and replace `turn_detection`/`silence_config` whole when switching modes. Realtime turn detection and silence settings live on `pipeline`, not `pipeline.mllm`. `src/lib/agent-config.mjs` implements these rules.
- The studio edits cascaded pipelines only. Loading a realtime agent shows a warning; saving switches it to cascaded.
- A stage `url` requires BYOK credentials. With Agora managed credentials the studio omits the LLM `url`. Generic HTTP TTS (`generic_http`) always needs a stored secret and sends its endpoint as `pipeline.tts.url`.
- The `humeai` TTS vendor is retired from the GA contract and is not offered. Sarvam TTS defaults to `bulbul:v3` (pitch/loudness are bulbul:v2 only); MiniMax sends `voice_setting.speed: 1`; ARES accepts optional `keywords`.
- Campaign contacts accept E.164 numbers or SIP usernames/extensions (1–30 characters); one-off test calls still need E.164.
- BYOK credential field names are vendor-specific; this demo sends `api_key`. Check the v3 schema before adding providers that need other fields.
- Session `analysis` is filled in after the call ends and may be omitted during the preview rollout; its absence is not an error. v3 has no transcript or recording API.
- Poll by the returned `agent_session_id`. Missing analysis ends polling after a terminal status.

Contract gaps are tracked in `studio-docs/_workspace/STUDIO_API_PRODUCT_ISSUES.md`.
