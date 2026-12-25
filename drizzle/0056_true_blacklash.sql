ALTER TABLE "alert_settings" ADD COLUMN "summary_time" text;--> statement-breakpoint
ALTER TABLE "alert_settings" ADD COLUMN "summary_time_zone" text;--> statement-breakpoint
ALTER TABLE "alert_settings" ADD COLUMN "summary_next_at" timestamp with time zone;