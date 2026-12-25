#!/bin/sh
# Type-checks Office Scripts against the ExcelScript types. They cannot be run outside Excel.
# usage: office-check script.ts [more.ts script.osts]
lib=/usr/local/lib/plenum
[ $# -gt 0 ] || { echo "usage: office-check <script.ts|script.osts>..." >&2; exit 2; }
tmp=$(mktemp -d) || exit 2
trap 'rm -rf "$tmp"' EXIT
status=0
for file in "$@"; do
  source=$file
  case $file in
    *.osts) # A script saved by Excel: JSON with the code under "body".
      source=$tmp/script.ts
      node -e 'const fs=require("fs");fs.writeFileSync(process.argv[2],JSON.parse(fs.readFileSync(process.argv[1],"utf8").replace(/^\uFEFF/,"")).body)' "$file" "$source" || { status=1; continue; }
      ;;
  esac
  # One at a time: every script declares its own main.
  "$lib/ts/node_modules/.bin/tsc" --ignoreConfig --noEmit --strict --target es2017 --lib es2017 --types '' \
    "$lib/office-scripts.d.ts" "$lib/office-globals.d.ts" "$source" || { echo "in $file" >&2; status=1; }
done
exit $status
