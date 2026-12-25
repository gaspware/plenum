ALTER TYPE "public"."audit_type" ADD VALUE 'test_link';--> statement-breakpoint
CREATE TABLE "app_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"ok" boolean NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_apps" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"last_status" text,
	"last_checked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "test_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace" text NOT NULL,
	"token_hash" text NOT NULL,
	"password_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_links_tokenHash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "app_checks" ADD CONSTRAINT "app_checks_project_id_live_apps_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."live_apps"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_apps" ADD CONSTRAINT "live_apps_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_links" ADD CONSTRAINT "test_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_checks_project_id_at_index" ON "app_checks" USING btree ("project_id","at");--> statement-breakpoint
CREATE INDEX "test_links_project_id_index" ON "test_links" USING btree ("project_id");