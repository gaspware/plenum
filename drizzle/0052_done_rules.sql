ALTER TABLE "projects" ADD COLUMN "done_rules" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "tests_only" boolean DEFAULT false NOT NULL;