CREATE TABLE "forge_accounts" (
	"user_id" uuid NOT NULL,
	"forge" text NOT NULL,
	"external_id" bigint NOT NULL,
	"login" text NOT NULL,
	"access_token" text NOT NULL,
	"refresh_token" text NOT NULL,
	"access_expires_at" timestamp with time zone NOT NULL,
	"refresh_expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "forge_accounts_user_id_forge_pk" PRIMARY KEY("user_id","forge"),
	CONSTRAINT "forge_accounts_forge_externalId_unique" UNIQUE("forge","external_id")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "forge" text DEFAULT 'github' NOT NULL;--> statement-breakpoint
ALTER TABLE "forge_accounts" ADD CONSTRAINT "forge_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;