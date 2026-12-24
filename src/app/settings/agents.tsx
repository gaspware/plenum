import { Card, field } from "@/components/page";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { listCustomAgents } from "@/lib/custom-agents";
import {
  AGENT_TOOLS, MAX_AGENT_DESCRIPTION, MAX_AGENT_INSTRUCTIONS, MAX_AGENTS,
} from "@/lib/custom-agents/rules";

const RESULTS: Record<string, string> = {
  saved: "Agent saved.",
  removed: "Agent removed.",
  error: `An agent needs a new name (letters, digits, dashes), a description, instructions and a tool. ` +
    `A model is written provider/model, and you can keep ${MAX_AGENTS}.`,
};

export async function CustomAgents({ userId, result }: { userId: string; result?: string }) {
  const agents = await listCustomAgents(getDb(), userId);
  return (
    <Card className="space-y-3">
      <h2 id="agents" className="font-semibold">Custom agents</h2>
      <p className="text-muted-foreground text-sm">
        Helpers of your own, which the orchestrator can delegate to in any of your projects.
      </p>
      {result && RESULTS[result] && <p role="status" className="rounded-md border p-2 text-sm">{RESULTS[result]}</p>}
      {agents.map((agent) => (
        <form key={agent.id} method="post" action="/api/settings/agents" className="flex items-center gap-2 text-sm">
          <span className="min-w-0 grow break-words">
            <span className="font-mono">{agent.name}</span>: {agent.description}
            <span className="text-muted-foreground block text-xs">
              {agent.tools.join(", ")}{agent.model && ` · ${agent.model.provider}/${agent.model.model}`}
            </span>
          </span>
          <Button type="submit" variant="outline" size="sm" name="remove" value={agent.id}>Remove</Button>
        </form>
      ))}
      <form method="post" action="/api/settings/agents" className="space-y-2 text-sm">
        <label className="block">
          Name (an existing one replaces that agent)
          <input name="name" required maxLength={40} placeholder="docs-writer" className={field} />
        </label>
        <label className="block">
          What it is for
          <input name="description" required maxLength={MAX_AGENT_DESCRIPTION} className={field} />
        </label>
        <label className="block">
          Instructions
          <textarea name="instructions" required rows={4} maxLength={MAX_AGENT_INSTRUCTIONS} className={field} />
        </label>
        <label className="block">
          Model (optional, provider/model)
          <input name="model" maxLength={220} className={field} />
        </label>
        <fieldset className="flex flex-wrap gap-x-4">
          <legend>Tools</legend>
          {AGENT_TOOLS.map((tool) => (
            <label key={tool} className="flex items-center gap-1">
              <input type="checkbox" name="tools" value={tool} defaultChecked={["list", "read", "search"].includes(tool)} />
              {tool}
            </label>
          ))}
        </fieldset>
        <Button type="submit">Save agent</Button>
      </form>
    </Card>
  );
}
