# Agent runtime

A small HTTP service that runs the panel's AI work on your own API keys. The panel never calls a model
directly: it sends agent sessions, quick model queries and image requests to this service over the `/v1`
contract described below. This service runs them locally:

- agent sessions with `claude` models: [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) (Claude Code as a library);
- agent sessions with other models: [Codex SDK](https://github.com/openai/codex/tree/main/sdk/typescript), when `OPENAI_API_KEY` is set;
- quick queries: Anthropic Messages API for `claude-*`, OpenAI Responses API for everything else;
- images: OpenAI Images API (generation, or edits when reference images are given).

One Node 22 process, no build step, no database. State is JSON files under `RUNTIME_DATA_DIR`.

## Running

```sh
cd runtime
npm ci
RUNTIME_API_KEY=change-me ANTHROPIC_API_KEY=sk-ant-... npm start
```

Point the panel at it:

```sh
SRODOWISKO_URL=http://127.0.0.1:8090
SRODOWISKO_KONTRAKT=v1
SRODOWISKO_API_KEY=change-me   # same value as RUNTIME_API_KEY
```

Tests (no network, no keys; engines and model APIs are replaced by doubles): `npm test`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `RUNTIME_API_KEY` | required | Bearer key the panel must send on every `/v1` request. |
| `ANTHROPIC_API_KEY` | unset | Key for Claude agents and Claude queries. `ANTHROPIC_AUTH_TOKEN` (plus `ANTHROPIC_BASE_URL`) works instead, e.g. for a gateway. Without it the runtime starts, and requests that need Claude fail at once with `anthropic_not_configured`. |
| `OPENAI_API_KEY` | unset | Enables images, GPT queries and Codex agents. Without it those requests fail at once with `openai_not_configured`. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible endpoint for queries and images; also passed to Codex. |
| `RUNTIME_GPT_FALLBACK` | unset | `claude` (or a Claude model id) runs requests for non-Claude text models on Claude when `OPENAI_API_KEY` is not set. `claude` means `claude-opus-5-5`. Image requests never fall back. |
| `RUNTIME_MODEL_MAP` | empty | Rename models before routing, e.g. `gpt-6.1-sol=gpt-5,gpt-image-2.5-flare=gpt-image-1`. Use it when your account does not have the model names the panel asks for. |
| `RUNTIME_MAX_CONCURRENT_RUNS` | `2` | Agent runs executing at the same time (runs of one session always go one after another). |
| `PORT` | `8090` | Listen port. |
| `RUNTIME_DATA_DIR` | `./data/runtime` | State, session directories, run outputs, uploaded files, images. Keep it on a volume. |

Model names the panel uses: `claude-opus-5-5` (store builder, product card, supplier payment), `gpt-6.1-sol`
(the default for most queries and agent steps, store review), `gpt-6.1-terra`, `gpt-image-2.5-flare` and
`gpt-image-2.5-sunburst` (images). Most of the panel's AI steps ask for `gpt-6.1-sol`, so a setup with only an
Anthropic key needs `RUNTIME_GPT_FALLBACK=claude` to do anything useful.

## Routes

All routes except `/healthz` require `Authorization: Bearer <RUNTIME_API_KEY>`. Errors are
`{"error": {"code", "message"}}` with status 400 (bad JSON), 401, 404, 409 (idempotency conflict, request
still in progress), 413 (too large) or 422 (validation; unknown fields are rejected, not ignored).

| Method | Path | What it does |
|---|---|---|
| `GET` | `/healthz` | `{"ok": true}`, no auth. |
| `POST` | `/v1/sessions` | New agent session and its first run. `Idempotency-Key` required: the same key and body return the existing session (`202`, `Idempotent-Replayed: true`), the same key with another body is `409`. Returns `{session_id, run_id, status}`. |
| `GET` | `/v1/sessions?idempotency_key=` | Find a session by its key. |
| `GET` | `/v1/sessions/:id` | Session settings, `current_run`, the last 50 runs (newest first), summed `usage`. |
| `POST` | `/v1/sessions/:id/messages` | Next run in the same session: same directory, same agent conversation. `Idempotency-Key` unique within the session. |
| `GET` | `/v1/runs?idempotency_key=` | The run created by a session key or message key; `{runs: []}` means the request never arrived. |
| `GET` | `/v1/runs/:id` | Run state, final message (`result`), `error {code, message}`, `usage`, `artifacts`. |
| `GET` | `/v1/runs/:id/events?after=` | Run events after a sequence number (500 per page): start, model retries, assistant text, tool calls and results (truncated to 4000 characters), finish. |
| `POST` | `/v1/runs/:id/cancel` | Cancels the run and its pending automatic continuations. |
| `GET` | `/v1/runs/:id/artifacts/:name` | A file the agent saved in `wynik/<run_id>/` (name may contain `/`), plus `last-message.txt`. |
| `POST` | `/v1/files?name=` | Upload an input file (body = bytes, up to 16 MiB) → `201 {file_id, status: "ready", bytes, sha256}`. Reference it in `files: [{file_id, path}]` of a session or message; it is copied into the session directory under `path`. |
| `GET` | `/v1/files/:id` | File metadata. |
| `POST` | `/v1/queries` | One model call, answer in the same response. Supports `instructions`, `images` (data URLs or http(s) links, which the runtime downloads), `schema` (JSON Schema; the parsed object is returned in `data`), `web_search`. Idempotent by key; a replay does not call the model again. |
| `GET` | `/v1/queries?idempotency_key=`, `/v1/queries/:id` | A stored query. |
| `POST` | `/v1/images` | Generate an image, or edit with up to 16 references (`input_fidelity: high`). Returns `b64` and `file.url`; a replay of the key returns the stored image with `b64: null`. |
| `GET` | `/v1/images?idempotency_key=`, `/v1/images/:id`, `/v1/images/:id/file` | A stored image and its PNG. |
| `GET` | `/v1/capabilities` | Two local workers (`local-claude`, `local-codex`; the second is online only with OpenAI or the GPT fallback), served model ids, limits. `browser_ready` is always `false`. |

### Session body

`agent` (`claude` or `codex`), `model`, `effort` (`low`…`max`) and `prompt` are required. Optional:
`instructions` (appended to the agent's system prompt), `files`, `mcp.servers` (`[{name, url, headers}]`,
HTTP MCP servers given to the agent), `web_search` (default `true`; `false` removes web search and fetch),
`timeout_sec` (60–172800, default 7200), `auto_resume`, `fast`, `metadata` (returned unchanged).
Accepted for compatibility and ignored: `mcp.presets`, `retain_days`, `browser` (there is no shared browser;
the agent is told so). `worker_id` and `computer_use: true` fail the run, see below.

The engine follows the model, not the `agent` field: a Claude model runs on the Claude Agent SDK, any other
model on Codex (or on Claude with `RUNTIME_GPT_FALLBACK`). The run's `agent` and `model` show what actually ran.

### Runs

States: `queued → running → succeeded | failed | cancelled | interrupted`. Error codes on runs:
`rate_limit`, `model_overloaded`, `auth`, `model_rejected`, `timeout`, `worker_lost` (the runtime stopped
while the run was in progress), `machine_unavailable`, `openai_not_configured`, `anthropic_not_configured`,
`agent_error`. An output file that cannot be read is left out of `artifacts` and listed in an
`artifacts_skipped` event.

`auto_resume` (default `{"rate_limit": true, "timeout": false, "worker_lost": true, "max": 6}`) adds a
continuation run (`kind: auto_resume`, `parent_run_id`, `attempt_no + 1`) in the same session with the prompt
"Continue the work from where you stopped. Do not start over." Rate limits wait 1, 5, 15, 30 minutes,
overload 30 s to 15 minutes, timeouts and restarts continue at once. The panel follows the chain through
`continuation_run_id`.

Every run's prompt ends with a short note telling the agent that its final message is the result and that
files saved in `wynik/<run_id>/` are delivered.

### Queries and images

Result is always known: `state: succeeded`, or `failed` with `error {code, message, status?, retryable}`.
Codes: `model_rejected` (4xx or refusal, do not retry), `model_error` (429/5xx, or a response the runtime
could not handle), `timeout`, `model_unreachable`, `invalid_output` (no JSON object for a `schema`, or no
image), `invalid_input` (a linked image could not be downloaded), `openai_not_configured`,
`anthropic_not_configured`, `interrupted` (the runtime restarted during the call). `retryable: true` means: send the same request again under a new key. A request with the same key that
is still running gets `409 query_in_progress` / `409 image_in_progress`.

## What this runtime does not do

The production setup this panel was built for also runs agents on machines with a desktop and a
logged-in Chrome. Those parts are not reproduced here:

- **Logged-in browser and desktop.** Sessions pinned to a machine (`worker_id`) and sessions with
  `computer_use: true` fail at once with `machine_unavailable`. The panel pins a machine for everything that
  needs a logged-in Instagram or Facebook: Instagram search and login checks, competitor brand discovery for
  own products, competitor reels from Instagram, Facebook Pages, and the Facebook and Instagram login forms.
  The panel shows these steps as failed with that error.
- Sessions that ask for `browser: true` without a pinned machine still run, without a shared browser; the
  agent is told there is none and can use headless tools it installs itself. This covers the store builder
  and store review, and also the AliExpress login form and supplier order payment, which cannot succeed
  without a logged-in browser and end with the agent reporting that.
- **Store review after a blocked attempt.** `GET /v1/capabilities` always reports `browser_ready: false`.
  The panel repeats a blocked store review only on a machine with a ready browser, so here such a store
  stays at "review is waiting for a working browser" and does not reach the test purchase.
- **Login windows** (`/v1/workers/:id/logins`) and screen streaming (`/v1/workers/:id/screen`): not
  implemented, `404`.
- **MCP presets** (`mcp.presets`, servers managed by the runtime): none exist here; the run records a
  `notice` event and continues with the servers given in `mcp.servers`.
- Chunked uploads (`/v1/files/:id/parts`), closing sessions, webhooks (`notify`), multi-engine sessions
  (`agent: "any"`), skill archives (`skills`): not used by the panel, not implemented.
- No retention: session directories and outputs stay in `RUNTIME_DATA_DIR` until you delete them.
- No per-client isolation: one key, one client.

## Security

This service is meant for your own machine or a trusted network. Do not expose it to the internet.

- Agents run without permission prompts: Claude Code with `bypassPermissions`, Codex with
  `danger-full-access`. They can run any shell command and reach any network address, with the rights of the
  user running this service. The working directory is the session directory
  (`RUNTIME_DATA_DIR/workspaces/<session_id>`), but that is a starting point, not a sandbox. Run the service
  in a container or as a dedicated user if that matters to you.
- Keys are read from the environment only. They are not written to state files or logs. The environment
  passed to a Claude agent holds the Anthropic credentials, the one passed to a Codex agent the OpenAI key,
  and neither holds `RUNTIME_API_KEY`.
- That is not isolation. An agent runs as the same operating-system user as the runtime, so a command it
  executes can read the runtime's own environment (`/proc/<pid>/environ`: `RUNTIME_API_KEY`, both model keys)
  and the state files of other sessions, including their MCP tokens. Agents read pages from the open web, so
  treat a prompt injection there as able to reach those values. Use keys you can revoke and spending limits
  on the model accounts.
- MCP server headers sent by the panel (bearer tokens scoped to one panel session) are stored in the session
  state file so later runs can reconnect. State files are created with mode `0600`.
- Run events contain truncated tool inputs and outputs, i.e. whatever the agent read or wrote.

## Docker

```sh
docker build -t agent-runtime runtime
docker run -p 8090:8090 -v runtime-data:/data \
  -e RUNTIME_API_KEY=change-me -e ANTHROPIC_API_KEY=sk-ant-... agent-runtime
```

The image contains Node 22 and the agents' everyday tools (git, curl, python3, ripgrep, ffmpeg). The
`claude` and `codex` executables come with the npm packages; nothing else needs to be installed. Data lives in
`/data` (`RUNTIME_DATA_DIR=/data/runtime`), the process runs as the `node` user.

The agents call back into the panel: MCP servers and file links in their tasks use the panel's `APP_ORIGIN`.
The runtime must therefore reach the panel at that address. With `APP_ORIGIN=http://localhost:8080` in Docker
Compose, run the runtime in the panel's network namespace (`network_mode: "service:panel"`) and set
`SRODOWISKO_URL=http://127.0.0.1:8090` for the panel; with separate containers, `localhost` inside the runtime
is not the panel.
