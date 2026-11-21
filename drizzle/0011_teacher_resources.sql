CREATE TYPE "public"."sources_mode" AS ENUM('off', 'prefer', 'only');--> statement-breakpoint
CREATE TYPE "public"."resource_kind" AS ENUM('pdf', 'txt', 'md');--> statement-breakpoint
CREATE TABLE "assignment_resource" (
	"assignment_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"classroom_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_resource_pk" PRIMARY KEY("assignment_id","resource_id")
);
--> statement-breakpoint
CREATE TABLE "learning_resource" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"classroom_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"title" varchar(160) NOT NULL,
	"kind" "resource_kind" NOT NULL,
	"storage_key" text NOT NULL,
	"byte_size" integer NOT NULL,
	"content_hash" varchar(64) NOT NULL,
	"page_count" integer,
	"chunk_count" integer NOT NULL,
	"char_count" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_resource_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "learning_resource_id_classroom_unique" UNIQUE("id","classroom_id")
);
--> statement-breakpoint
CREATE TABLE "message_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"label" varchar(8) NOT NULL,
	"cited" boolean NOT NULL,
	"resource_version" integer NOT NULL,
	"title" varchar(160) NOT NULL,
	"page" integer,
	"heading" varchar(200),
	"excerpt" varchar(400) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_chunk" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"resource_id" uuid NOT NULL,
	"classroom_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"page" integer,
	"heading" varchar(200),
	"content" text NOT NULL,
	"tsv" "tsvector" NOT NULL,
	CONSTRAINT "resource_chunk_resource_ordinal_unique" UNIQUE("resource_id","ordinal")
);
--> statement-breakpoint
ALTER TABLE "assignment" ADD COLUMN "sources_mode" "sources_mode" DEFAULT 'off' NOT NULL;--> statement-breakpoint
-- Must exist before assignment_resource's composite foreign key refers to it.
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_id_classroom_unique" UNIQUE("id","classroom_id");--> statement-breakpoint
ALTER TABLE "assignment_resource" ADD CONSTRAINT "assignment_resource_assignment_fk" FOREIGN KEY ("assignment_id","classroom_id") REFERENCES "public"."assignment"("id","classroom_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_resource" ADD CONSTRAINT "assignment_resource_resource_fk" FOREIGN KEY ("resource_id","classroom_id") REFERENCES "public"."learning_resource"("id","classroom_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_resource" ADD CONSTRAINT "learning_resource_classroom_id_classroom_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classroom"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_resource" ADD CONSTRAINT "learning_resource_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_source" ADD CONSTRAINT "message_source_message_id_learning_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."learning_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_source" ADD CONSTRAINT "message_source_resource_id_learning_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."learning_resource"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_chunk" ADD CONSTRAINT "resource_chunk_resource_fk" FOREIGN KEY ("resource_id","classroom_id") REFERENCES "public"."learning_resource"("id","classroom_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_resource_resource_idx" ON "assignment_resource" USING btree ("resource_id");--> statement-breakpoint
CREATE INDEX "learning_resource_classroom_idx" ON "learning_resource" USING btree ("classroom_id","created_at");--> statement-breakpoint
CREATE INDEX "message_source_message_idx" ON "message_source" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "message_source_resource_idx" ON "message_source" USING btree ("resource_id","created_at");--> statement-breakpoint
CREATE INDEX "resource_chunk_classroom_idx" ON "resource_chunk" USING btree ("classroom_id");--> statement-breakpoint
CREATE INDEX "resource_chunk_tsv_idx" ON "resource_chunk" USING gin ("tsv");--> statement-breakpoint--> statement-breakpoint
-- Every removal of a resource row (teacher deletion, class or account deletion) and every file
-- replacement (a new storage key) queues the old stored object for deletion in the same
-- transaction, so no code path can leave the file behind. TRUNCATE (local tests only) does not fire it.
CREATE OR REPLACE FUNCTION "queue_learning_resource_object_deletion"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW."storage_key" IS DISTINCT FROM OLD."storage_key" THEN
    INSERT INTO "storage_deletion_queue" ("storage_key", "not_before")
    VALUES (OLD."storage_key", now())
    ON CONFLICT ("storage_key") DO UPDATE SET "not_before" = LEAST("storage_deletion_queue"."not_before", now());
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "learning_resource_queue_object_deletion" AFTER DELETE OR UPDATE OF "storage_key" ON "learning_resource"
  FOR EACH ROW EXECUTE FUNCTION "queue_learning_resource_object_deletion"();
--> statement-breakpoint
-- Chunks are replaced as a whole (delete + insert), never edited; cited excerpts are fixed records.
CREATE TRIGGER "resource_chunk_immutable" BEFORE UPDATE ON "resource_chunk"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
--> statement-breakpoint
CREATE TRIGGER "message_source_immutable" BEFORE UPDATE ON "message_source"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
