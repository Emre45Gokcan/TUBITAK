CREATE TYPE "public"."deletion_request_status" AS ENUM('pending', 'completed', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."review_verdict" AS ENUM('needs_review', 'incorrect', 'helpful');--> statement-breakpoint
CREATE TABLE "deletion_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"classroom_id" uuid,
	"status" "deletion_request_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_id" text,
	"resolution" varchar(300),
	"deleted_sessions" integer
);
--> statement-breakpoint
CREATE TABLE "response_review" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"reviewer_id" text NOT NULL,
	"verdict" "review_verdict" NOT NULL,
	"note" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "response_review_message_reviewer_unique" UNIQUE("message_id","reviewer_id")
);
--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "general_chat_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "transcript_access" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "transcript_access_basis" varchar(300);--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "retention_days" smallint;--> statement-breakpoint
ALTER TABLE "deletion_request" ADD CONSTRAINT "deletion_request_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deletion_request" ADD CONSTRAINT "deletion_request_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deletion_request" ADD CONSTRAINT "deletion_request_resolved_by_id_user_id_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "response_review" ADD CONSTRAINT "response_review_message_id_learning_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."learning_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "response_review" ADD CONSTRAINT "response_review_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deletion_request_status_idx" ON "deletion_request" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "learning_session_classroom_created_idx" ON "learning_session" USING btree ("classroom_id","created_at");