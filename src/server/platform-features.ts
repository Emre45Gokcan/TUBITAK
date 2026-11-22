import "server-only";
import { inArray } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/db";
import { platformSetting } from "@/db/schema";
import { normalizeAgentPolicy } from "@/lib/agent";
import { PLATFORM_FEATURE_INFO, type PlatformFeature, type PlatformFeatureSwitches, normalizePlatformFeatures } from "@/lib/platform-features";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const PLATFORM_FEATURES_KEY = "features";
/** The agent's switch lives with its budgets (see server/agent/config.ts). */
const AGENT_POLICY_KEY = "agentic";

/**
 * Deployment emergency stop: setting the feature's variable to "0" forces it off whatever the
 * admin chose. Unset (the default) leaves the decision to the admin switch.
 */
export function deploymentAllows(feature: PlatformFeature): boolean {
  return process.env[PLATFORM_FEATURE_INFO[feature].envVar] !== "0";
}

async function readSwitches(executor: Executor): Promise<PlatformFeatureSwitches> {
  const rows = await executor
    .select({ key: platformSetting.key, value: platformSetting.value })
    .from(platformSetting)
    .where(inArray(platformSetting.key, [PLATFORM_FEATURES_KEY, AGENT_POLICY_KEY]));
  const stored = rows.find((r) => r.key === PLATFORM_FEATURES_KEY)?.value;
  const agent = rows.find((r) => r.key === AGENT_POLICY_KEY)?.value;
  return { ...normalizePlatformFeatures(stored), agentic: normalizeAgentPolicy(agent).enabled };
}

/** One read per request in Server Components (React cache); actions and routes read fresh. */
const cachedSwitches = cache(() => readSwitches(db));

/** The admin's switches (every feature is on until an admin turns it off). */
export function getPlatformFeatureSwitches(executor?: Executor): Promise<PlatformFeatureSwitches> {
  return executor ? readSwitches(executor) : cachedSwitches();
}

/** The admin switch and the deployment variable together (no storage or dependency checks). */
export async function platformFeatureOn(feature: PlatformFeature, executor?: Executor): Promise<boolean> {
  return deploymentAllows(feature) && (await getPlatformFeatureSwitches(executor))[feature];
}
