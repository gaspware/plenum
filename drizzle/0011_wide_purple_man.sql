ALTER TABLE "model_keys" ADD COLUMN "base_url" text;--> statement-breakpoint
ALTER TABLE "model_keys" ADD COLUMN "models" text[] DEFAULT '{}' NOT NULL;