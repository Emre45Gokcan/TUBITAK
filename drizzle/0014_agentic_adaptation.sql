CREATE TYPE "public"."agent_recommendation_status" AS ENUM('draft', 'acknowledged', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."agent_review_verdict" AS ENUM('approved', 'rejected', 'corrected');--> statement-breakpoint
CREATE TYPE "public"."safeguarding_status" AS ENUM('open', 'reviewed');--> statement-breakpoint
CREATE TABLE "agent_decision_review" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"decision_id" uuid NOT NULL,
	"reviewer_id" text NOT NULL,
	"verdict" "agent_review_verdict" NOT NULL,
	"corrected_strategy" varchar(32),
	"note" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_decision_review_decision_unique" UNIQUE("decision_id")
);
--> statement-breakpoint
CREATE TABLE "agent_plan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"classroom_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"student_id" text NOT NULL,
	"persona_version_id" uuid NOT NULL,
	"assignment_revision" integer NOT NULL,
	"plan" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_plan_session_unique" UNIQUE("session_id")
);
--> statement-breakpoint
CREATE TABLE "agent_recommendation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"classroom_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"kind" varchar(32) NOT NULL,
	"text" varchar(1000) NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "agent_recommendation_status" DEFAULT 'draft' NOT NULL,
	"created_by_id" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "safeguarding_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"classroom_id" uuid NOT NULL,
	"student_id" text NOT NULL,
	"category" varchar(32) NOT NULL,
	"status" "safeguarding_status" DEFAULT 'open' NOT NULL,
	"reviewed_by_id" text,
	"reviewed_at" timestamp with time zone,
	"outcome" varchar(32),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "safeguarding_event_message_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "agent_decision" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "agent_decision" ADD COLUMN "run_tokens" integer;--> statement-breakpoint
ALTER TABLE "agent_decision" ADD COLUMN "run_cost_usd" real;--> statement-breakpoint
ALTER TABLE "learning_message" ADD COLUMN "support_mode" varchar(16);--> statement-breakpoint
ALTER TABLE "agent_decision_review" ADD CONSTRAINT "agent_decision_review_decision_id_agent_decision_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."agent_decision"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_decision_review" ADD CONSTRAINT "agent_decision_review_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_plan" ADD CONSTRAINT "agent_plan_session_id_learning_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."learning_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_plan" ADD CONSTRAINT "agent_plan_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_plan" ADD CONSTRAINT "agent_plan_assignment_id_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_plan" ADD CONSTRAINT "agent_plan_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_plan" ADD CONSTRAINT "agent_plan_persona_version_id_persona_version_id_fk" FOREIGN KEY ("persona_version_id") REFERENCES "public"."persona_version"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_recommendation" ADD CONSTRAINT "agent_recommendation_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_recommendation" ADD CONSTRAINT "agent_recommendation_assignment_id_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_recommendation" ADD CONSTRAINT "agent_recommendation_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safeguarding_event" ADD CONSTRAINT "safeguarding_event_message_id_learning_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."learning_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safeguarding_event" ADD CONSTRAINT "safeguarding_event_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safeguarding_event" ADD CONSTRAINT "safeguarding_event_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safeguarding_event" ADD CONSTRAINT "safeguarding_event_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_recommendation_assignment_idx" ON "agent_recommendation" USING btree ("assignment_id","created_at");--> statement-breakpoint
CREATE INDEX "safeguarding_event_status_idx" ON "safeguarding_event" USING btree ("status","created_at");