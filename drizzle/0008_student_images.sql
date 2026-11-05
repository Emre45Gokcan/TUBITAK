CREATE TABLE "storage_deletion_queue" (
	"storage_key" text PRIMARY KEY NOT NULL,
	"not_before" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_image" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_image_message_unique" UNIQUE("message_id"),
	CONSTRAINT "student_image_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
ALTER TABLE "assignment" ADD COLUMN "images_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "student_image" ADD CONSTRAINT "student_image_message_id_learning_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."learning_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "storage_deletion_queue_not_before_idx" ON "storage_deletion_queue" USING btree ("not_before");--> statement-breakpoint
-- Every removal of a photo row (its message, session, class, assignment or student deleted,
-- retention, deletion requests) queues the stored object for deletion in the same transaction,
-- so no code path can forget the physical file. TRUNCATE (local tests only) does not fire it.
CREATE OR REPLACE FUNCTION "queue_student_image_object_deletion"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "storage_deletion_queue" ("storage_key", "not_before")
  VALUES (OLD."storage_key", now())
  ON CONFLICT ("storage_key") DO UPDATE SET "not_before" = LEAST("storage_deletion_queue"."not_before", now());
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "student_image_queue_object_deletion" AFTER DELETE ON "student_image"
  FOR EACH ROW EXECUTE FUNCTION "queue_student_image_object_deletion"();
--> statement-breakpoint
-- A photo row's key and facts are fixed once written (only deletion is allowed).
CREATE TRIGGER "student_image_immutable" BEFORE UPDATE ON "student_image"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
