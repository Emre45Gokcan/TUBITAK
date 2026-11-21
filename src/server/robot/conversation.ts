import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { normalizeEmotion } from "@/lib/robot-config";
import { RobotApiError } from "./api";
import { aiMockEnabled } from "./mock";
import {
  type Reply,
  type ReplyInput,
  buildReplyRequest,
  estimateTokens,
  interpretReply,
  replyEmotions,
  replySchema,
} from "./reply-format";

export type { HistoryMessage, Reply } from "./reply-format";

let client: Anthropic | undefined;
function anthropic(): Anthropic {
  // No automatic retries: a failed paid request is reported, not repeated.
  // The timeout keeps the call inside the route's time budget.
  client ??= new Anthropic({ timeout: 40_000, maxRetries: 0 });
  return client;
}

/** Asks Claude for a spoken reply plus one of the robot's enabled emotions (structured output). */
export async function generateReply(input: ReplyInput): Promise<Reply> {
  const emotions = replyEmotions(input.enabledEmotions);

  if (aiMockEnabled()) {
    const turn = input.history.filter((m) => m.role === "user").length + 1;
    const seen = input.image
      ? " Gönderdiğin görseli de aldım; el yazısının ya da bir kısmın net olmadığı yerde sana söyleyeceğim."
      : "";
    // With sources, the mock cites the first chunk with a "[K1]" marker in the text and also an id
    // that wasn't retrieved, so tests can see that markers are stripped and invented ids dropped.
    const first = input.sources?.[0];
    const sourced = !input.sources
      ? ""
      : first
        ? ` Öğretmeninin kaynaklarından “${first.title}” bölümünü kullandım [${first.id}].`
        : " Öğretmeninin kaynaklarında bu soruyla eşleşen bir bölüm bulamadım.";
    const text = `Simülasyon yanıtı: bu konuşmadaki ${turn}. mesajını aldım.${seen}${sourced}`;
    const images = [input.image, ...input.history.map((m) => m.image)].filter((i) => i != null);
    const sourceIds = input.sources?.map((s) => s.id) ?? [];
    return {
      text,
      emotion: normalizeEmotion(["happy", "neutral", "angry"][turn % 3], emotions),
      // No provider call, so no provider numbers: an estimate from the request size.
      usage: estimateTokens(buildReplyRequest(input, replySchema(emotions, sourceIds)), text, images),
      ...(input.sources ? { sources: [...(first ? [first.id] : []), "K99"] } : {}),
    };
  }

  const schema = replySchema(emotions, input.sources?.map((s) => s.id) ?? []);
  try {
    const response = await anthropic().messages.parse(buildReplyRequest(input, schema));
    const { usage } = response;
    console.info(
      `[robot-llm] model=${response.model} stop=${response.stop_reason} ` +
        `input_tokens=${usage.input_tokens} output_tokens=${usage.output_tokens} ` +
        `cache_read=${usage.cache_read_input_tokens ?? 0} cache_write=${usage.cache_creation_input_tokens ?? 0}`,
    );
    if (response.stop_reason === "refusal") {
      console.warn(`[robot-llm] request declined (category: ${response.stop_details?.category ?? "unknown"}); not retried`);
    }
    const measured = {
      inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
      measured: true,
    };
    return { ...interpretReply(response, schema, emotions), usage: measured };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error("[robot-llm] credentials rejected", error.status);
      throw new RobotApiError(503, "AI_NOT_CONFIGURED", "Yapay zekâ servisi yapılandırılmamış.");
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new RobotApiError(503, "AI_UNAVAILABLE", "Yapay zekâ servisi şu an meşgul. Biraz sonra tekrar dene.");
    }
    if (error instanceof Anthropic.APIConnectionError || error instanceof Anthropic.APIError) {
      console.error("[robot-llm] request failed", error);
      throw new RobotApiError(502, "AI_UNAVAILABLE", "Yapay zekâ servisine şu an ulaşılamıyor.");
    }
    // e.g. missing API key when the client is constructed
    console.error("[robot-llm] unexpected error", error);
    throw new RobotApiError(503, "AI_NOT_CONFIGURED", "Yapay zekâ servisi yapılandırılmamış.");
  }
}
