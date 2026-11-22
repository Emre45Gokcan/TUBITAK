// Platform feature switches that only admins control (from /admin/ozellikler).
// Pure module: no DB or env access, so the browser UI and the tests can share it.

export const PLATFORM_FEATURES = [
  "webRobot",
  "studentImages",
  "assessments",
  "personalization",
  "resources",
  "agentic",
  "miniAssessments",
  "miniAssessmentAi",
  "transcriptAccess",
] as const;

export type PlatformFeature = (typeof PLATFORM_FEATURES)[number];
export type PlatformFeatureSwitches = Record<PlatformFeature, boolean>;

type FeatureInfo = {
  label: string;
  description: string;
  /** Deployment variable that can force the feature off with `=0` (an emergency stop). */
  envVar: string;
  /** Another feature that must be on for this one to work. */
  requires?: PlatformFeature;
  /** Needs private object storage on the deployment. */
  needsStorage?: "images" | "resources";
};

export const PLATFORM_FEATURE_INFO: Record<PlatformFeature, FeatureInfo> = {
  webRobot: {
    label: "Web robotu",
    description: "Öğrencilerin tarayıcıdan robotla konuşması. Her sınıfta öğretmen ayrıca açar.",
    envVar: "WEB_ROBOT_ENABLED",
  },
  studentImages: {
    label: "Fotoğraf yükleme",
    description: "Öğrencilerin robota fotoğraf göndermesi. Ödev başına öğretmen ayrıca izin verir.",
    envVar: "STUDENT_IMAGES_ENABLED",
    needsStorage: "images",
  },
  assessments: {
    label: "Ölçme sonuçları",
    description: "Öğretmenlerin ölçme sonuçlarını içe aktarıp sınıf panosunda görmesi.",
    envVar: "ASSESSMENTS_ENABLED",
  },
  personalization: {
    label: "Ölçme sonuçlarıyla kişiselleştirme",
    description:
      "Robot yanıtlarının ölçme sonuçlarına göre uyarlanması. Sınıf ve ödev ayrıca açmalıdır. Gerçek öğrenciler için okul izni ve hukuki dayanak gerekir.",
    envVar: "PERSONALIZATION_ENABLED",
    requires: "assessments",
  },
  resources: {
    label: "Ders kaynakları (kaynak temelli yanıt)",
    description: "Öğretmenlerin kaynak yüklemesi ve robotun bu kaynaklardan alıntı yapması. Ödev başına öğretmen seçer.",
    envVar: "RESOURCES_ENABLED",
    needsStorage: "resources",
  },
  agentic: {
    label: "Öğretmen denetimli ajan",
    description: "Robotun yanıt öncesi öğretim stratejisi seçmesi. Sınıf ve ödev başına öğretmen açar; bütçeler Ajan sayfasında.",
    envVar: "AGENTIC_ENABLED",
  },
  miniAssessments: {
    label: "Mini değerlendirmeler",
    description: "Öğretmenlerin kısa değerlendirmeler hazırlayıp öğrencilere göndermesi.",
    envVar: "MINI_ASSESSMENTS_ENABLED",
  },
  miniAssessmentAi: {
    label: "Değerlendirmede yapay zekâ yardımı",
    description:
      "Taslak soru ve yazılı yanıtlar için puan önerisi. Öneriler her zaman öğretmen onayı ister; öğrenci yanıtları (isimsiz) yapay zekâ sağlayıcısına gider.",
    envVar: "MINI_ASSESSMENT_AI_ENABLED",
    requires: "miniAssessments",
  },
  transcriptAccess: {
    label: "Konuşma metinlerine erişim",
    description: "Öğretmenlerin öğrenci konuşmalarının tam metnini okuyabilmesi. Her sınıf için ayrıca yönetici açar.",
    envVar: "TRANSCRIPT_ACCESS_ENABLED",
  },
};

/** Every feature is on until an admin switches it off. */
export const DEFAULT_PLATFORM_FEATURES: PlatformFeatureSwitches = Object.fromEntries(
  PLATFORM_FEATURES.map((key) => [key, true]),
) as PlatformFeatureSwitches;

/** Reads the stored switches; anything missing or malformed counts as on (the default). */
export function normalizePlatformFeatures(raw: unknown): PlatformFeatureSwitches {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(PLATFORM_FEATURES.map((key) => [key, value[key] !== false])) as PlatformFeatureSwitches;
}
