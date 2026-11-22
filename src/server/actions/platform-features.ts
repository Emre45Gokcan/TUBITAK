"use server";

import { sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db";
import { platformSetting } from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import { PLATFORM_FEATURES, PLATFORM_FEATURE_INFO, type PlatformFeature } from "@/lib/platform-features";
import { AGENT_POLICY_KEY } from "@/server/agent/config";
import { recordAudit } from "@/server/audit";
import { PLATFORM_FEATURES_KEY, deploymentAllows, getPlatformFeatureSwitches } from "@/server/platform-features";
import { requireRole } from "@/server/session";

const isFeature = (value: unknown): value is PlatformFeature => PLATFORM_FEATURES.includes(value as PlatformFeature);

/**
 * Turns one platform feature on or off (admin only). Every feature is on until switched off here.
 * The agent's switch is stored with its budgets, so both admin pages show the same value.
 */
export async function setPlatformFeatureAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const feature = formData.get("feature");
  if (!isFeature(feature)) return { error: "Özellik bulunamadı." };
  const enabled = formData.get("enabled") === "true";
  const info = PLATFORM_FEATURE_INFO[feature];
  if (enabled && !deploymentAllows(feature)) return { error: `Bu ortamda ${info.envVar}=0 ayarlı; özellik buradan açılamaz.` };

  await db.transaction(async (tx) => {
    const before = await getPlatformFeatureSwitches(tx);
    // Only this feature's key is merged into the stored JSON (missing keys keep their defaults), so
    // two admins changing different features at once don't overwrite each other.
    const key = feature === "agentic" ? AGENT_POLICY_KEY : PLATFORM_FEATURES_KEY;
    const patch = feature === "agentic" ? { enabled } : { [feature]: enabled };
    await tx
      .insert(platformSetting)
      .values({ key, value: patch, updatedById: admin.id })
      .onConflictDoUpdate({
        target: platformSetting.key,
        set: { value: sql`${platformSetting.value} || excluded.value`, updatedById: admin.id, updatedAt: new Date() },
      });
    await recordAudit(tx, {
      actorId: admin.id,
      action: "platform.feature_changed",
      targetType: "platform",
      targetId: feature,
      details: { from: before[feature], to: enabled },
    });
  });
  refresh();
  return { success: `${info.label} platformda ${enabled ? "açıldı" : "kapatıldı"}.` };
}
