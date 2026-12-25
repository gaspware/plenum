import { T } from "@/lib/i18n/client";

/** Sent with the form as `kind`. */
export function KindPicker() {
  return (
    <fieldset className="space-y-1 text-sm">
      <legend><T k="Project type" /></legend>
      <label className="flex items-start gap-2">
        <input type="radio" name="kind" value="plenum" defaultChecked className="mt-0.5 size-4" />
        <span><T k="Plenum <0>· chat and agents with your model keys</0>" c={[<span key="0" className="text-muted-foreground" />]} /></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="radio" name="kind" value="terminal" className="mt-0.5 size-4" />
        <span><T k="Terminal project <0>· runs a terminal agent such as Claude Code or Codex with your own login, beside the files and editor</0>" c={[<span key="0" className="text-muted-foreground" />]} /></span>
      </label>
    </fieldset>
  );
}
