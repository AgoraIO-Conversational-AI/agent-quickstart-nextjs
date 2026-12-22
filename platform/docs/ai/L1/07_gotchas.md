# Gotchas

- v3 lives at `https://agents.api.agora.io/v1/projects/{appid}`. Any other origin uses `/conversational-ai/v1/projects/{appid}`. The SDK builds both paths. A blank `AGORA_AGENTS_V3_BASE_URL=` counts as unset (SDK default origin).
- Session list defaults to `status=running`; pass comma-separated statuses for history. Fetch session detail for `agent_id`. A null ID marks an ephemeral session.
- Agora Console project APIs use `/dev/v1/*` on `api.agora.io`, unlike v3 resources. Their responses contain `sign_key`; sanitize every success response before returning it to the browser.
- The API currently exposes more than one response-envelope family.
- Agent detail may omit the documented `state`. The demo treats agents returned by the Studio list API as live resources.
- The demo does not request version history or use the versions-list response to determine whether an agent can serve traffic.
- The internal design describes `/draft` routes, but the deployed API returns `404` for them. This demo creates and updates complete live agent configurations through the public agent routes.
- Duplicating is a create operation, not an update: fetch detail, clear the agent ID, then reuse the create form and POST path. A realtime pipeline needs its provider key, which cannot be read back, so its copy starts as a cascaded agent and the form warns about it.
- Agent deletion is irreversible and removes immutable version history. Re-read campaigns immediately before deletion and block while any `scheduled` or `running` campaign references the agent.
- v3 agent PATCH is a JSON merge patch: send `null` to clear a field, and never null a `credential` object you did not change, because its secret values cannot be read back. `agentUpdatePatch` in `src/lib/agent-config.mjs` sends only what changed in the form, so settings the form does not show (tools, MCP servers, turn detection) keep their saved values. It never sends the read-only `pipeline.tts.model` or a null `pipeline`.
- Changing a stage's vendor clears the old provider's params, endpoint and headers. Changing to Agora managed clears a saved custom endpoint and the MiniMax `group_id`, because v3 accepts them only with your own key.
- v3 merges `credential.fields`, rejects null values there, and rejects names the vendor does not use. An own key therefore cannot directly replace one stored under other field names (for example ElevenLabs `key` to Deepgram `api_key`). `agentUpdate` in `src/lib/agent-config.mjs` plans two PATCHes for that case: an Agora managed provider first, which clears the fields, then the chosen one. If the second fails, the form says that the agent uses the managed provider for now.
- Agora managed credentials work only with ARES and Deepgram ASR, OpenAI LLM, and Cartesia, Fish Audio, MiniMax and OpenAI (`tts-1`) TTS, and some allow only certain models. `MANAGED_MODELS` in `src/lib/agent-config.mjs` holds the list.
- The SDKs save the LLM model as `llm.model`; this form saves it as `llm.params.model`. The form reads both and changes the one the agent already uses.
- The form edits cascaded pipelines only. A realtime agent shows a warning, and editing its ASR, LLM or TTS settings switches it to cascaded. Renaming it does not.
- BYOK credential field names are vendor-specific. `credentialFields` in `src/lib/agent-config.mjs` lists them; most are `api_key`. Amazon ASR and TTS need two, so the form shows a second secret picker for them.
- Campaign contacts can be E.164 numbers or SIP usernames (1 to 30 characters). One-off test calls need an E.164 number.
- Hume AI TTS (`humeai`) is retired and v3 rejects it. An agent that still uses it loads, but the user must pick another TTS vendor before saving.
- Session `analysis` is filled in after the call ends and may be omitted; its absence is not an error. v3 has no recording API, and it returns conversation history only while a session runs. This demo shows neither.
- Poll by the returned `agent_session_id`. Missing analysis ends polling after a terminal status.

Contract gaps are tracked in `studio-docs/_workspace/STUDIO_API_PRODUCT_ISSUES.md`.
