CREATE TABLE "account_limits" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"monthly_usd" double precision,
	"monthly_tokens" bigint
);
--> statement-breakpoint
ALTER TABLE "model_usage" DROP CONSTRAINT "model_usage_project_id_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "model_usage" DROP CONSTRAINT "model_usage_run_id_runs_id_fk";
--> statement-breakpoint
ALTER TABLE "model_usage" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "model_usage" ADD COLUMN "repository" text;--> statement-breakpoint
UPDATE "model_usage" SET "user_id" = "projects"."user_id", "repository" = "projects"."repository" FROM "projects" WHERE "projects"."id" = "model_usage"."project_id";--> statement-breakpoint
ALTER TABLE "model_usage" ALTER COLUMN "user_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "model_usage" ALTER COLUMN "repository" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "account_limits" ADD CONSTRAINT "account_limits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_usage" ADD CONSTRAINT "model_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_usage_user_id_created_at_index" ON "model_usage" USING btree ("user_id","created_at");