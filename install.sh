#!/bin/sh
# Installs or upgrades Plenum on a Linux server from the published images:
#
#   curl -fsSL https://raw.githubusercontent.com/gaspware/plenum/main/install.sh | sudo sh
#
# Safe to run again: settings and secrets are kept, and a newer release is installed.
# Optional environment: PLENUM_DOMAIN, PLENUM_GITHUB_LOGIN, PLENUM_VERSION, PLENUM_DIR (/opt/plenum).
set -eu

REPO=gaspware/plenum
DIR=${PLENUM_DIR:-/opt/plenum}

say() { printf '==> %s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# Prints the value of a setting in .env.
setting() { sed -n "s/^$1=//p" "$DIR/.env" | tail -n 1; }

# Replaces or adds a setting in .env, which stays readable by root only.
put() {
  { grep -v "^$1=" "$DIR/.env" || true; printf '%s=%s\n' "$1" "$2"; } > "$DIR/.env.new"
  mv "$DIR/.env.new" "$DIR/.env"
}

# Asks on the terminal, since standard input is the script itself under curl | sh.
ask() {
  if (: < /dev/tty) 2>/dev/null; then
    printf '%s: ' "$1" > /dev/tty
    read -r answer < /dev/tty || answer=
  else
    answer=
  fi
}

check_server() {
  [ "$(uname -s)" = Linux ] || die "Plenum installs on Linux only."
  [ "$(id -u)" = 0 ] || die "Run as root, for example with sudo."
  case $(uname -m) in x86_64|aarch64|arm64) ;; *) die "Only x86-64 and arm64 are published." ;; esac
  command -v systemctl >/dev/null || die "systemd is needed to keep the sandbox firewall in place. See docs/install.md to install by hand."
  for tool in curl openssl; do
    command -v "$tool" >/dev/null || die "Install $tool first."
  done
  if ! command -v docker >/dev/null; then
    say "Installing Docker (get.docker.com)"
    curl -fsSL https://get.docker.com | sh
  fi
  docker compose version >/dev/null 2>&1 || die "Docker Compose is missing. Install the docker-compose-plugin package."
  docker info >/dev/null 2>&1 || systemctl start docker || die "Docker is not running."
  command -v iptables >/dev/null || die "Install iptables first."
}

latest_version() {
  url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest") ||
    die "Could not reach GitHub. Set PLENUM_VERSION to choose a release."
  printf '%s\n' "${url##*/v}"
}

# Fetches the files a release needs beside its images.
download() {
  rm -rf "$DIR/.new"
  mkdir -p "$DIR/.new/sandbox"
  for file in docker-compose.yml docker-compose.images.yml sandbox/firewall.sh; do
    curl -fsSL -o "$DIR/.new/$file" "https://raw.githubusercontent.com/$REPO/v$version/$file" ||
      die "Could not download $file of release v$version."
  done
}

configure() {
  # A new .env over an old database would lock Plenum out of it.
  if docker volume inspect plenum_postgres-data >/dev/null 2>&1; then
    die "A Plenum database already exists (volume plenum_postgres-data) but $DIR/.env does not. Restore .env, or see docs/install.md."
  fi
  domain=${PLENUM_DOMAIN:-}
  if [ -z "$domain" ]; then
    ask "Domain that points to this server (such as plenum.example.com)"
    domain=$answer
  fi
  printf '%s' "$domain" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$' ||
    die "Give the domain alone, without https://. Without a terminal, set PLENUM_DOMAIN."
  login=${PLENUM_GITHUB_LOGIN:-}
  if [ -z "$login" ]; then
    ask "Your GitHub login (Enter to use an email account instead)"
    login=$answer
  fi
  password=$(openssl rand -hex 24)
  key=$(openssl rand -base64 32)
  cat > "$DIR/.env" <<EOF
COMPOSE_PROJECT_NAME=plenum
COMPOSE_FILE=docker-compose.yml:docker-compose.images.yml:compose.override.yml
DOMAIN=$domain
APP_URL=https://$domain
POSTGRES_PASSWORD=$password
DATABASE_URL=postgres://plenum:$password@postgres:5432/plenum
APP_ENCRYPTION_KEY=$key
ALLOWED_GITHUB_LOGINS=$login
GITHUB_APP_ID=
GITHUB_APP_CLIENT_ID=
GITHUB_APP_CLIENT_SECRET=
GITHUB_APP_PRIVATE_KEY=
GITHUB_APP_WEBHOOK_SECRET=
EOF
}

