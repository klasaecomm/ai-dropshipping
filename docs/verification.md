# What has been verified

State at publication, 30 November 2026.

## Checked by CI on a clean machine

`.github/workflows/ci.yml` and `.github/workflows/services.yml`, on GitHub-hosted Ubuntu runners:

| Check | Result |
|---|---|
| Typecheck, unit tests, production build | pass |
| Tests against PostgreSQL, one file at a time | pass |
| Runtime tests (`runtime/`, engines and model APIs replaced by doubles) | pass |
| Both Docker images build; `docker compose up` with a generated `.env` and no AI keys; health and readiness; login with a wrong and the right password; demo seed twice, five finished stages, an image served, reset; stack restarted and data kept | pass |
| `services/bff-ai-marketing`, `services/meta-ads-exchange`: Gradle tests (Testcontainers) and jar | pass |
| `services/aliexpress-exchange` | passes with the AliExpress SDK jar present; the public repository does not contain the jar, so its job is skipped with a notice |

## Checked by hand

- **Start without Docker, from the documentation only**, on macOS with bun 1.4.5 and Node 22: `init-env.sh`,
  `start-local.sh` on an empty database, login, every navigation item on an empty installation, demo seed and reset,
  every tab of the demo product.
- **A real agent run through the local runtime**, with Claude models reached through an Anthropic-compatible gateway:
  a quick query with a JSON schema; an agent session that writes a file and serves it as an artifact; a second run in the
  same session that remembers the first; and, from the panel, "propose brand names" on the demo product (four names after
  about four and a half minutes) and the supplier stage on a product added by hand, which used the panel's MCP tools and
  ended as a partial result because no AliExpress service was connected.
- **The full test suite locally**: 2482 tests pass against PostgreSQL, 10 are skipped by an environment condition
  (missing media tools); 25 runtime tests pass.

## Not verified

- **OpenAI.** Image generation, GPT queries and Codex agents were exercised only against doubles. No run was made with a
  real OpenAI key.
- **A whole product from search to campaign on the local runtime.** It cannot be done there: several stages need machines
  with a logged-in browser (see "Differences from production" in the README).
- **The integration services against the real AliExpress and Meta APIs** in this public form. Their tests run against
  doubles and containers; `services/docker-compose.integrations.yml` was checked for syntax only.
- **Stripe, Resend, Cloudflare** in this public form.
- **The shortened research method and ad format library.** They keep the structure the code needs and their tests pass;
  the quality of what an agent produces from them was not measured.
- **Safari.** The session cookie is `Secure`; Chrome and Firefox accept it on `http://localhost`, Safari was not tried.

## Known rough edges

- When a stage fails for lack of configuration, the panel shows a generic message; the cause is in the stage details
  and the runtime log.
- A stage that lacks an integration can start an agent before it finds that out.
- Agents are not isolated from the runtime's environment (see the security section of `runtime/README.md`).
