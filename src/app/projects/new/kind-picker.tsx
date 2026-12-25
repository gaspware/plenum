/** Sent with the form as `kind`. */
export function KindPicker() {
  return (
    <fieldset className="space-y-1 text-sm">
      <legend>Project type</legend>
      <label className="flex items-start gap-2">
        <input type="radio" name="kind" value="plenum" defaultChecked className="mt-0.5 size-4" />
        <span>Plenum <span className="text-muted-foreground">· chat and agents with your model keys</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="radio" name="kind" value="terminal" className="mt-0.5 size-4" />
        <span>Terminal project <span className="text-muted-foreground">· runs a terminal agent such as Claude Code or Codex with your own login, beside the files and editor</span></span>
      </label>
    </fieldset>
  );
}
