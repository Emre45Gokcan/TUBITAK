// Stands in for src/server/session.ts in DB tests: `signInAs(user)` picks who is signed in.
import type { UserRole } from "@/lib/roles";
import type { CurrentUser } from "@/server/session";

let current: CurrentUser | null = null;

export function signInAs(user: CurrentUser | null) {
  current = user;
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  return current;
}

/** The real helpers redirect; here a redirect is an error the test can assert on. */
export async function requireUser(): Promise<CurrentUser> {
  if (!current) throw new Error("REDIRECT:/giris");
  return current;
}

export async function requireRole(...roles: UserRole[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (user.status !== "active" || !roles.includes(user.role)) throw new Error("REDIRECT:/panel");
  return user;
}

export function homePath() {
  return "/panel";
}

export async function redirectIfSignedIn() {}
