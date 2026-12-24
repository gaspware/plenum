ALTER TYPE "public"."audit_type" ADD VALUE 'deploy';--> statement-breakpoint
ALTER TYPE "public"."audit_type" ADD VALUE 'chat_reply';--> statement-breakpoint
CREATE TABLE "chat_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"config" text NOT NULL,
	"include_message" boolean DEFAULT true NOT NULL,
	CONSTRAINT "chat_channels_userId_kind_unique" UNIQUE("user_id","kind")
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"channel_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_channel_id_message_id_pk" PRIMARY KEY("channel_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "coolify_connections" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"token" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "coolify_app" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "dev_setup" jsonb;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coolify_connections" ADD CONSTRAINT "coolify_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;