CREATE TABLE "registry_tokens" (
	"project_id" uuid NOT NULL,
	"registry" text NOT NULL,
	"token" text NOT NULL,
	CONSTRAINT "registry_tokens_project_id_registry_pk" PRIMARY KEY("project_id","registry")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "quality_checks" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "registry_tokens" ADD CONSTRAINT "registry_tokens_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;