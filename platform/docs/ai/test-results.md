# Documentation validation notes

## 2026-12-21 — Studio update

All 38 tests, lint, typecheck and the production build passed on SDK commit `516d531`. In a browser against a local mock API, an agent update sent only the changed fields, cleared ARES keywords and a saved endpoint, and Speak, Interrupt and a failed End session showed their results. No calls were placed.

Against the production API, temporary agents were saved with every ASR, LLM and TTS provider the form offers, with your own key and, where offered, with Agora managed credentials. Replacing a key, changing providers, switching to managed and back, editing an SDK-saved model and clearing keywords also passed. The keys were placeholders, so this checks that agents save, not that the providers answer.

## 2026-12-21 — SDK 3.0.0

All 14 tests, lint, typecheck and the production build passed on SDK commit `516d531`. Mocked HTTP verified the session paths on the default host and on another origin. No calls were placed.

## 2026-12-18 — Session stop

All 13 tests, lint and the production build passed on SDK commit `eb63537`. Mocked HTTP verified Basic authentication, session start, retrieval and the bodyless `:stop` action. The client now exposes resources directly.

## 2026-12-17 — Platform session lifecycle

- Verified the repo card and all eight L1 documents are present.
- All 13 tests passed with the pinned alpha.4 and SDK commit 780ccfc. Verified module resolution and root sessions for the local build.
- ESLint and Next.js production build passed with the local v3 SDK.
- HTTP was mocked for PSTN start and retrieval. No calls were placed.

## 2026-07-24 — Landing-page action hierarchy

- Moved the customer project switcher into a persistent pill-shaped selector at the top-left of the screen.
- Confirmed the same selector and server-owned project-selection contract are implemented in the Next.js, FastAPI, and Go/Gin demos.
- Removed Delete from landing-page agent cards; guarded deletion remains in the agent editor.
- Confirmed agent cards expose only blue Duplicate and violet View campaigns actions, each with background and movement hover feedback.
- Next.js tests, lint, and production build pass.
- Python and Go client production builds pass.

## 2026-07-24 — Project selection and agent duplication

- Confirmed Console project list/create responses pass through a safe mapper that omits `sign_key`, recording-server data, and all other server-only fields.
- Confirmed project selection is signed in an HTTP-only cookie and the Studio agent proxy plus Outbound Dial route use the same selected App ID.
- Confirmed duplication fetches agent detail, hydrates the shared editor, clears the agent ID, and reuses the existing create request.
- `pnpm test`: 4 passed, including App Certificate non-disclosure.
- `pnpm lint`: passes.
- `pnpm build`: passes, including TypeScript and static page generation.
- Python client and Go client production builds pass with the shared duplicate-agent workflow.
- Python server tests: 12 passed. Go server tests pass.

## 2026-07-23 — Agent deletion workflow

- Confirmed the implementation matches the local Studio delete-agent guide: `DELETE /conversational-ai/v2/projects/{appid}/agents/{agent_id}` removes the agent and immutable version history.
- Confirmed the agent card and agent details page expose Delete at the bottom-left of their footers.
- Confirmed the first action opens an implications dialog and the final destructive action remains disabled until the user types the exact lowercase word `delete`.
- Confirmed the client refreshes campaigns immediately before deletion and does not send DELETE while a `scheduled` or `running` campaign references the agent.
- `pnpm lint`: passes with four existing warnings and no errors.
- `TMPDIR=/tmp pnpm exec next build --webpack`: passes, including TypeScript and static page generation.

## 2026-07-23 — Internal documentation sync

- Replaced stale browser-session-storage claims with the current in-memory React state behavior.
- Removed claims that the demo fetches agent version history or derives publication state from it.
- Clarified that `/api/studio/*` does not expose Outbound Dial; `/api/call` is the dedicated interface.
- Replaced the obsolete `properties.preset` guidance with the demo's explicit provider-block contract.
- Added guarded agent deletion and alphabetical provider ordering to the README and progressive-disclosure conventions.
