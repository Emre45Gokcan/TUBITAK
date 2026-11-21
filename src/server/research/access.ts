import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { researchAccess } from "@/db/schema";
import { type CurrentUser, requireRole } from "@/server/session";

/**
 * The evaluation dashboard is for admin or researcher accounts that an admin has explicitly
 * granted access to (with a recorded basis). Everyone else is redirected (wrong role) or gets
 * `granted: false` (right role, no grant). It shows synthetic data only.
 */
export async function researchViewer(): Promise<{ user: CurrentUser; granted: boolean }> {
  const user = await requireRole("admin", "researcher");
  const [row] = await db.select({ userId: researchAccess.userId }).from(researchAccess).where(eq(researchAccess.userId, user.id));
  return { user, granted: Boolean(row) };
}
