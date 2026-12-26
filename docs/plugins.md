# Plugins

A plugin is one file, `plenum-plugin.json`. Install it under **Project settings → Plugins**, from a public
repository (the file at its root), the file's address, or an upload. Plugins are installed per project, by its owner.

```json
{
  "name": "line-count",
  "version": "1.0.0",
  "description": "Counts lines.",
  "tools": [
    {
      "name": "count",
      "description": "Count the lines of a file.",
      "input": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] },
      "command": "node -e 'const i = JSON.parse(process.env.PLUGIN_INPUT); console.log(require(\"fs\").readFileSync(i.path, \"utf8\").split(\"\\n\").length)'"
    }
  ],
  "buttons": [
    { "label": "Count TODOs", "command": "git grep -c TODO || true" },
    { "label": "Write tests", "prompt": "Add tests for the files changed in this task." }
  ],
  "skills": [{ "name": "naming", "description": "How files are named here.", "body": "Use kebab-case." }],
  "agents": [{ "name": "docs", "description": "Updates the docs.", "instructions": "Keep them short.", "tools": ["read", "edit"] }]
}
```

- Commands run with `sh` in the repository folder of the sandbox. A tool's input is JSON in `$PLUGIN_INPUT`.
- They get no model keys, project variables or code host token.
- Tools are offered to the builder and reviewer, not under `/plan` and the other commands.
- A run started from a stranger's text uses no plugins.
- Your own skills and agents, and the repository's skills, win over a plugin's of the same name.
