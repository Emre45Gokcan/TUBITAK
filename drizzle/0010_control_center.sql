CREATE TYPE "public"."usage_limit_request_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."usage_purpose" AS ENUM('student', 'preview');--> statement-breakpoint
CREATE TYPE "public"."usage_status" AS ENUM('started', 'completed', 'failed');--> statement-breakpoint
CREATE TABLE "platform_setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_id" text
);
--> statement-breakpoint
CREATE TABLE "usage_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"classroom_id" uuid,
	"assignment_id" uuid,
	"purpose" "usage_purpose" NOT NULL,
	"status" "usage_status" DEFAULT 'started' NOT NULL,
	"day" date NOT NULL,
	"voice" boolean DEFAULT false NOT NULL,
	"image" boolean DEFAULT false NOT NULL,
	"model" varchar(64),
	"input_tokens" integer,
	"output_tokens" integer,
	"tokens_measured" boolean DEFAULT false NOT NULL,
	"recording_seconds" real,
	"spoken_chars" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_limit_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"classroom_id" uuid NOT NULL,
	"requested_by_id" text NOT NULL,
	"requested" jsonb NOT NULL,
	"reason" varchar(300) NOT NULL,
	"status" "usage_limit_request_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_id" text,
	"resolution" varchar(300)
);
--> statement-breakpoint
ALTER TABLE "assignment" ADD COLUMN "chat_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "usage_limits" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "classroom" ADD COLUMN "support_rules" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_setting" ADD CONSTRAINT "platform_setting_updated_by_id_user_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_event" ADD CONSTRAINT "usage_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_event" ADD CONSTRAINT "usage_event_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_event" ADD CONSTRAINT "usage_event_assignment_id_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_limit_request" ADD CONSTRAINT "usage_limit_request_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_limit_request" ADD CONSTRAINT "usage_limit_request_requested_by_id_user_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_limit_request" ADD CONSTRAINT "usage_limit_request_resolved_by_id_user_id_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "usage_event_classroom_day_idx" ON "usage_event" USING btree ("classroom_id","day");--> statement-breakpoint
CREATE INDEX "usage_event_user_day_idx" ON "usage_event" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "usage_limit_request_status_idx" ON "usage_limit_request" USING btree ("status","created_at");