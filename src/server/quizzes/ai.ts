import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { db } from "@/db";
import { usageEvent } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import type { WrittenItem } from "@/lib/quiz";
import { DEFAULT_ROBOT_MODEL } from "@/lib/robot-config";
import { aiMockEnabled } from "@/server/robot/mock";
import type { TokenUsage } from "@/server/robot/reply-format";
import {
  DRAFT_SYSTEM,
  type DraftOutput,
  type DraftRequest,
  SUGGESTION_SYSTEM,
  type SuggestionOutput,
  draftOutputSchema,
  draftUserMessage,
  mockDraft,
  mockSuggestion,
  suggestionOutputSchema,
  suggestionUserMessage,
} from "./ai-prompt";

/** A failure the teacher can act on (shown as is). */
export class QuizAiError extends Error {}

const CHARS_PER_TOKEN = 3;

let client: Anthropic | undefined;
function anthropic(): Anthropic {
  // No automatic retries: a failed paid request is reported, not repeated.
  client ??= new Anthropic({ timeout: 60_000, maxRetries: 0 });
  return client;
}

/** Counts only (no content), as purpose "assessment": never part of students' budgets. */
async function recordUsage(teacherId: string, classroomId: string, model: string, usage: TokenUsage, failed = false) {
  await db.insert(usageEvent).values({
    userId: teacherId,
    classroomId,
    purpose: "assessment",
    status: failed ? "failed" : "completed",
    day: istanbulDate(new Date()),
    model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    tokensMeasured: usage.measured,
  });
}

function estimate(system: string, user: string, output: unknown): TokenUsage {
  return {
    inputTokens: Math.ceil((system.length + user.length) / CHARS_PER_TOKEN),
    outputTokens: Math.ceil(JSON.stringify(output).length / CHARS_PER_TOKEN),
    measured: false,
  };
}

async function structuredCall<T>(
  scope: { teacherId: string; classroomId: string },
  system: string,
  user: string,
  schema: Parameters<typeof zodOutputFormat>[0],
  maxTokens: number,
): Promise<T> {
  const model = DEFAULT_ROBOT_MODEL;
  try {
    const response = await anthropic().messages.parse({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { format: zodOutputFormat(schema) },
    });
    const { usage } = response;
    await recordUsage(scope.teacherId, scope.classroomId, model, {
      inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
      measured: true,
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) {
      throw new QuizAiError("Yapay zekâ bu istek için öneri üretmedi. Elle devam edebilirsiniz.");
    }
    // Checked again with our own schema: the SDK helper doesn't enforce every constraint.
    const parsed = schema.safeParse(response.parsed_output);
    if (!parsed.success) throw new QuizAiError("Yapay zekânın yanıtı kullanılamadı. Elle devam edebilirsiniz.");
    return parsed.data as T;
  } catch (error) {
    if (error instanceof QuizAiError) throw error;
    await recordUsage(scope.teacherId, scope.classroomId, model, { inputTokens: 0, outputTokens: 0, measured: false }, true).catch(() => {});
    console.error("[quiz-ai] request failed", error instanceof Anthropic.APIError ? error.status : error);
    throw new QuizAiError("Yapay zekâ servisine şu an ulaşılamıyor. Elle devam edebilir ya da biraz sonra deneyebilirsiniz.");
  }
}

/** Question drafts for the teacher to review (mock in development). */
export async function draftQuizItems(scope: { teacherId: string; classroomId: string }, input: DraftRequest): Promise<DraftOutput> {
  const user = draftUserMessage(input);
  if (aiMockEnabled()) {
    const output = mockDraft(input);
    await recordUsage(scope.teacherId, scope.classroomId, DEFAULT_ROBOT_MODEL, estimate(DRAFT_SYSTEM, user, output));
    return output;
  }
  return structuredCall<DraftOutput>(scope, DRAFT_SYSTEM, user, draftOutputSchema, 8000);
}

/** A provisional score and feedback for one written answer (mock in development). */
export async function suggestWrittenScore(
  scope: { teacherId: string; classroomId: string },
  input: { item: WrittenItem; answer: string; subject: string; gradeLevel: number; topic: string },
): Promise<SuggestionOutput> {
  const user = suggestionUserMessage(input);
  if (aiMockEnabled()) {
    const output = mockSuggestion(input.item, input.answer);
    await recordUsage(scope.teacherId, scope.classroomId, DEFAULT_ROBOT_MODEL, estimate(SUGGESTION_SYSTEM, user, output));
    return output;
  }
  return structuredCall<SuggestionOutput>(scope, SUGGESTION_SYSTEM, user, suggestionOutputSchema, 2000);
}
