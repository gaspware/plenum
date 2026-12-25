/** Formats a file's text with the project's own formatter, without writing anything. */
import type { Sandboxes } from "@/sandbox";
import { workspacePath } from "@/sandbox/paths";
import { msg } from "@/lib/i18n";

const MAX_OUTPUT = 4 * 1024 * 1024;
const NONE = 9;

/**
 * Takes the text on stdin, its length in $1 and its path in $2. The sandbox's stdin is never
 * closed, so `head` ends it. A formatter installed nearest to the file wins.
 */
export const FORMAT = `
size=$1 file=$2
run() { head -c "$size" | "$@"; exit; }
case $file in
  *.go) command -v gofmt >/dev/null && run gofmt ;;
  *.py|*.pyi)
    for tool in .venv/bin/ruff ruff; do command -v "$tool" >/dev/null && run "$tool" format --stdin-filename "$file" -; done
    for tool in .venv/bin/black black; do command -v "$tool" >/dev/null && run "$tool" -q --stdin-filename "$file" -; done ;;
  *)
    dir=$(dirname "./$file")
    while :; do
      [ -x "$dir/node_modules/.bin/prettier" ] && run "$dir/node_modules/.bin/prettier" --stdin-filepath "$file"
      [ -x "$dir/node_modules/.bin/biome" ] && run "$dir/node_modules/.bin/biome" format --stdin-file-path="$file"
      [ "$dir" = . ] && break
      dir=$(dirname "$dir")
    done ;;
esac
exit ${NONE}
`;

export async function formatFile(sandbox: Pick<Sandboxes, "exec">, checkout: string, path: string, content: string) {
  // Formatters differ on byte order marks, so it is kept aside.
  const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
  const input = Buffer.from(content.slice(bom.length));
  const result = await sandbox.exec(checkout, ["sh", "-c", FORMAT, "sh", String(input.length), workspacePath(path)], {
    stdin: input, timeoutSeconds: 30, maxOutputBytes: MAX_OUTPUT,
  });
  if (result.exitCode === NONE) {
    throw new Error(msg("No formatter found for this file. Install the project's formatter, such as Prettier, first."));
  }
  if (result.timedOut) throw new Error(msg("The formatter took too long."));
  if (result.truncated) throw new Error(msg("The formatted file is too large."));
  if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim().slice(0, 500) || msg("The formatter failed."));
  // Some print nothing for a file they are set to skip.
  const output = result.stdout.toString();
  return output || !input.length ? bom + output : content;
}
