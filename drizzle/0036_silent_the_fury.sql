CREATE TABLE "run_scores" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"status" "run_status" NOT NULL,
	"changed" boolean NOT NULL,
	"dropped" boolean DEFAULT false NOT NULL,
	"won" boolean
);
--> statement-breakpoint
INSERT INTO "run_scores" ("run_id", "status", "changed", "dropped")
SELECT "id", "status", "checkpoint" IS NOT NULL, coalesce("checkpoint"->>'undone', 'false') = 'true'
FROM "runs" WHERE "status" <> 'running';
