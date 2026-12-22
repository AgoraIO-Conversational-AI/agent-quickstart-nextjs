# Agora Conversational AI Next.js Quickstart — Repo Card

> Official Next.js quickstart for building browser-based voice AI agents with Agora Conversational AI Engine.

## Identity

| Field | Value |
| --- | --- |
| Repo | `AgoraIO-Conversational-AI/agent-quickstart-nextjs` |
| Type | `frontend-app` |
| Language | TypeScript, Next.js 16 App Router, React 19 |
| Deploy Target | Local Node.js dev server, Vercel |
| Owner | Agora Conversational AI / DevEx |
| Recipe Role | base |
| Recipe Version | 0.1.0 |
| Recipe Status | stable |
| Last Reviewed | 2026-12-22 |

## Branches

- `main`: v3 quick start. No region setting; one general host (`https://agents.api.agora.io`) serves all regions.
- `v2`: maintained v2 quick start with `AGORA_AREA` (default `US`). Some Console regions switch to region-appropriate providers that need `LLM_API_KEY` and `TTS_API_KEY`. It still receives fixes and is maintained long term.

## L1 — Summaries

The Audience column helps agents prioritise: **Use** = consuming the repo behavior, **Maintain** = changing internals.

| File | Purpose | Audience |
| --- | --- | --- |
| [01_setup](L1/01_setup.md) | Environment setup, quick commands, env vars, verification safety | Use & Maintain |
| [02_architecture](L1/02_architecture.md) | End-to-end runtime architecture and data flow | Maintain |
| [03_code_map](L1/03_code_map.md) | Directory/module map and ownership boundaries | Maintain |
| [04_conventions](L1/04_conventions.md) | Coding conventions, lifecycle patterns, and doc sync rules | Maintain |
| [05_workflows](L1/05_workflows.md) | Common task recipes (run, modify, validate, ship) | Use & Maintain |
| [06_interfaces](L1/06_interfaces.md) | API contracts, event payloads, env contracts | Use & Maintain |
| [07_gotchas](L1/07_gotchas.md) | High-impact pitfalls and known failure modes | Maintain |
| [08_security](L1/08_security.md) | Secret handling, trust boundaries, auth/token model | Maintain |

The [Platform app](../../platform/README.md) runs independently under `platform/`. Keep its dependencies and server-side Customer ID and Customer Secret separate from the root RTC app.
