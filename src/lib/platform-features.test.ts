import { describe, expect, it } from "vitest";
import { DEFAULT_PLATFORM_FEATURES, PLATFORM_FEATURES, PLATFORM_FEATURE_INFO, normalizePlatformFeatures } from "./platform-features";

describe("platform feature switches", () => {
  it("are all on by default and when nothing is stored", () => {
    expect(Object.values(DEFAULT_PLATFORM_FEATURES).every(Boolean)).toBe(true);
    expect(normalizePlatformFeatures(undefined)).toEqual(DEFAULT_PLATFORM_FEATURES);
    expect(normalizePlatformFeatures("garbage")).toEqual(DEFAULT_PLATFORM_FEATURES);
  });

  it("turn off only on an explicit false and ignore unknown keys", () => {
    const switches = normalizePlatformFeatures({ webRobot: false, resources: "no", unknown: false });
    expect(switches.webRobot).toBe(false);
    expect(switches.resources).toBe(true);
    expect(Object.keys(switches).sort()).toEqual([...PLATFORM_FEATURES].sort());
  });

  it("name a deployment variable for each feature and depend only on known features", () => {
    for (const key of PLATFORM_FEATURES) {
      expect(PLATFORM_FEATURE_INFO[key].envVar).toMatch(/^[A-Z_]+_ENABLED$/);
      const requires = PLATFORM_FEATURE_INFO[key].requires;
      if (requires) expect(PLATFORM_FEATURES).toContain(requires);
    }
  });
});
