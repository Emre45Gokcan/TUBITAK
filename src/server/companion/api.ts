import "server-only";
import { RobotApiError } from "@/server/robot/errors";
import { type CurrentUser, getCurrentUser } from "@/server/session";
import { webRobotEnabled } from "./config";

/**
 * Server Actions check the Origin header themselves; Route Handlers don't. The session cookie is
 * SameSite=Lax, and this blocks the rest: no request from another site may use it.
 */
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const crossSite = request.headers.get("sec-fetch-site") === "cross-site";
  let foreign = false;
  if (origin) {
    try {
      foreign = new URL(origin).host !== new URL(request.url).host;
    } catch {
      foreign = true;
    }
  }
  if (crossSite || foreign) throw new RobotApiError(403, "FORBIDDEN", "Bu istek başka bir siteden geldiği için reddedildi.");
}

/** Route Handler auth: the signed-in active user, or a JSON 401/403. Never a redirect, never a device token. */
export async function requireApiUser(request: Request): Promise<CurrentUser> {
  assertSameOrigin(request);
  if (!(await webRobotEnabled())) {
    throw new RobotApiError(503, "FEATURE_DISABLED", "Web robotu bu ortamda henüz kullanıma açılmadı.");
  }
  const user = await getCurrentUser();
  if (!user) throw new RobotApiError(401, "UNAUTHORIZED", "Oturumunuz kapanmış. Lütfen yeniden giriş yapın.");
  if (user.status !== "active") throw new RobotApiError(403, "FORBIDDEN", "Hesabınız etkin değil.");
  // Researcher accounts see synthetic evaluations only: no robot, no classes, no AI calls.
  if (user.role === "researcher") throw new RobotApiError(403, "FORBIDDEN", "Araştırmacı hesapları web robotunu kullanamaz.");
  return user;
}
