CREATE TYPE "public"."agent_outcome" AS ENUM('adapted', 'fallback');--> statement-breakpoint
ALTER TYPE "public"."usage_purpose" ADD VALUE 'agent';--> statement-breakpoint
CREATE TABLE "agent_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"classroom_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"student_id" text NOT NULL,
	"outcome" "agent_outcome" NOT NULL,
	"fallback_reason" varchar(32),
	"strategy" varchar(32),
	"rationale" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"explanation" varchar(2000) NOT NULL,
	"planner" varchar(16) NOT NULL,
	"model" varchar(64),
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_decision_message_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "assignment" ADD COLUMN "agent_config" jsonb;--> statement-breakpoint
ALTER TABLE "assignment" ADD COLUMN "agent_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "agent_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_decision" ADD CONSTRAINT "agent_decision_message_id_learning_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."learning_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_decision" ADD CONSTRAINT "agent_decision_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_decision" ADD CONSTRAINT "agent_decision_assignment_id_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_decision" ADD CONSTRAINT "agent_decision_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_decision_assignment_idx" ON "agent_decision" USING btree ("assignment_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_decision_classroom_idx" ON "agent_decision" USING btree ("classroom_id","created_at");--> statement-breakpoint
-- A decision record is written once with its reply and never edited (deleted with the message).
CREATE TRIGGER "agent_decision_immutable" BEFORE UPDATE ON "agent_decision"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
