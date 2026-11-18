import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { classroom, platformSetting } from "@/db/schema";
import {
  type PlatformUsagePolicy,
  type UsageLimits,
  effectiveLimits,
  normalizeOverrides,
  normalizePlatformPolicy,
} from "@/lib/usage";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const USAGE_POLICY_KEY = "usage_policy";

/** The admin's platform policy (defaults and ceilings), repaired and capped by HARD_MAX. */
export async function getPlatformUsagePolicy(executor: Executor = db): Promise<PlatformUsagePolicy> {
  const [row] = await executor.select({ value: platformSetting.value }).from(platformSetting).where(eq(platformSetting.key, USAGE_POLICY_KEY));
  return normalizePlatformPolicy(row?.value);
}

/** What is enforced for one class right now. */
export async function classUsageLimits(classroomId: string, executor: Executor = db): Promise<UsageLimits> {
  const [policy, [row]] = await Promise.all([
    getPlatformUsagePolicy(executor),
    executor.select({ usageLimits: classroom.usageLimits }).from(classroom).where(eq(classroom.id, classroomId)),
  ]);
  return effectiveLimits(policy, normalizeOverrides(row?.usageLimits));
}
