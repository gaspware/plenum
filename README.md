# Plenum

Self-hosted coding agent web app, developed by Gaspware.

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
