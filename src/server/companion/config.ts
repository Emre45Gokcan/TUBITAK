import "server-only";
import { DEFAULT_ROBOT_MODEL, DEFAULT_ROBOT_VOICE, ROBOT_EMOTIONS } from "@/lib/robot-config";
import type { TurnConfig } from "@/server/robot/turn";

/**
 * Off on every Vercel deployment until WEB_ROBOT_ENABLED=1 is set there, so merging this code
 * changes nothing in production. Locally (no VERCEL variable) it is always available.
 * Even when on, each class stays closed until its teacher opens it.
 */
export function webRobotEnabled(): boolean {
  return process.env.WEB_ROBOT_ENABLED === "1" || !process.env.VERCEL;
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
