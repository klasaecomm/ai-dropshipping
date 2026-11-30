# Running without Docker

You need bun 1.4, Node 22 and a PostgreSQL database you can connect to. ffmpeg and Chromium are optional: without them
video thumbnails and store previews are not rendered.

```bash
scripts/init-env.sh        # creates .env and prints the panel password
```

Add the database address to `.env`; the database must exist, the panel creates and migrates the schema itself on start.

```
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/dropshipping_ai
```

Start the panel (installs dependencies and builds on every run; `--no-build` skips that):

```bash
scripts/start-local.sh
```

Open <http://localhost:8080> and log in. Files go to `./data`.

Demo data, from a second terminal:

```bash
scripts/demo.sh seed
scripts/demo.sh reset
```

## AI stages

Put `ANTHROPIC_API_KEY` (and optionally `OPENAI_API_KEY`) into `.env` and start the runtime in another terminal. It reads
the same `.env`:

```bash
scripts/start-runtime.sh
```

`scripts/start-local.sh` points the panel at `http://127.0.0.1:8090` whenever `.env` has a `RUNTIME_API_KEY`, which
`init-env.sh` always generates. If the runtime is not running, AI stages fail with "runtime unreachable".

Agents run as your user, without permission prompts, and can execute any command on this machine. See the security
section of [runtime/README.md](../runtime/README.md).

## Other ports

Set `PORT` and `APP_ORIGIN` together in `.env` (for example `PORT=8081`, `APP_ORIGIN=http://localhost:8081`), and
`STORE_SHOP_ORIGIN` to the same port on another host name (`http://shops.localhost:8081`); the panel tells store requests
from panel requests by host name. For the runtime use `RUNTIME_PORT` and set `SRODOWISKO_URL` to match.
