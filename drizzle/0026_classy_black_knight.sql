ALTER TABLE "agent_settings" ADD COLUMN "effort" text;--> statement-breakpoint
ALTER TABLE "agent_settings" ADD COLUMN "fast" boolean DEFAULT false NOT NULL;