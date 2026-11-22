import "server-only";
import { DEFAULT_ROBOT_MODEL, DEFAULT_ROBOT_VOICE, ROBOT_EMOTIONS } from "@/lib/robot-config";
import { platformFeatureOn } from "@/server/platform-features";
import type { TurnConfig } from "@/server/robot/turn";

/**
 * Platform switch: on until an admin turns it off (/admin/ozellikler); WEB_ROBOT_ENABLED=0 forces
 * it off on a deployment. Even when on, each class stays closed until its teacher opens it.
 */
export async function webRobotEnabled(): Promise<boolean> {
  return platformFeatureOn("webRobot");
}

/** Phase 1 uses one fixed study-companion personality; personas replace it in Phase 2. */
export const WEB_ROBOT_CONFIG: TurnConfig = {
  channel: "web",
  model: DEFAULT_ROBOT_MODEL,
  voice: DEFAULT_ROBOT_VOICE,
  enabledEmotions: ROBOT_EMOTIONS,
  language: "tr",
  personality:
    "Sen sabırlı ve meraklı bir çalışma arkadaşısın. Matematik, fen bilimleri, edebiyat ve tarih gibi lise derslerinde öğrencinin konuyu anlamasına yardım edersin. Sıcak ama ciddi bir dil kullanırsın. Yanıtların kısa olsun: genellikle 1-4 cümle.",
};
