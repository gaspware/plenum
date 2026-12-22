CREATE TYPE "public"."ci_status" AS ENUM('external', 'pending', 'repairing', 'pushed', 'passed', 'stopped', 'failed', 'off', 'limit', 'skipped');--> statement-breakpoint
CREATE TABLE "agent_commits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"sha" text NOT NULL,
	"branch" text NOT NULL,
	"pull_request" text,
	"attempt" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_commits_projectId_sha_unique" UNIQUE("project_id","sha")
);
--> statement-breakpoint
CREATE TABLE "ci_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"sha" text NOT NULL,
	"check" text NOT NULL,
	"conclusion" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"status" "ci_status" NOT NULL,
	"reason" text,
	"repair_sha" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ci_failures_projectId_sha_unique" UNIQUE("project_id","sha")
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "auto_repair" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_commits" ADD CONSTRAINT "agent_commits_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ci_failures" ADD CONSTRAINT "ci_failures_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;