write_proxy() {
  [ -f "$DIR/compose.override.yml" ] && return
  cat > "$DIR/compose.override.yml" <<'EOF'
# HTTPS in front of Plenum. Yours to change: the installer does not overwrite it.
services:
  proxy:
    image: caddy:2
    restart: unless-stopped
    command: caddy reverse-proxy --from ${DOMAIN} --to web:3000
    ports: ["80:80", "443:443"]
    volumes: [caddy-data:/data]
    depends_on: [web]
volumes:
  caddy-data:
EOF
}

install_firewall() {
  say "Installing the sandbox firewall"
  install -m 755 "$DIR/sandbox/firewall.sh" /usr/local/sbin/plenum-firewall
  cat > /etc/systemd/system/plenum-firewall.service <<'EOF'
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
EOF
  systemctl daemon-reload
  systemctl enable --quiet plenum-firewall
  systemctl restart plenum-firewall || die "The firewall did not start: journalctl -u plenum-firewall"
}

# The plenum command: full backups, restore, upgrade and roll back. Releases before 1.3.0 have none.
install_command() {
  curl -fsSL -o "$DIR/.plenum.sh" "https://raw.githubusercontent.com/$REPO/v$version/plenum.sh" 2>/dev/null || return 0
  install -m 755 "$DIR/.plenum.sh" /usr/local/sbin/plenum
  rm "$DIR/.plenum.sh"
  PLENUM_DIR=$DIR /usr/local/sbin/plenum updater || say "The updater was not set up. Run: sudo plenum updater"
}

backup_database() {
  mkdir -p "$DIR/backups"
  dump=$DIR/backups/before-$version-$(date -u +%Y%m%d-%H%M%S).dump
  say "Backing up the database to $dump"
  (cd "$DIR" && docker compose up -d --wait postgres >/dev/null &&
    docker compose exec -T postgres pg_dump -U plenum -Fc plenum > "$dump") ||
    die "The backup failed, so nothing was upgraded."
}

main() {
  check_server
  umask 077
  mkdir -p "$DIR"
  DIR=$(cd "$DIR" && pwd)
  [ ! -d "$DIR/.git" ] || die "$DIR is a Git checkout. Upgrade it as described in docs/install.md."

  old=
  [ ! -f "$DIR/.env" ] || old=$(setting PLENUM_VERSION)
  version=${PLENUM_VERSION:-$(latest_version)}
  version=${version#v}
  printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "Not a release version: $version"
  if [ -n "$old" ] && [ "$(printf '%s\n%s\n' "$old" "$version" | sort -V | head -n 1)" != "$old" ]; then
    die "Plenum $old is installed. Going back to $version needs its database backup: see Roll back in docs/install.md."
  fi

  download
  [ -f "$DIR/.env" ] || configure
  write_proxy

  # Pull with the new files before anything that is running changes.
  say "Downloading Plenum $version"
  (cd "$DIR" && PLENUM_VERSION=$version docker compose --project-directory "$DIR" \
    -f .new/docker-compose.yml -f .new/docker-compose.images.yml -f compose.override.yml pull --quiet) ||
    die "Could not download the images. Nothing was changed."

  if [ -n "$old" ] && [ "$old" != "$version" ]; then backup_database; fi

  mkdir -p "$DIR/sandbox"
  for file in docker-compose.yml docker-compose.images.yml sandbox/firewall.sh; do
    mv "$DIR/.new/$file" "$DIR/$file"
  done
  rm -rf "$DIR/.new"
  put PLENUM_VERSION "$version"

  install_firewall

  say "Starting Plenum $version"
  (cd "$DIR" && docker compose up -d --no-build --wait) ||
    die "Plenum did not start. See: cd $DIR && docker compose logs"

  install_command

  say "Plenum $version is running at $(setting APP_URL)"
  code=$(cd "$DIR" && docker compose logs web 2>/dev/null | grep 'Setup code:' | tail -n 1 | sed 's/.*Setup code: //')
  [ -z "$code" ] || say "Open $(setting APP_URL)/setup and use the setup code $code"
  say "Keep a copy of APP_ENCRYPTION_KEY from $DIR/.env off this server."
}

# Everything runs from main, so that a half-downloaded script does nothing.
main "$@"
