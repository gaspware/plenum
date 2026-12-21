# Plenum

Self-hosted coding agent web app, developed by Gaspware.

## GitHub App (sign-in)

Create a GitHub App (Settings → Developer settings → GitHub Apps) named Plenum, developed by Gaspware.

- Callback URL: `APP_URL` + `/api/auth/callback`
- Webhook URL: `APP_URL` + `/api/github/webhook`, with a secret
- Keep "Expire user authorization tokens" enabled
- Repository permissions: Contents, Pull requests and Issues (read and write); Metadata, Checks, Commit statuses and Actions (read). No Workflows access.
- Events: check suite, check run, workflow run, status, issue comment, pull request review comment

Set `APP_URL`, `APP_ENCRYPTION_KEY` (`openssl rand -base64 32`), `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET` and `ALLOWED_GITHUB_LOGINS` (comma separated). Sign-in stays closed until the allowlist is set. The first allowlisted user to sign in becomes the owner, who can approve other accounts.

## Sandboxes

Each project runs in its own container, on its own network and workspace volume.

**This deployment is for a trusted Coolify host and trusted users.** The app manages containers through `tecnativa/docker-socket-proxy`, which is required: never mount the Docker socket into the app, because that is root on the host. The proxy filters by API path, not by request body, so a compromised app can still create a privileged container.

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
