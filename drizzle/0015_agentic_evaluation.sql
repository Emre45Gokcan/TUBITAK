ALTER TYPE "public"."user_role" ADD VALUE 'researcher';--> statement-breakpoint
CREATE TABLE "evaluation_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experiment_id" varchar(48) NOT NULL,
	"title" varchar(120) NOT NULL,
	"seed" integer NOT NULL,
	"repetitions" integer NOT NULL,
	"config_hash" varchar(64) NOT NULL,
	"scenario_set_version" varchar(16) NOT NULL,
	"scenario_set_hash" varchar(64) NOT NULL,
	"config" jsonb NOT NULL,
	"report" jsonb NOT NULL,
	"report_markdown" text NOT NULL,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "research_access" (
	"user_id" text PRIMARY KEY NOT NULL,
	"granted_by_id" text,
	"basis" varchar(300) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "evaluation_run" ADD CONSTRAINT "evaluation_run_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_access" ADD CONSTRAINT "research_access_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_access" ADD CONSTRAINT "research_access_granted_by_id_user_id_fk" FOREIGN KEY ("granted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;