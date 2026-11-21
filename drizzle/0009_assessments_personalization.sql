CREATE TYPE "public"."assessment_import_status" AS ENUM('preview', 'completed', 'cancelled', 'reverted');--> statement-breakpoint
CREATE TYPE "public"."personalization_mode" AS ENUM('off', 'topic');--> statement-breakpoint
CREATE TABLE "assessment_correction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"record_id" uuid NOT NULL,
	"corrected_by_id" text,
	"changes" jsonb NOT NULL,
	"reason" varchar(300) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assessment_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"classroom_id" uuid NOT NULL,
	"created_by_id" text NOT NULL,
	"file_name" varchar(120) NOT NULL,
	"file_type" varchar(4) NOT NULL,
	"content_hash" varchar(64) NOT NULL,
	"status" "assessment_import_status" DEFAULT 'preview' NOT NULL,
	"preview" jsonb,
	"data_rows" integer DEFAULT 0 NOT NULL,
	"valid_rows" integer DEFAULT 0 NOT NULL,
	"error_rows" integer DEFAULT 0 NOT NULL,
	"inserted_count" integer,
	"skipped_count" integer,
	"reverted_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"reverted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "assessment_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"classroom_id" uuid NOT NULL,
	"student_id" text NOT NULL,
	"import_id" uuid,
	"title" varchar(160) NOT NULL,
	"subject" varchar(32) NOT NULL,
	"topic" varchar(120) NOT NULL,
	"score" numeric(8, 2) NOT NULL,
	"max_score" numeric(8, 2) NOT NULL,
	"assessment_date" date NOT NULL,
	"key" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_record_student_key_unique" UNIQUE("classroom_id","student_id","key"),
	CONSTRAINT "assessment_record_score_range" CHECK ("assessment_record"."max_score" > 0 and "assessment_record"."score" >= 0 and "assessment_record"."score" <= "assessment_record"."max_score")
);
--> statement-breakpoint
CREATE TABLE "personalization_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"record_ids" uuid[] NOT NULL,
	"context" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personalization_decision_message_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "assignment" ADD COLUMN "personalization" "personalization_mode" DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "personalization_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "assessment_retention_days" smallint;--> statement-breakpoint
ALTER TABLE "deletion_request" ADD COLUMN "include_assessments" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deletion_request" ADD COLUMN "deleted_assessments" integer;--> statement-breakpoint
ALTER TABLE "assessment_correction" ADD CONSTRAINT "assessment_correction_record_id_assessment_record_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."assessment_record"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_correction" ADD CONSTRAINT "assessment_correction_corrected_by_id_user_id_fk" FOREIGN KEY ("corrected_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_import" ADD CONSTRAINT "assessment_import_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_import" ADD CONSTRAINT "assessment_import_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_record" ADD CONSTRAINT "assessment_record_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_record" ADD CONSTRAINT "assessment_record_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_record" ADD CONSTRAINT "assessment_record_import_id_assessment_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."assessment_import"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_record" ADD CONSTRAINT "assessment_record_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personalization_decision" ADD CONSTRAINT "personalization_decision_message_id_learning_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."learning_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personalization_decision" ADD CONSTRAINT "personalization_decision_assignment_id_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assessment_correction_record_idx" ON "assessment_correction" USING btree ("record_id","created_at");--> statement-breakpoint
CREATE INDEX "assessment_import_classroom_idx" ON "assessment_import" USING btree ("classroom_id","created_at");--> statement-breakpoint
CREATE INDEX "assessment_record_student_idx" ON "assessment_record" USING btree ("student_id","subject","assessment_date");--> statement-breakpoint
CREATE INDEX "assessment_record_import_idx" ON "assessment_record" USING btree ("import_id");