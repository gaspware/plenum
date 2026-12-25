ALTER TABLE "projects" ADD COLUMN "sandbox_image" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "services" jsonb DEFAULT '[]'::jsonb NOT NULL;