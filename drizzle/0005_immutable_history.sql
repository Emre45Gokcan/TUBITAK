-- Published persona versions and audit events are history: once written they never change.
-- Enforced in the database so no code path (or manual query) can rewrite them.
-- TRUNCATE (used only by the local test setup) is a statement-level operation and isn't affected.
CREATE OR REPLACE FUNCTION "forbid_row_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "persona_version_immutable" BEFORE UPDATE OR DELETE ON "persona_version"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
--> statement-breakpoint
CREATE TRIGGER "audit_event_immutable" BEFORE UPDATE OR DELETE ON "audit_event"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
