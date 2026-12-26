import { T } from "@/lib/i18n/client";
import { MessageText } from "@/app/projects/[id]/message";
import { Display } from "@/components/display";
import type { StoredEvent } from "@/lib/runs/events";

/** A conversation, read only. */
export function Transcript({ events }: { events: StoredEvent[] }) {
  return (
    <div className="space-y-3 text-sm">
      {events.map((event) => {
        switch (event.type) {
          case "user":
            return (
              <div key={event.id} className="bg-primary/10 ml-6 rounded-2xl rounded-br-sm p-3">
                <MessageText text={event.text} />
                {event.images?.map((image) => <p key={image.id} className="text-muted-foreground text-xs"><T k="Attached image: {name}" v={{ name: image.name }} /></p>)}
              </div>
            );
          case "text":
            return (
              <div key={event.id}>
                <p className="text-muted-foreground text-xs">{event.agent} ({event.model})</p>
                <MessageText text={event.text} />
              </div>
            );
          case "tool":
            return <p key={event.id} className="text-muted-foreground truncate font-mono text-xs">{event.agent}: {event.tool} {event.input}</p>;
          case "display":
            return <Display key={event.id} path={event.path} blocks={event.blocks} />;
          case "notice":
            return <p key={event.id} className={`${event.failed ? "text-destructive border-destructive" : "text-muted-foreground"} border-l-2 pl-3 whitespace-pre-wrap`}>{event.text}</p>;
          case "status":
            return event.status === "stopped" || event.status === "failed"
              ? <p key={event.id} className="text-muted-foreground"><T k={event.status === "stopped" ? "Run stopped." : "Run failed."} /></p>
              : null;
          default:
            return null;
        }
      })}
    </div>
  );
}
