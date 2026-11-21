CREATE TABLE "assignment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"classroom_id" uuid NOT NULL,
	"created_by_id" text NOT NULL,
	"title" varchar(160) NOT NULL,
	"instructions" text NOT NULL,
	"subject" varchar(32) NOT NULL,
	"topic" varchar(200) DEFAULT '' NOT NULL,
	"grade_level" smallint NOT NULL,
	"learning_objective" text NOT NULL,
	"due_at" timestamp with time zone,
	"persona_version_id" uuid NOT NULL,
	"policy" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"published_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "learning_session" ADD COLUMN "assignment_id" uuid;--> statement-breakpoint
ALTER TABLE "learning_session" ADD COLUMN "persona_version_id" uuid;--> statement-breakpoint
ALTER TABLE "learning_session" ADD COLUMN "assignment_revision" integer;--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_persona_version_id_persona_version_id_fk" FOREIGN KEY ("persona_version_id") REFERENCES "public"."persona_version"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_classroom_idx" ON "assignment" USING btree ("classroom_id","created_at");--> statement-breakpoint
ALTER TABLE "learning_session" ADD CONSTRAINT "learning_session_assignment_id_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_session" ADD CONSTRAINT "learning_session_persona_version_id_persona_version_id_fk" FOREIGN KEY ("persona_version_id") REFERENCES "public"."persona_version"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_session_assignment_idx" ON "learning_session" USING btree ("assignment_id","student_id","last_message_at");--> statement-breakpoint
ALTER TABLE "learning_session" ADD CONSTRAINT "learning_session_assignment_complete" CHECK (("learning_session"."assignment_id" is null) = ("learning_session"."persona_version_id" is null) and ("learning_session"."assignment_id" is null) = ("learning_session"."assignment_revision" is null));