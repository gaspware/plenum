CREATE TABLE "android_keys" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"alias" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "android_keys" ADD CONSTRAINT "android_keys_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;