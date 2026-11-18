// No "server-only" or DB imports: the conversation pipeline (turn.ts) uses this and is unit-tested.

export type RobotErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "ROBOT_DEACTIVATED"
  | "FEATURE_DISABLED"
  | "COMPANION_DISABLED"
  | "RATE_LIMITED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_AUDIO"
  | "INVALID_IMAGE"
  | "INVALID_FILE"
  | "IMAGES_DISABLED"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "AI_NOT_CONFIGURED"
  | "AI_UNAVAILABLE"
  | "INTERNAL";

/** Thrown inside robot and web robot route handlers; turned into a JSON error by `robotErrorResponse`. */
export class RobotApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: RobotErrorCode,
    message: string,
  ) {
    super(message);
  }
}
