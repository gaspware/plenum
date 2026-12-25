#!/bin/sh
# Full backup, restore, upgrade and roll back of a Plenum server. Run as root on the server itself.
#
#   plenum passphrase        set the passphrase that locks backups
#   plenum backup            database, project files, service data and settings, in one file
#   plenum restore FILE      put a backup on this server, installing Plenum first when it is not there
#   plenum upgrade           back up, then install the newest release (one-command installs only)
#   plenum rollback          go back to the release and database from before the last upgrade
#   plenum updater           let the Server page in the app ask for backup, upgrade and roll back
#
# Optional environment: PLENUM_DIR (/opt/plenum), PLENUM_BACKUPS (/var/backups/plenum), PLENUM_KEEP (3),
# PLENUM_PASSPHRASE, and for restore PLENUM_DOMAIN and PLENUM_VERSION.
set -eu

REPO=gaspware/plenum
DIR=${PLENUM_DIR:-/opt/plenum}
BACKUPS=${PLENUM_BACKUPS:-/var/backups/plenum}
ETC=${PLENUM_ETC:-/etc/plenum}
KEEP=${PLENUM_KEEP:-3}
UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
# Project files, service data and agent sign-ins. Tools and caches are made again.
VOLUMES="^plenum-(workspace|data-[a-z0-9-]+|[a-z]+-login)-$UUID\$"

