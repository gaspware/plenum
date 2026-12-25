#!/bin/sh
# php-each 8.2,8.4 'command': runs the command once per PHP version, one at a time.
[ $# -eq 2 ] || { echo "usage: php-each 8.2,8.4 'command'" >&2; exit 2; }
failed=
for version in $(echo "$1" | tr ',' ' '); do
  echo "== PHP $version =="
  if [ ! -x "/opt/php/$version/bin/php" ]; then
    echo "This sandbox image has no PHP $version."
    failed="$failed $version"
  elif ! PATH="/opt/php/$version/bin:$PATH" sh -c "$2"; then
    failed="$failed $version"
  fi
done
if [ -n "$failed" ]; then
  echo "Failed on PHP$failed"
  exit 1
fi
echo "Passed on PHP $1"
