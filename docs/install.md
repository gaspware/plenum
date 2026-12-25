# Install Plenum

For a Linux server you trust, used by people you trust: see [Sandboxes](../README.md#sandboxes).
On Coolify, follow [Deploy on Coolify](../README.md#deploy-on-coolify) instead of steps 3 to 5.

## One command

On a plain Linux server (x86-64 or arm64, with systemd), with a domain pointing to it and ports 80 and 443 open:

```sh
curl -fsSL https://raw.githubusercontent.com/gaspware/plenum/main/install.sh | sudo sh
```

It installs Docker if missing, asks for the domain, writes `/opt/plenum/.env` with new secrets, serves HTTPS with Caddy,
installs the [host firewall](../README.md#host-firewall-required) and starts the latest release. Then continue from step 7 under
[Steps](#steps). For GitHub, create the [GitHub App](../README.md#github-app-sign-in), fill in the `GITHUB_APP_*` lines in
`/opt/plenum/.env` and run `cd /opt/plenum && sudo docker compose up -d --no-build --wait`.

- **Settings:** edit `/opt/plenum/.env`. A setting not listed in `docker-compose.yml` needs a line in `compose.override.yml`.
- **Upgrade:** run the same command. It keeps your settings, backs up the database to `/opt/plenum/backups`, then installs the latest release.
- **Without questions:** `... | sudo PLENUM_DOMAIN=plenum.example.com PLENUM_GITHUB_LOGIN=you sh`. `PLENUM_VERSION` picks a release, `PLENUM_DIR` another directory.
- The published images do not include Claude Code, Android, games or hardware tools. For those, install by hand and build.

The rest of this page installs by hand.

## You need

- A server with Docker and Compose. 8 GB of RAM runs the default three sandboxes of 2 GB each only just; lower `SANDBOX_MAX_RUNNING` on less.
- A domain with an A record for the server, and ports 80 and 443 open.
- A GitHub account, and an API key from a model provider.

## Steps

1. Create the [GitHub App](../README.md#github-app-sign-in) with `https://<your-domain>` as `APP_URL`.
2. Get the code:

   ```sh
   git clone https://github.com/gaspware/plenum.git && cd plenum
   ```

3. Write the settings and an HTTPS proxy. Change the first two lines:

   ```sh
   DOMAIN=plenum.example.com
   LOGIN=your-github-login
   PASSWORD=$(openssl rand -hex 24)
   umask 077
   cat > .env <<EOF
   APP_URL=https://$DOMAIN
   POSTGRES_PASSWORD=$PASSWORD
   DATABASE_URL=postgres://plenum:$PASSWORD@postgres:5432/plenum
   APP_ENCRYPTION_KEY=$(openssl rand -base64 32)
   ALLOWED_GITHUB_LOGINS=$LOGIN
   GITHUB_APP_ID=
   GITHUB_APP_CLIENT_ID=
   GITHUB_APP_CLIENT_SECRET=
   GITHUB_APP_PRIVATE_KEY=
   GITHUB_APP_WEBHOOK_SECRET=
   EOF
   cat > compose.override.yml <<EOF
   services:
     proxy:
       image: caddy:2
       restart: unless-stopped
       command: caddy reverse-proxy --from $DOMAIN --to web:3000
       ports: ["80:80", "443:443"]
       volumes: [caddy-data:/data]
       depends_on: [web]
   volumes:
     caddy-data:
   EOF
   ```

4. Fill in the `GITHUB_APP_*` lines in `.env`. The private key goes on one line, with `\n` for line breaks.
5. Start it:

   ```sh
   docker compose up -d --build --wait
   ```

6. Install the [host firewall](../README.md#host-firewall-required). Without it a sandbox can reach your server and private network.
7. Open your domain. The setup guide creates the owner: sign in with an allowed login, or make an email account with the setup code from `docker compose logs web`.
8. Add a model key in **Settings**, create a project, then open **Settings > Server > Run checks**.
9. Keep a copy of `APP_ENCRYPTION_KEY` off the server, and set up [off-server backups](../README.md#backups).

A model key in `.env` (`ANTHROPIC_API_KEY` and so on) is shared: everyone who can sign in spends from it.

### GitLab and Gitea (optional)

People can sign in with GitLab or Gitea, or connect an account under **Settings > Connected accounts**, and make projects from its repositories. `ALLOWED_GITLAB_LOGINS` and `ALLOWED_GITEA_LOGINS` name who may sign in without the owner's approval. Sign-in uses the same redirect URI as connecting.

1. Register an OAuth application.
   - GitLab: **Preferences > Applications** (or for the whole instance, **Admin > Applications**). Redirect URI `APP_URL/api/forges/gitlab/callback`, confidential, scopes `api` and `write_repository`.
   - Gitea: **Settings > Applications > Manage OAuth2 Applications**. Redirect URI `APP_URL/api/forges/gitea/callback`.
2. Set `GITLAB_CLIENT_ID` and `GITLAB_CLIENT_SECRET`, plus `GITLAB_URL` if it is not gitlab.com. For Gitea set `GITEA_URL`, `GITEA_CLIENT_ID` and `GITEA_CLIENT_SECRET`. The address must be reachable from the Plenum server.
3. For CI repair and mentions, set `GITLAB_WEBHOOK_SECRET` or `GITEA_WEBHOOK_SECRET` to a long random value. Plenum adds the webhook when a project is created, which needs the Maintainer role on GitLab or admin rights on a Gitea repository. Mention `@plenum` in a comment; the answer is posted as the account that commented.

For a certificate from your own authority, mount its PEM file into the app container and set `NODE_EXTRA_CA_CERTS` to the path. A Gitea or GitLab on a private address must also allow webhooks to reach Plenum.

Differences from GitHub:

- There are no per-repository tokens. Plenum holds a token for the whole account, encrypted, and never gives it to a sandbox.
- Gitea needs 1.26 or later to re-run CI.
- GitLab's API cannot request changes, so that review is posted as a comment.

### Published images

Instead of building, releases from 1.0.0 can run the images in GitHub's registry. Set `PLENUM_VERSION=1.0.0`
and `COMPOSE_FILE=docker-compose.yml:docker-compose.images.yml:compose.override.yml` in `.env`, and in
step 5 run `docker compose up -d --no-build --wait`. They do not include Claude Code.

### Sign-in

- The GitHub App is only needed for GitHub. Without it, leave the `GITHUB_APP_*` lines empty.
- Invite people by email under **Settings > Server**. The same form makes a password reset link.
- Locked out? On the server, run `docker compose exec web node reset-password.mjs` (add an email for someone other than the owner). It prints a one-time link that works for an hour. On Coolify, run `node reset-password.mjs` in the `web` container's terminal.
- With `SMTP_URL` and `SMTP_FROM` set, **Forgot password?** on the sign-in page emails the link. Many VPS hosts block ports 25, 465 and 587. Most mail services (Brevo, Mailgun, Postmark, SMTP2GO) also listen on 2525, for example `smtp://user:password@smtp-relay.brevo.com:2525`.
- **Settings > Sign-in and security** adds passkeys and two-factor codes. Passkeys are tied to the domain in `APP_URL`.
- The owner of an email account has no reset link, so add a passkey or a connected account as a second way in.

## Docker in a project, and developing Plenum in Plenum

A project that runs on your own computer (**Settings > Your computers**) can have a Docker daemon of its own, for `docker`,
`docker build` and `docker compose`. It is never offered on the Plenum server.

1. Start the runner with `-e PLENUM_ALLOW_DOCKER=1`. `PLENUM_DOCKER_MEMORY_MB` (default 4096) limits each daemon.
2. In the project's settings, set **Runs on** to that computer, then tick **Docker** under **Image and services**.

**Risk:** the daemon is a privileged container. Anything the project runs, including an agent following instructions
planted in an issue or a web page, can take control of that computer, and so can the Plenum server. With Docker Desktop
that is first its virtual machine, which can read the folders you share with it. Use a computer or virtual machine you
can afford to lose, and only code you trust. Members of a shared project cannot run tasks while Docker is on.

Ports that containers publish are on the host `docker`, not `localhost`, so the Preview tab does not show them.
`docker run -v /workspace/...` works. A project with an image of its own has `docker` but not `compose` or `buildx`.

For a `gaspware/plenum` project:

- Lint, type check and tests (`npm ci && npm run lint && npm run typecheck && npm test`) need no Docker.
- For a live preview, add the PostgreSQL service and set `APP_ENCRYPTION_KEY` under **Variables**, then `npm run dev`.
- With Docker on, `docker build -t plenum-sandbox sandbox` lets that development copy start its own sandboxes, and
  `SANDBOX_IT=1` points the Docker tests at the same daemon (not tried yet; the isolation test also needs
  `sandbox/firewall.sh` applied there).

## Full backup and restore

The `plenum` command puts the database, project files, service data and settings in one file, locked with
your passphrase. The one-command install adds it. Elsewhere, such as on a Coolify server, add it as root:

```sh
curl -fsSL -o /usr/local/sbin/plenum https://raw.githubusercontent.com/gaspware/plenum/main/plenum.sh
chmod 755 /usr/local/sbin/plenum
```

Then:

```sh
sudo plenum passphrase   # once; keep a copy off the server
sudo plenum backup       # writes /var/backups/plenum/plenum-full-<time>.plenum and keeps three
sudo plenum updater      # optional: a Full backup button on the Server page
```

Copy the file off the server; it is not uploaded anywhere. Project services pause while it is written.
`node_modules`, `.next`, `.venv` and `__pycache__` are left out, and so are files on runners.

To restore on a new server, copy the file and `plenum.sh` there and run
`sudo sh plenum.sh restore plenum-full-<time>.plenum`. It installs the same release, then restores.
Set `PLENUM_DOMAIN` if the domain changes. On Coolify, deploy Plenum first with the old
`APP_ENCRYPTION_KEY`, then run the restore with `--force`.

On a one-command install, the Server page also upgrades (with a full backup first) and rolls back, as do
`sudo plenum upgrade` and `sudo plenum rollback`. On Coolify, set `PLENUM_REDEPLOY_WEBHOOK` (the deploy
webhook) and `PLENUM_REDEPLOY_TOKEN` (an API token) for a Redeploy button. Roll back there by hand.

## Upgrade

1. In **Settings > Database backups**, make a backup and download it. Note the version or commit you run (`git rev-parse HEAD`).
2. Get the new version and start it. The database migrates itself.

   ```sh
   git fetch --tags && git checkout v1.0.0
   docker compose up -d --build --wait
   ```

   On Coolify, redeploy. With published images, change `PLENUM_VERSION`, then `docker compose pull` and `up -d --no-build --wait`.
3. Copy `sandbox/firewall.sh` to the host again if it changed.

### Version branches

On Coolify, `main` follows the latest release, so a redeploy upgrades. To stay on one version line, pick a branch such
as `release/1.1`, which only gets fixes, and change it when you want the next one. Only the newest line and the one
before it get fixes, and `release/1.0` gets none: do not stay on it.

Changing to an older branch does not roll back, because the database has already been upgraded. Restore a backup, as below.

## Roll back

After the one-command install, run as root with the old version and the dump made before the upgrade:

```sh
cd /opt/plenum && OLD=1.1.0
sed -i "s/^PLENUM_VERSION=.*/PLENUM_VERSION=$OLD/" .env
for f in docker-compose.yml docker-compose.images.yml; do
  curl -fsSLO https://raw.githubusercontent.com/gaspware/plenum/v$OLD/$f
done
docker compose stop web
docker compose exec -T postgres dropdb -U plenum --force plenum
docker compose exec -T postgres createdb -U plenum plenum
docker compose exec -T postgres pg_restore -U plenum -d plenum --no-owner --exit-on-error < backups/before-<version>-<time>.dump
docker compose up -d --no-build --wait
```

To roll back a hand install:

Migrations only run forwards, so going back means the old code and the old database together.
Whatever was done since the upgrade is lost.

1. Check out the old version (on Coolify, deploy the old commit), but do not use it yet.
2. [Restore the backup](../README.md#restore-a-backup-over-the-live-database) you made before upgrading.
3. Start it with `docker compose up -d --build --wait`.
