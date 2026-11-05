// Pure (no "server-only"), so it can be unit-tested.
import { PREVIEW_HISTORY_LIMIT } from "@/lib/companion-config";
import type { HistoryMessage } from "@/server/robot/reply-format";

/**
 * A teacher preview stores nothing, so the browser sends the recent turns back. Only the
 * teacher's own preview reads them; they are still trimmed to a clean user/assistant
 * alternation that starts with the user, as the Messages API expects. A photo is never part of
 * the history: the browser can only say that a user message had one (`hadImage`).
 */
export function cleanPreviewHistory(messages: HistoryMessage[]): HistoryMessage[] {
  const clean: HistoryMessage[] = [];
  for (const message of messages.slice(-PREVIEW_HISTORY_LIMIT)) {
    const content = message.content.trim();
    const hadImage = message.role === "user" && message.hadImage === true;
    if (!content && !hadImage) continue;
    const expected = clean.length % 2 === 0 ? "user" : "assistant";
    if (message.role === expected) clean.push(hadImage ? { role: "user", content, hadImage } : { role: message.role, content });
  }
  // A trailing user turn without a reply would be followed by the new user turn.
  if (clean.length % 2 === 1) clean.pop();
  return clean;
}
