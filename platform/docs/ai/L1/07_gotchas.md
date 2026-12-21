# Gotchas

- v3 lives at `https://agents.api.agora.io/v1/projects/{appid}`. Any other origin uses `/conversational-ai/v1/projects/{appid}`. The SDK builds both paths. A blank `AGORA_AGENTS_V3_BASE_URL=` counts as unset (SDK default origin).
- Session list defaults to `status=running`; pass comma-separated statuses for history. Fetch session detail for `agent_id`. A null ID marks an ephemeral session.
- Agora Console project APIs use `/dev/v1/*` on `api.agora.io`, unlike v3 resources. Their responses contain `sign_key`; sanitize every success response before returning it to the browser.
- The API currently exposes more than one response-envelope family.
- Agent detail may omit the documented `state`. The demo treats agents returned by the Studio list API as live resources.
- The demo does not request version history or use the versions-list response to determine whether an agent can serve traffic.
- The internal design describes `/draft` routes, but the deployed API returns `404` for them. This demo creates and updates complete live agent configurations through the public agent routes.
- Publishing replaces complete nested provider blocks.
- Duplicating is a create operation, not an update: fetch detail, clear the agent ID, then reuse the create form and POST path.
- Agent deletion is irreversible and removes immutable version history. Re-read campaigns immediately before deletion and block while any `scheduled` or `running` campaign references the agent.
- v3 agent PATCH is a JSON merge patch: send `null` to clear a field, and never null a `credential` object you did not change, because its secret values cannot be read back.
- BYOK credential field names are vendor-specific. `credentialFieldName` in `src/lib/agent-config.mjs` maps them; most are `api_key`. The form offers one secret per stage, so providers that need two fields (Amazon ASR and TTS) cannot use your own key here.
- Hume AI TTS (`humeai`) is retired and v3 rejects it. An agent that still uses it loads, but the user must pick another TTS vendor before saving.
- Session `analysis` is filled in after the call ends and may be omitted; its absence is not an error. v3 has no recording API, and it returns conversation history only while a session runs. This demo shows neither.
- Poll by the returned `agent_session_id`. Missing analysis ends polling after a terminal status.

Contract gaps are tracked in `studio-docs/_workspace/STUDIO_API_PRODUCT_ISSUES.md`.
