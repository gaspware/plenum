CREATE TYPE "public"."run_status" AS ENUM('running', 'done', 'stopped', 'failed');--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "status" "run_status" DEFAULT 'done' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "runs_project_id_index" ON "runs" USING btree ("project_id") WHERE "runs"."status" = 'running';