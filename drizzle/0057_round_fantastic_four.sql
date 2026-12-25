ALTER TYPE "public"."audit_type" ADD VALUE 'token';--> statement-breakpoint
ALTER TYPE "public"."audit_type" ADD VALUE 'key';--> statement-breakpoint
ALTER TYPE "public"."audit_type" ADD VALUE 'sign';--> statement-breakpoint
ALTER TYPE "public"."audit_type" ADD VALUE 'stop';--> statement-breakpoint
ALTER TABLE "audit_events" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_events" ALTER COLUMN "repository" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "stopped_at" timestamp with time zone;