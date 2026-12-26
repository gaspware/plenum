# Plenum

Self-hosted coding agent web app, developed by Gaspware.

Plenum runs as a Compose stack: the web app, PostgreSQL, a Docker proxy and the sandbox image. **It is for a trusted Docker host and trusted users** (see [Sandboxes](#sandboxes)).

To install on a Linux server with a domain pointing to it:

```sh
curl -fsSL https://raw.githubusercontent.com/gaspware/plenum/main/install.sh | sudo sh
```

To upgrade, roll back or install by hand, see [docs/install.md](docs/install.md). Changes are in [CHANGELOG.md](CHANGELOG.md).

## Android apps

Set `ANDROID=1` and redeploy, then choose **Android apps** under a project's Settings, Image and services. By doing so you accept Google's [Android SDK License](https://developer.android.com/studio/terms).

- Tasks build with `android-build`; the APK or AAB appears in the Outputs tab, where you can sign it. The signing key is stored encrypted and is never put where agents run.
- For an Expo app, start the preview and press **Open on phone** (needs `PREVIEW_URL` and Expo Go).
- "Make the app store kit" gives icons, a splash image, screenshots of the running web app and checked store texts.
- Needs an x86-64 server, about 10 GB of disk, and memory: an Android project's sandbox may use `ANDROID_MEMORY_MB` (5120). On an 8 GB server one build at a time fits, with little left over; larger Expo apps may not build there.
- Builds only the `arm64-v8a` architecture, which current phones use. iOS is not covered.

## Local Compose

Needs Docker with Compose, on Linux.

```sh
POSTGRES_PASSWORD=$(openssl rand -hex 24)
cat > .env <<EOF
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
DATABASE_URL=postgres://plenum:$POSTGRES_PASSWORD@postgres:5432/plenum
APP_ENCRYPTION_KEY=$(openssl rand -base64 32)
APP_URL=http://localhost:3000
EOF
printf 'services:\n  web:\n    ports: ["127.0.0.1:3000:3000"]\n' > compose.override.yml
docker compose up -d --build --wait
sudo sandbox/firewall.sh
```

Without the GitHub variables the app starts and shows the setup state.

For development: `npm ci`, then `npm run lint`, `npm run typecheck` and `npm test`.

## Deploy on Coolify

1. Create an application from the `gaspware/plenum` repository, branch `main`, with the **Docker Compose** build strategy and `/docker-compose.coolify.yml`. `main` is the latest release; to stay on one version line, see [Version branches](docs/install.md#version-branches).
2. Set the domain of the `web` service, such as `https://plenum.example.com:3000`. Coolify's Traefik serves it with TLS. Give no other service a domain, and leave **Connect to predefined network** off.
   Under **Advanced > Build**, set **Build arguments** to **Managed manually in Dockerfile**. Otherwise Coolify's Dockerfile rewriting copies the web Dockerfile into the sandbox one and the build fails on `/package.json: not found`.
3. Set the environment variables below.
4. Install the [host firewall](#host-firewall-required) on the server.
5. Deploy, then check the health endpoint.

| Variable | Value |
| --- | --- |
| `ALLOWED_GITHUB_LOGINS` | Comma-separated GitHub logins |
| `ALLOWED_GITLAB_LOGINS`, `ALLOWED_GITEA_LOGINS` | Optional: the same for GitLab and Gitea |
| `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY` | From the [GitHub App](#github-app-sign-in) |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `LUMO_API_KEY` | Optional instance-wide keys. Users can save their own in Settings |
| `OPENROUTER_BASE_URL` | Optional, for another OpenRouter-compatible endpoint |
| `MODEL_ALLOWED_HOSTS` | Optional. Private `host:port` pairs that OpenAI-compatible APIs and MCP servers set in Settings may use. Public addresses always work |
| `BRAVE_SEARCH_API_KEY`, `TAVILY_API_KEY` or `SEARXNG_URL` | Optional. Lets agents search the web; the first one set is used. SearXNG needs its JSON format enabled. Reading pages works without them |
| `SMTP_URL`, `SMTP_FROM` | Optional, for email alerts and password reset, such as `smtps://user:password@smtp.example.com:465` and `plenum@example.com`. Browser alerts need no setup |
| `UPDATE_CHECK` | Optional. `off` stops the owner's check for new releases on GitHub |
| `PREVIEW_URL` | Optional. Turns on the [live app preview](#live-app-preview) |

Coolify generates the rest and shows them under **Environment Variables**:

- `SERVICE_URL_WEB`: the public URL, from the domain (the app's `APP_URL`).
- `SERVICE_HEX_64_WEBHOOK`: use it as the GitHub App's webhook secret.
- `SERVICE_PASSWORD_64_POSTGRES`: the database password.
- `SERVICE_REALBASE64_32_ENCRYPTION`: the app's `APP_ENCRYPTION_KEY`. Keep a copy: stored keys and tokens cannot be read without it.

Database migrations run when the server starts.

## The agents' browser

Builder and Reviewer can use the running app in a headless Chromium inside the task's sandbox: open a page, click, type and take screenshots that show up in the chat. It starts the app with the preview's command, needs no `PREVIEW_URL`, has the sandbox's network limits and no Plenum session, and closes after five idle minutes. A sandbox created before the image had a browser is recreated the first time it is needed: the workspace stays, other files in the container do not.

## Live app preview

The workspace's **Preview** tab runs a project's app in its sandbox and shows it beside the chat. The app is untrusted code, so it gets its own origin:

1. Add a DNS record for a second hostname, such as `preview.plenum.example.com`, pointing at the server.
2. In Coolify, add it as another domain of the `web` service, with port 3001: `https://preview.plenum.example.com:3001`.
3. Set `PREVIEW_URL=https://preview.plenum.example.com` and redeploy.

Only the project's owner, signed in to Plenum, can open a preview. Traffic reaches the sandbox through `docker exec`, so the firewall and networks stay as they are. All projects share the preview origin: opening another project's preview clears the previous app's browser storage, and one project's preview works at a time per browser. Service workers are refused.

## Games and desktop programs

`/playtest` has an agent play your game and report crashes, slow spots and dead ends, with steps to reproduce them. Add what to try or how the controls work after the command. It stops after 15 minutes or 120 actions, and the run's budgets apply. Web games need nothing extra.

For desktop programs and Godot, set `GAMES=1` and rebuild the images (x86-64, several hundred MB larger). A Godot project's preview command is then filled in, and the **Preview** tab shows the running window, where you can play it too. Other programs: use `plenum-window '<command>'` with port 6080. It needs the default sandbox image, not a project's own.

There is no GPU and no sound. 2D games and tools run well; 3D is slow, only OpenGL works (Godot's Compatibility renderer), and frame rates say nothing about a player's machine. A sandbox gets 2 GB of memory and 2 processors unless you raise `SANDBOX_MEMORY_MB` and `SANDBOX_CPUS`; on an 8 GB server run one game at a time.

## Hardware

Set `HARDWARE=1` and rebuild the images to add `arduino-cli` with the Arduino AVR and ESP32 cores (several GB larger, default sandbox image only). Agents build into `build/`, and the **Outputs** tab shows **Flash** beside `.merged.bin` (ESP32) and `.hex` (Uno and Nano with an ATmega328 or 168) files. Flashing runs in your browser, over USB from the computer you are sitting at: you pick the device in the browser's own dialog, and the server never touches it. It needs HTTPS and Chrome, Edge, Opera or Firefox 151 or newer on a computer. Safari, iPhone and iPad cannot do it.

## Charts, tables and notebooks

Ask for a chart or a table and an agent shows the file in the chat: pictures, CSV, Jupyter notebooks with their outputs, HTML (without scripts) and text. `NOTEBOOKS=1` adds Jupyter, pandas and matplotlib to the sandbox image; without it an agent has to install what it needs first.

## Server page

The owner finds health checks (sandbox firewall, webhooks, disk, backups) and each checkout's disk usage at
**Settings > Server** (`/server`).

## Health endpoint

`GET /api/health` returns `200 {"status":"ok"}`, or `503` when the database is unreachable.

## GitHub App (sign-in)

Create a GitHub App (Settings → Developer settings → GitHub Apps) named Plenum, developed by Gaspware.

- Callback URL: `APP_URL` + `/api/auth/callback`
- Webhook URL: `APP_URL` + `/api/github/webhook`, with a secret
- Keep "Expire user authorization tokens" enabled
- Repository permissions: Contents, Pull requests and Issues (read and write); Metadata, Checks, Commit statuses and Actions (read). No Workflows access.
- Optional: Dependabot alerts (read), to list dependency alerts and fix them from the repository tab.
- Optional: Repository creation (read and write), to create repositories from the New project page. Each existing installation has to accept it.
- Events: check suite, check run, workflow run, status, issue comment, pull request review, pull request review comment
- Generate a private key, and install the app on the repositories Plenum should work on

People sign in with GitHub, GitLab, Gitea, an email password or a passkey, with optional two-factor codes. The first account becomes the owner: an allowlisted provider sign-in, or an email account made at `/setup` with the code from the server log. The owner can invite people by email, approve other accounts, and remove them again under **Settings > Server**. Under **Member limits** there, the owner sets a monthly budget and a task limit for each member, and confirms a member's email on servers that send none.

### CI repair and mentions

- **CI repair:** a failed check, workflow run or status on a commit that Plenum's agent pushed starts a repair run, up to the project's attempt limit. Failures on other commits start nothing. It needs the Checks, Commit statuses and Actions read permissions.
- **Mentions:** `@<app-slug>` in an issue, pull request or review comment starts a run only if the author can sign in to Plenum and has write access to the repository. Mentions in quotes and code are ignored. On a pull request, the run works on its branch, which becomes the project's working branch; pull requests from forks and uncommitted changes are declined. A mention on an issue switches back to the project's own branch.
- **Autopilot** (project setting, off by default): review comments and change requests on pull requests Plenum pushed start a run that commits and pushes, and failing checks are repaired. No mention is needed, but the reviewer needs write access; bots are ignored. It shares the CI repair attempt limit and never merges. On Gitea only the review's own text arrives, not its inline comments. A Gitea webhook added earlier needs the pull request review event.

## Claude Code

Off by default. With `CLAUDE_CODE=1` the sandbox image includes the published Claude Code package, unmodified, and each task gets a **Run Claude Code** terminal beside the shell. By turning it on you accept Anthropic's [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) and the [conditions for offering Claude Code](https://code.claude.com/docs/en/legal-and-compliance). Rebuild the images after changing it. A project can also be a **terminal project** that runs Claude Code (chosen when it is created, or in its settings): the terminal, files and editor, without Plenum's agents.

- Each user signs in with their own account. The login is kept in a volume per user, outside database backups, and deleted from **Settings**.
- It runs in a container of its own, so Plenum's agents cannot read the login. Code from the repository that Claude Code runs can, so use it on repositories you trust. In a project shared with editors, the terminal too ignores the repository's Claude Code settings, hooks and MCP servers, and git hooks.
- Plenum's budgets, usage page and approvals do not apply to it.
- `CLAUDE_CODE_CHAT=1` also adds a chat view on it (`claude -p`), which sends only what you type and asks before Claude Code changes files or runs commands. It ignores the repository's own Claude Code settings, hooks and MCP servers. Anthropic's policy does not clearly allow this view; turn it on at your own risk. A restart of the app starts its conversations over.
- The container has `CLAUDE_CODE_MEMORY_MB` (4096) of memory. At most `CLAUDE_CODE_MAX_RUNNING` (1) run at once; opening another stops the least recently used.

## Other terminal agents

Off by default. Name any of them in `TERMINAL_AGENTS` (for example `codex,vibe`) and rebuild the images; each gets its own terminal, container and saved login, like Claude Code, and projects shared with editors do not offer them. By turning one on you accept its vendor's terms for running it on your server:

| Name | Agent | Sign in with | Terms |
| --- | --- | --- | --- |
| `codex` | OpenAI Codex CLI | ChatGPT (choose device code) or an API key | [OpenAI](https://openai.com/policies/terms-of-use/) |
| `vibe` | Mistral Vibe | Mistral account or an API key | [Mistral](https://legal.mistral.ai/terms) |
| `lumo` | Proton Lumo Code | a Proton plan that includes the Lumo API (`/login`), or a Lumo API key | [GPL-3.0](https://github.com/ProtonLumo/lumo-code/blob/main/LICENSE) and [Proton's terms](https://proton.me/lumo/terms) |
| `opencode` | OpenCode | your model provider's key | [MIT](https://github.com/sst/opencode/blob/dev/LICENSE), and each provider's terms |
| `copilot` | GitHub Copilot CLI | a GitHub account with Copilot | [license](https://github.com/github/copilot-cli/blob/main/LICENSE.md) |

Use an agent only interactively with your own account; do not share logins.

Lumo Code is downloaded from Proton when you build the image; keep it out of images you publish, as its source cannot be built outside Proton. The **Proton Lumo** model provider uses the [Lumo API](https://proton.me/lumo/api) with your own key, over TLS, without Lumo's extra end-to-end encryption.

## Asking before new websites

A project setting (**Network**). Its containers then have no direct internet: an `egress` service in the Compose file is their only way out, and waits for your answer for a new site. It needs the current `sandbox/firewall.sh`: **copy it to the host again and run it** after upgrading. If the app is not reachable as `http://web:3000` from that service, set its `EGRESS_APP_URL`.

## Sandboxes

Each project runs in its own container, on its own network and workspace volume.

**This deployment is for a trusted Coolify host and trusted users.** The app manages containers through Plenum's own Docker proxy (`docker-proxy/proxy.mjs`), which is required: never mount the Docker socket into the app, because that is root on the host. The proxy reads every request and its body, and allows only unprivileged sandbox containers, without host directories or host namespaces.

### Images and services

A project's settings can swap the sandbox image and add PostgreSQL, MariaDB or Redis on the project's own network, with `app` as user, password and database. An image of its own must be Debian or Ubuntu based and contain git; it runs as user 1000 without the browser tool, and terminal agents stay in the default image. Images come from Docker Hub, GHCR, MCR, Quay, public ECR and GitLab's registry; add others with `SANDBOX_REGISTRIES`. Each service may use 512 MB.

### Host firewall (required)

Docker alone does not stop a sandbox from reaching the host, cloud metadata, or private networks. Copy `sandbox/firewall.sh` to the Docker host as `/usr/local/sbin/plenum-firewall`, make it executable, and run it at every boot with `/etc/systemd/system/plenum-firewall.service`:

```ini
[Unit]
Description=Plenum sandbox firewall
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/plenum-firewall

[Install]
WantedBy=multi-user.target docker.service
```

```sh
sudo systemctl daemon-reload && sudo systemctl enable --now plenum-firewall
```

Each project uses one Docker network. Docker's default address pools allow about 30; for more, add smaller `default-address-pools` in `/etc/docker/daemon.json`.

Limits per sandbox: `SANDBOX_MEMORY_MB` (2048), `SANDBOX_CPUS` (2), `SANDBOX_COMMAND_TIMEOUT_SECONDS` (600, the maximum).

Each task has a sandbox of its own. At most `SANDBOX_MAX_RUNNING` (3) run at once, over all projects, so
plan for that many times `SANDBOX_MEMORY_MB`; further tasks wait. A sandbox unused for
`SANDBOX_IDLE_MINUTES` (30) is stopped, which also ends its preview. Its files stay until the task is deleted.

## Backups

The owner manages database backups at **Settings > Database backups** (`/backups`): a daily `pg_dump`
(on by default, 03:00 UTC, newest 7 kept), backups on demand, downloads, copies to S3-compatible storage, and a test
restore into a throwaway database that never touches live data. Files are in the `backups` volume. It is on the same
server as the database, so set up **Off-server storage** (any S3-compatible bucket) there, or download copies, to
survive losing the server.
Coolify's scheduled backups do not cover a database inside a Docker Compose application.

Not in a database backup:

- `APP_ENCRYPTION_KEY` (on Coolify, `SERVICE_REALBASE64_32_ENCRYPTION`). Keep it separately: without it
  the stored keys, tokens and variables cannot be read.
- Sandbox files, including uncommitted work. To archive them, run on the Docker host:

```sh
for v in $(docker volume ls -q --filter label=plenum.project); do
  docker run --rm -v "$v":/w:ro -v "$PWD":/b alpine:3 tar czf "/b/$v.tar.gz" -C /w .
done
```

### Restore a backup over the live database

This replaces everything. Use the same `APP_ENCRYPTION_KEY` as when the backup was made. Find the
containers with `docker ps`, then run on the Docker host, with the downloaded file in the current folder:

```sh
docker stop <web-container>
docker exec <postgres-container> dropdb -U plenum --force plenum
docker exec <postgres-container> createdb -U plenum plenum
docker exec -i <postgres-container> pg_restore -U plenum -d plenum --no-owner --exit-on-error < plenum-YYYYMMDD-HHMMSS.dump
docker start <web-container>
```

Everyone signs in again afterwards. In Coolify, keep **Delete unused volumes** off.

## How Plenum is built

Plenum is an AI coding tool, and it's built with AI coding tools. Most of the code was written with Claude, with help from Cursor and local models, and most commits are made through Claude. Gaspware decides what gets built, tests it and is responsible for every release.

Changes go through pull requests, and automated tests are run before a release. Found something wrong? Please [open an issue](https://github.com/gaspware/plenum/issues), or [report security problems privately](https://github.com/gaspware/plenum/security/advisories/new).

## License

[GNU Affero General Public License v3.0](LICENSE). If you offer a changed Plenum to others over a network, you must offer them its source.
