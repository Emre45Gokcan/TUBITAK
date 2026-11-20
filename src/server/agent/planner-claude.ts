import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { AGENT_LIMITS, type AgentToolName, DECISION_RATIONALES } from "@/lib/agent";
import type { TokenUsage } from "@/server/robot/reply-format";
import { PLANNER_SYSTEM, plannerUserMessage } from "./prompt";
import { TOOL_INPUTS, TOOL_MODEL_DESCRIPTIONS } from "./tools";
import type { Planner, PlannerAction, PlannerView } from "./types";

let client: Anthropic | undefined;
function anthropic(): Anthropic {
  // No automatic retries: a failed paid request is reported (and the turn falls back), not repeated.
  client ??= new Anthropic({ timeout: AGENT_LIMITS.timeoutMs, maxRetries: 0 });
  return client;
}

function toolDefinition(name: string, description: string, schema: z.ZodType): Anthropic.Tool {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json.$schema;
  return { name, description, input_schema: json as Anthropic.Tool.InputSchema, strict: true };
}

/**
 * The planner on Claude (tool use). One tool per step (`tool_choice: any`, no parallel calls);
 * only the run's allowlisted tools plus `submit_decision` are offered. Whatever it returns is
 * checked again by the orchestrator: names, inputs, permissions, strategy.
 */
export function claudePlanner(model: string, topic: string): Planner {
  const messages: Anthropic.MessageParam[] = [];
  let lastToolUseId: string | null = null;
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, measured: true };

  return {
    kind: "claude",
    model,
    usage: () => ({ ...usage }),
    async next(view: PlannerView, signal: AbortSignal): Promise<PlannerAction> {
      if (!messages.length) {
        messages.push({ role: "user", content: plannerUserMessage(view.text, topic, view.allowedStrategies, view.remainingSteps) });
      } else if (lastToolUseId) {
        const last = view.steps.at(-1);
        messages.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: lastToolUseId, content: JSON.stringify(last?.forModel ?? {}), is_error: last?.status !== "ok" }],
        });
      }
      const decision = z
        .object({
          strategy: z.enum(view.allowedStrategies as [string, ...string[]]),
          rationale: z.array(z.enum(DECISION_RATIONALES)).max(3),
        })
        .strict();
      const tools = [
        ...view.availableTools.map((t: AgentToolName) => toolDefinition(t, TOOL_MODEL_DESCRIPTIONS[t], TOOL_INPUTS[t])),
        toolDefinition("submit_decision", "Kararını bildir: izin verilen stratejilerden birini ve gerekçe kodlarını seç.", decision),
      ];
      const response = await anthropic().messages.create(
        {
          model,
          max_tokens: AGENT_LIMITS.plannerMaxTokens,
          system: PLANNER_SYSTEM,
          messages,
          tools,
          tool_choice: { type: "any", disable_parallel_tool_use: true },
        },
        { signal },
      );
      usage.inputTokens += response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
      usage.outputTokens += response.usage.output_tokens;
      messages.push({ role: "assistant", content: response.content });
      const call = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      if (!call) throw new Error("planner returned no tool call");
      lastToolUseId = call.id;
      if (call.name === "submit_decision") {
        const input = call.input as { strategy?: string; rationale?: string[] };
        return { type: "decide", strategy: String(input.strategy ?? ""), rationale: Array.isArray(input.rationale) ? input.rationale : [] };
      }
      return { type: "tool", name: call.name, input: call.input };
    },
  };
}
