ALTER TYPE "public"."audit_type" ADD VALUE 'release';--> statement-breakpoint
CREATE TABLE "sftp_targets" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"username" text NOT NULL,
	"auth" text NOT NULL,
	"secret" text NOT NULL,
	"host_key" text,
	"folder" text NOT NULL,
	"remote_dir" text NOT NULL,
	"exclude" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sftp_targets" ADD CONSTRAINT "sftp_targets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;