CREATE TYPE "public"."quiz_attempt_status" AS ENUM('awaiting_review', 'scored');--> statement-breakpoint
CREATE TYPE "public"."quiz_item_type" AS ENUM('multiple_choice', 'short_answer', 'teach_back');--> statement-breakpoint
ALTER TYPE "public"."usage_purpose" ADD VALUE 'assessment';--> statement-breakpoint
CREATE TABLE "quiz" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"classroom_id" uuid NOT NULL,
	"created_by_id" text NOT NULL,
	"assignment_id" uuid,
	"draft" jsonb NOT NULL,
	"draft_revision" integer DEFAULT 1 NOT NULL,
	"published_revision" integer,
	"current_version_id" uuid,
	"results_released_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiz_id_classroom_unique" UNIQUE("id","classroom_id")
);
--> statement-breakpoint
CREATE TABLE "quiz_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"classroom_id" uuid NOT NULL,
	"student_id" text NOT NULL,
	"attempt_number" smallint NOT NULL,
	"status" "quiz_attempt_status" NOT NULL,
	"auto_score" numeric(6, 2) NOT NULL,
	"max_score" numeric(6, 2) NOT NULL,
	"final_score" numeric(6, 2),
	"feedback" varchar(1000),
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_id" text,
	CONSTRAINT "quiz_attempt_number_unique" UNIQUE("quiz_id","student_id","attempt_number")
);
--> statement-breakpoint
CREATE TABLE "quiz_response" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"item_id" varchar(40) NOT NULL,
	"item_type" "quiz_item_type" NOT NULL,
	"answer" jsonb NOT NULL,
	"max_score" numeric(6, 2) NOT NULL,
	"auto_score" numeric(6, 2),
	"ai_score" numeric(6, 2),
	"ai_feedback" varchar(1000),
	"ai_suggested_at" timestamp with time zone,
	"teacher_score" numeric(6, 2),
	"teacher_feedback" varchar(1000),
	"confirmed_at" timestamp with time zone,
	"confirmed_by_id" text,
	CONSTRAINT "quiz_response_attempt_item_unique" UNIQUE("attempt_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "quiz_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiz_version_quiz_version_unique" UNIQUE("quiz_id","version")
);
--> statement-breakpoint
ALTER TABLE "deletion_request" ADD COLUMN "deleted_quiz_attempts" integer;--> statement-breakpoint
ALTER TABLE "quiz" ADD CONSTRAINT "quiz_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz" ADD CONSTRAINT "quiz_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz" ADD CONSTRAINT "quiz_current_version_id_quiz_version_id_fk" FOREIGN KEY ("current_version_id") REFERENCES "public"."quiz_version"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz" ADD CONSTRAINT "quiz_assignment_fk" FOREIGN KEY ("assignment_id","classroom_id") REFERENCES "public"."assignment"("id","classroom_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempt" ADD CONSTRAINT "quiz_attempt_version_id_quiz_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."quiz_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempt" ADD CONSTRAINT "quiz_attempt_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempt" ADD CONSTRAINT "quiz_attempt_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempt" ADD CONSTRAINT "quiz_attempt_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempt" ADD CONSTRAINT "quiz_attempt_quiz_fk" FOREIGN KEY ("quiz_id","classroom_id") REFERENCES "public"."quiz"("id","classroom_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_response" ADD CONSTRAINT "quiz_response_attempt_id_quiz_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."quiz_attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_response" ADD CONSTRAINT "quiz_response_confirmed_by_id_user_id_fk" FOREIGN KEY ("confirmed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_version" ADD CONSTRAINT "quiz_version_quiz_id_quiz_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."quiz"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_version" ADD CONSTRAINT "quiz_version_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quiz_classroom_idx" ON "quiz" USING btree ("classroom_id","created_at");--> statement-breakpoint
CREATE INDEX "quiz_attempt_classroom_idx" ON "quiz_attempt" USING btree ("classroom_id","submitted_at");--> statement-breakpoint
CREATE INDEX "quiz_attempt_student_idx" ON "quiz_attempt" USING btree ("student_id");--> statement-breakpoint
-- Published versions are snapshots: attempts point at the exact questions, keys and rubric.
CREATE TRIGGER "quiz_version_immutable" BEFORE UPDATE ON "quiz_version"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
--> statement-breakpoint
-- A submission's identity and measured score are fixed; only the teacher's review fields change.
CREATE OR REPLACE FUNCTION "protect_quiz_attempt"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."quiz_id" IS DISTINCT FROM OLD."quiz_id" OR NEW."version_id" IS DISTINCT FROM OLD."version_id"
     OR NEW."classroom_id" IS DISTINCT FROM OLD."classroom_id" OR NEW."student_id" IS DISTINCT FROM OLD."student_id"
     OR NEW."attempt_number" IS DISTINCT FROM OLD."attempt_number" OR NEW."auto_score" IS DISTINCT FROM OLD."auto_score"
     OR NEW."max_score" IS DISTINCT FROM OLD."max_score" OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at" THEN
    RAISE EXCEPTION 'quiz_attempt: submission fields are immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "quiz_attempt_protected" BEFORE UPDATE ON "quiz_attempt"
  FOR EACH ROW EXECUTE FUNCTION "protect_quiz_attempt"();
--> statement-breakpoint
-- A student's answer and its automatic score are fixed; AI suggestions and teacher scores are separate columns.
CREATE OR REPLACE FUNCTION "protect_quiz_response"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."attempt_id" IS DISTINCT FROM OLD."attempt_id" OR NEW."item_id" IS DISTINCT FROM OLD."item_id"
     OR NEW."item_type" IS DISTINCT FROM OLD."item_type" OR NEW."answer" IS DISTINCT FROM OLD."answer"
     OR NEW."max_score" IS DISTINCT FROM OLD."max_score" OR NEW."auto_score" IS DISTINCT FROM OLD."auto_score" THEN
    RAISE EXCEPTION 'quiz_response: answers and automatic scores are immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "quiz_response_protected" BEFORE UPDATE ON "quiz_response"
  FOR EACH ROW EXECUTE FUNCTION "protect_quiz_response"();
