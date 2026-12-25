CREATE TABLE "member_limits" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"monthly_usd" double precision,
	"monthly_tokens" bigint,
	"max_tasks" integer
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member_limits" ADD CONSTRAINT "member_limits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- The owner was set up by whoever runs the server. Everyone else confirms later; nobody is locked out.
UPDATE "users" SET "email_verified_at" = now() WHERE "role" = 'owner' AND "email" IS NOT NULL;
