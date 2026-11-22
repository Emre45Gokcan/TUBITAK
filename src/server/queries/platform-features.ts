import "server-only";
import { PLATFORM_FEATURES, PLATFORM_FEATURE_INFO } from "@/lib/platform-features";
import { imageStorageConfigured } from "@/server/images/config";
import { deploymentAllows, getPlatformFeatureSwitches } from "@/server/platform-features";
import { resourceStorageConfigured } from "@/server/resources/storage";
import { requireRole } from "@/server/session";

/** Every platform feature with the admin's switch and why it might still not work (admin only). */
export async function getPlatformFeatureAdministration() {
  await requireRole("admin");
  const switches = await getPlatformFeatureSwitches();
  const storage = { images: imageStorageConfigured(), resources: resourceStorageConfigured() };
  const deployment = Object.fromEntries(PLATFORM_FEATURES.map((key) => [key, deploymentAllows(key)]));
  return PLATFORM_FEATURES.map((key) => {
    const info = PLATFORM_FEATURE_INFO[key];
    const switchOn = switches[key];
    const deploymentAllowed = deployment[key];
    const storageReady = info.needsStorage ? storage[info.needsStorage] : true;
    const requiresOn = info.requires ? switches[info.requires] && deployment[info.requires] : true;
    return {
      key,
      ...info,
      requiresLabel: info.requires ? PLATFORM_FEATURE_INFO[info.requires].label : null,
      switchOn,
      deploymentAllowed,
      storageReady,
      requiresOn,
      effective: switchOn && deploymentAllowed && storageReady && requiresOn,
    };
  });
}