say() { printf '==> %s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# The running installation, whether made by install.sh, by hand or by Coolify.
find_plenum() {
  WEB=$(docker ps -aq --filter label=com.docker.compose.service=web --filter label=plenum.image=1 | head -n 1)
  [ -n "$WEB" ] || return 1
  project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$WEB")
  PG=$(docker ps -aq --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=postgres | head -n 1)
  IMAGE=$(docker inspect -f '{{.Image}}' "$WEB")
  DATA=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/backups"}}{{.Name}}{{end}}{{end}}' "$WEB")
  [ -n "$PG" ] && [ -n "$DATA" ] || die "Plenum's database or backups volume was not found."
}

# Runs a command on the app's own volume as the app's user. Root never follows paths the app controls.
as_web() { docker run --rm -i --network none --user 1000:1000 --entrypoint sh -v "$DATA:/b" "$IMAGE" -c "$1"; }

script_install() { [ -f "$DIR/.env" ] && grep -q '^PLENUM_VERSION=' "$DIR/.env"; }
installed_version() { sed -n 's/^PLENUM_VERSION=//p' "$DIR/.env" | tail -n 1; }

passphrase_file() {
  if [ -n "${PLENUM_PASSPHRASE:-}" ]; then
    printf '%s\n' "$PLENUM_PASSPHRASE" > "$WORK/passphrase"
    PASS=$WORK/passphrase
  elif [ -s "$ETC/passphrase" ]; then
    PASS=$ETC/passphrase
  else
    die "No passphrase. Set one with: plenum passphrase"
  fi
}

read_secret() {
  printf '%s: ' "$1" > /dev/tty
  stty -echo < /dev/tty
  read -r secret < /dev/tty || secret=
  stty echo < /dev/tty
  printf '\n' > /dev/tty
}

set_passphrase() {
  read_secret "Passphrase for backups (at least 12 characters)"
  first=$secret
  read_secret "Again"
  [ "$first" = "$secret" ] || die "The two did not match."
  [ "${#secret}" -ge 12 ] || die "Use at least 12 characters."
  mkdir -p "$ETC"
  printf '%s\n' "$secret" > "$ETC/passphrase"
  say "Saved in $ETC/passphrase. Keep a copy off this server: without it no backup can be restored."
}

# Settings as .env lines, for installations that have no .env of their own, such as Coolify's.
settings() {
  docker exec "$WEB" node -e '
    const skip = /^(PATH|HOME|HOSTNAME|PORT|NODE_ENV|NODE_VERSION|YARN_VERSION|NEXT_.*|BACKUP_DIR|DATABASE_URL|DOCKER_HOST|SANDBOX_IMAGE|SERVICE_.*|COOLIFY_.*|PLENUM_REDEPLOY_.*)$/;
    for (const [name, value] of Object.entries(process.env)) {
      if (!value || skip.test(name) || !/^[A-Z][A-Z0-9_]*$/.test(name)) continue;
      const plain = /^[A-Za-z0-9_.\/:@,+=-]*$/.test(value);
      console.log(name + "=" + (plain ? value : JSON.stringify(value).replace(/\$/g, "$$$$")));
    }'
}

resume() {
  [ -z "${PAUSED:-}" ] || docker start $PAUSED >/dev/null || true
  PAUSED=
}

backup() {
  find_plenum || die "No Plenum installation found."
  passphrase_file
  stage=$WORK/backup
  mkdir -p "$stage/volumes" "$BACKUPS"
  chmod 700 "$BACKUPS"

  say "Saving the database"
  docker exec "$PG" pg_dump -U plenum --format=custom --no-owner --exclude-table-data=sessions plenum > "$stage/db.dump" ||
    die "Could not dump the database."
  say "Saving the settings"
  if script_install; then
    cp "$DIR/.env" "$stage/env"
    [ ! -f "$DIR/compose.override.yml" ] || cp "$DIR/compose.override.yml" "$stage/override"
  else
    settings > "$stage/settings" || die "Could not read the settings. Is Plenum running?"
  fi
  docker exec "$WEB" node -e 'console.log(require("./package.json").version)' > "$stage/version" 2>/dev/null ||
    { script_install && installed_version > "$stage/version"; } || die "Could not read the version."
  as_web 'cd /b && tar -cf - $(ls -d settings.json s3.json maintenance.json 2>/dev/null) -T /dev/null' > "$stage/app.tar"

  # Databases of projects are stopped while their files are copied.
  PAUSED=$(docker ps -q --filter name=^plenum-svc-)
  [ -z "$PAUSED" ] || { say "Pausing project services"; docker stop $PAUSED >/dev/null; }
  for volume in $(docker volume ls -q | grep -E "$VOLUMES" || true); do
    say "Saving $volume"
    docker volume inspect -f '{{range $k, $v := .Labels}}{{$k}}={{$v}}{{println}}{{end}}' "$volume" > "$stage/volumes/$volume.labels"
    status=0
    tar -C "$(docker volume inspect -f '{{.Mountpoint}}' "$volume")" --numeric-owner --exclude=node_modules \
      --exclude=.next --exclude=.venv --exclude=__pycache__ -czf "$stage/volumes/$volume.tar.gz" . || status=$?
    # 1 means a file changed while it was read, which a running task may do.
    [ "$status" -le 1 ] || die "Could not copy $volume."
  done
  resume

  file=$BACKUPS/plenum-full-$(date -u +%Y%m%d-%H%M%S).plenum
  say "Encrypting"
  tar -C "$stage" -cf "$WORK/backup.tar" .
  rm -rf "$stage"
  openssl enc -aes-256-cbc -md sha256 -pbkdf2 -iter 600000 -salt -pass "file:$PASS" -in "$WORK/backup.tar" -out "$file.partial"
  rm "$WORK/backup.tar"
  mv "$file.partial" "$file"
  ls -1 "$BACKUPS"/plenum-full-*.plenum | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f "$old"; done
  say "Backup written to $file ($(du -h "$file" | cut -f1)). Copy it off this server."
}

# Replaces or adds a setting in .env.
put() {
  { grep -v "^$1=" "$DIR/.env" || true; printf '%s=%s\n' "$1" "$2"; } > "$DIR/.env.new"
  mv "$DIR/.env.new" "$DIR/.env"
}
value() { sed -n "s/^$1=//p" "$2" | tail -n 1; }

fetch() { curl -fsSL -o "$2" "https://raw.githubusercontent.com/$REPO/v$1/$3" || die "Could not download $3 of release v$1."; }

# Installs Plenum for a restore, with the settings from the backup already in place.
install_for_restore() {
  version=${PLENUM_VERSION:-$(cat "$stage/version")}
  mkdir -p "$DIR"
  [ ! -f "$DIR/.env" ] || die "$DIR/.env exists but Plenum is not running. Start it, then restore again."
  if [ -f "$stage/env" ]; then
    grep -v '^PLENUM_VERSION=' "$stage/env" > "$DIR/.env"
    [ ! -f "$stage/override" ] || cp "$stage/override" "$DIR/compose.override.yml"
  else
    password=$(openssl rand -hex 24)
    cat > "$DIR/.env" <<EOF
COMPOSE_PROJECT_NAME=plenum
COMPOSE_FILE=docker-compose.yml:docker-compose.images.yml:compose.override.yml
POSTGRES_PASSWORD=$password
DATABASE_URL=postgres://plenum:$password@postgres:5432/plenum
EOF
    cat "$stage/settings" >> "$DIR/.env"
    put DOMAIN "$(value APP_URL "$DIR/.env" | sed 's#^"##; s#"$##; s#^https\{0,1\}://##; s#/.*##')"
  fi
  if [ -n "${PLENUM_DOMAIN:-}" ]; then
    put DOMAIN "$PLENUM_DOMAIN"
    put APP_URL "https://$PLENUM_DOMAIN"
  fi
  say "Installing Plenum $version"
  fetch "$version" "$WORK/install.sh" install.sh
  PLENUM_DIR=$DIR PLENUM_VERSION=$version sh "$WORK/install.sh"
}

restore() {
  [ -f "${1:-}" ] || die "Give the backup file: plenum restore FILE"
  command -v docker >/dev/null || { say "Installing Docker (get.docker.com)"; curl -fsSL https://get.docker.com | sh; }
  if [ -z "${PLENUM_PASSPHRASE:-}" ] && [ ! -s "$ETC/passphrase" ]; then
    read_secret "Passphrase of the backup"
    PLENUM_PASSPHRASE=$secret
  fi
  passphrase_file
  stage=$WORK/restore
  mkdir -p "$stage"
  openssl enc -d -aes-256-cbc -md sha256 -pbkdf2 -iter 600000 -pass "file:$PASS" -in "$1" -out "$WORK/restore.tar" 2>/dev/null &&
    tar -C "$stage" -xf "$WORK/restore.tar" 2>/dev/null && [ -f "$stage/db.dump" ] ||
    die "Wrong passphrase, or the file is damaged. Nothing was changed."
  rm "$WORK/restore.tar"
  for file in env settings; do
    [ ! -f "$stage/$file" ] || key=$(value APP_ENCRYPTION_KEY "$stage/$file")
  done

  if find_plenum; then
    [ "${2:-}" = --force ] || die "Plenum is already here. To replace its database and files: plenum restore FILE --force"
  else
    install_for_restore
    find_plenum || die "Plenum did not install."
  fi
  here=$(docker exec "$WEB" node -e 'console.log(process.env.APP_ENCRYPTION_KEY||"")')
  if [ -n "${key:-}" ] && [ "$(printf '%s' "$key" | tr -d "\"'")" != "$here" ]; then
    mkdir -p "$BACKUPS"
    cp "$stage/$([ -f "$stage/env" ] && echo env || echo settings)" "$BACKUPS/restored-settings.env"
    die "This server has another APP_ENCRYPTION_KEY, so saved secrets would not open. Set the values in $BACKUPS/restored-settings.env (Coolify: Environment Variables), redeploy, restore again, then delete that file."
  fi

  say "Stopping Plenum"
  docker stop "$WEB" >/dev/null
  say "Restoring the database"
  docker start "$PG" >/dev/null
  until docker exec "$PG" pg_isready -q -U plenum -d postgres; do sleep 1; done
  docker exec "$PG" dropdb -U plenum --force --if-exists plenum
  docker exec "$PG" createdb -U plenum plenum
  docker exec -i "$PG" pg_restore -U plenum -d plenum --no-owner --exit-on-error < "$stage/db.dump"
  as_web 'tar -C /b -xf -' < "$stage/app.tar"

  # Sandboxes are stopped and removed, so none holds a volume. Plenum makes them again when used.
  containers=$(docker ps -aq --filter name=^plenum-sandbox- --filter name=^plenum-svc-)
  [ -z "$containers" ] || docker rm -f $containers >/dev/null
  for archive in "$stage"/volumes/*.tar.gz; do
    [ -f "$archive" ] || continue
    volume=$(basename "$archive" .tar.gz)
    printf '%s' "$volume" | grep -Eq "$VOLUMES" || die "Unexpected volume in the backup: $volume"
    say "Restoring $volume"
    set --
    while IFS= read -r label; do
      [ -z "$label" ] || set -- "$@" --label "$label"
    done < "$stage/volumes/$volume.labels"
    docker volume create "$@" "$volume" >/dev/null
    mount=$(docker volume inspect -f '{{.Mountpoint}}' "$volume")
    find "$mount" -mindepth 1 -delete
    tar -C "$mount" --numeric-owner -xzf "$archive"
  done
  docker start "$WEB" >/dev/null
  say "Restored. Sign in again, and check the self-check on the Server page."
}

compose() { (cd "$DIR" && docker compose "$@"); }

# The release and database from before the last upgrade.
rollback() {
  script_install || die "Roll back is for one-command installs. See Roll back in docs/install.md."
  [ -f "$DIR/previous/version" ] || die "There is no upgrade to roll back."
  old=$(cat "$DIR/previous/version")
  dump=$(cat "$DIR/previous/dump")
  [ -f "$dump" ] || die "The database backup from before the upgrade is gone: $dump"
  say "Going back to Plenum $old. What was done since the upgrade is lost from the database."
  compose stop web
  cp "$DIR/previous/docker-compose.yml" "$DIR/previous/docker-compose.images.yml" "$DIR/"
  cp "$DIR/previous/firewall.sh" "$DIR/sandbox/firewall.sh"
  put PLENUM_VERSION "$old"
  compose up -d --wait postgres
  compose exec -T postgres dropdb -U plenum --force --if-exists plenum
  compose exec -T postgres createdb -U plenum plenum
  compose exec -T postgres pg_restore -U plenum -d plenum --no-owner --exit-on-error < "$dump"
  install -m 755 "$DIR/sandbox/firewall.sh" /usr/local/sbin/plenum-firewall
  systemctl restart plenum-firewall || true
  compose up -d --no-build --wait
  rm -rf "$DIR/previous"
  say "Plenum $old is running."
}

upgrade() {
  script_install || die "Upgrades from here are for one-command installs. On Coolify, redeploy."
  old=$(installed_version)
  url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest") || die "Could not reach GitHub."
  version=${url##*/v}
  printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "Not a release version: $version"
  [ "$version" != "$old" ] || { say "Plenum $old is the newest release."; return 0; }
  fetch "$version" "$WORK/install.sh" install.sh
  backup
  rm -rf "$DIR/previous"
  mkdir -p "$DIR/previous"
  cp "$DIR/docker-compose.yml" "$DIR/docker-compose.images.yml" "$DIR/sandbox/firewall.sh" "$DIR/previous/"
  status=0
  touch "$WORK/started"
  PLENUM_DIR=$DIR PLENUM_VERSION=$version sh "$WORK/install.sh" || status=$?
  # install.sh dumps the database just before it changes anything.
  dump=$(find "$DIR/backups" -name "before-$version-*.dump" -newer "$WORK/started" 2>/dev/null | sort | tail -n 1)
  if [ -n "$dump" ]; then
    printf '%s\n' "$old" > "$DIR/previous/version"
    printf '%s\n' "$dump" > "$DIR/previous/dump"
  fi
  [ "$status" = 0 ] && return 0
  if [ "$(installed_version)" != "$old" ] && [ -n "$dump" ]; then
    say "The upgrade failed, rolling back"
    rollback
  fi
  die "Plenum $version did not start, so $old is kept."
}

updater() {
  find_plenum || die "No Plenum installation found."
  command -v systemctl >/dev/null || die "systemd is needed."
  [ "$(readlink -f "$0")" = /usr/local/sbin/plenum ] || install -m 755 "$0" /usr/local/sbin/plenum
  mount=$(docker volume inspect -f '{{.Mountpoint}}' "$DATA")
  cat > /etc/systemd/system/plenum-updater.service <<EOF
[Unit]
Description=Plenum updater
After=docker.service

[Service]
Type=oneshot
Environment=PLENUM_DIR=$DIR PLENUM_BACKUPS=$BACKUPS
ExecStart=/usr/local/sbin/plenum request
EOF
  cat > /etc/systemd/system/plenum-updater.path <<EOF
[Unit]
Description=Plenum updater requests

[Path]
PathExists=$mount/updater.request

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --quiet --now plenum-updater.path
  if script_install; then upgrades=true; else upgrades=false; fi
  as_web "printf '%s' '{\"upgrade\":$upgrades}' > /b/updater.ready"
  say "The Server page can now ask for a backup$([ $upgrades = false ] || echo ', an upgrade or a roll back')."
}

report() {
  old=
  [ ! -f "$DIR/previous/version" ] || old=$(cat "$DIR/previous/version")
  message=$(printf '%s' "$3" | tr -d '"\\' | tr '\n\r\t' '   ' | cut -c1-300)
  printf '{"action":"%s","state":"%s","message":"%s","at":"%s","rollback":"%s"}' \
    "$1" "$2" "$message" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$old" |
    { find_plenum && as_web 'cat > /b/updater.status.new && mv /b/updater.status.new /b/updater.status'; }
}

# Started by systemd when the app leaves a request. Only these three words do anything.
request() {
  find_plenum || die "No Plenum installation found."
  action=$(as_web 'if [ -f /b/updater.request ]; then head -c 16 /b/updater.request; fi; rm -rf /b/updater.request')
  case $action in backup|upgrade|rollback) ;; *) return 0 ;; esac
  report "$action" running ""
  log=$WORK/log
  # A new shell, so that "set -e" still stops the work at its first failure.
  if sh "$0" "$action" > "$log" 2>&1; then
    cat "$log"
    report "$action" done "$(tail -n 1 "$log")"
  else
    cat "$log"
    report "$action" failed "$(grep '^Error' "$log" | tail -n 1)"
    return 1
  fi
}

main() {
  [ "$(id -u)" = 0 ] || die "Run as root, for example with sudo."
  umask 077
  command=${1:-}
  [ $# = 0 ] || shift
  case $command in
    passphrase) set_passphrase; return ;;
    backup|restore|upgrade|rollback|updater|request) ;;
    *) die "Use: plenum passphrase | backup | restore FILE | upgrade | rollback | updater" ;;
  esac
  mkdir -p "$BACKUPS"
  WORK=$(mktemp -d "$BACKUPS/.work.XXXXXX")
  PAUSED=
  trap 'resume; rm -rf "$WORK"' EXIT
  trap 'exit 1' INT TERM
  # One change at a time. "request" holds no lock, as the command it starts takes it, and
  # "updater" is also run by the installer during an upgrade.
  if [ "$command" != request ] && [ "$command" != updater ] && command -v flock >/dev/null; then
    exec 9> "$BACKUPS/.lock"
    flock -n 9 || die "Another backup, restore or upgrade is running."
  fi
  "$command" "$@"
}

# Everything runs from main, so that a half-downloaded script does nothing.
main "$@"
