import "server-only";
import { generateReply } from "./conversation";
import { synthesize, transcribe } from "./speech";
import type { TurnProviders } from "./turn";

/** The real services (or their development mocks when ROBOT_AI_MOCK=1). */
export const aiProviders: TurnProviders = { transcribe, generateReply, synthesize };
