// Session support plans (Phase 8B). Pure and deterministic, unit-tested.
//
// A plan is a short sequence of teacher-allowed strategies for one learning session (e.g. review
// the prerequisite → explain → guided hints → suggest the teacher's mini assessment). It moves by
// fixed rules on what the student's next message suggests. Moving on is never a judgement that the
// student has mastered anything: an attempt only means "try the next kind of support". Plans hold
// no scores, levels or labels and end with the session.
import { AGENT_STRATEGIES, type AgentStrategy, PLAN_LIMITS, type PlanStep, type PlanSignal, type PlanTransition, type SessionPlan } from "@/lib/agent";
import type { TeachingMethod } from "@/lib/persona";
import { foldTurkish } from "@/server/resources/text";
import { recommendStrategy } from "./recommend";
import type { RunEvidence } from "./types";

const PRACTICE = /\b(quiz|test)|kendimi (dene|sina|olc)|alistirma|deneme sinavi|degerlendirme|soru coz|pratik/;
const CONFUSED = /anlamadim|anlamiyorum|bilmiyorum|kafam karisti|karisik geldi|zor geldi|yapamadim|olmadi|emin degilim|takildim|\?\s*\?/;
const ATTEMPT = /[0-9]\s*[=+\-*/x×÷]|[=]|bence|buldum|sonucum|cevabim|cevap\s*:|soyle dusundum|denedim|hesapladim|cozdum/;
const QUESTION = /\?\s*$|^(nasil|neden|niye|ne |nedir|hangi|kac)/;

/**
 * The signal of a message, by fixed rules on its wording (the planner never decides this):
 * practice > confused > attempted > question > neutral.
 */
export function classifySignal(text: string, hasPlan: boolean): PlanSignal {
  if (!hasPlan) return "plan_start";
  const t = foldTurkish(text).replace(/\s+/g, " ").trim();
  if (PRACTICE.test(t)) return "asked_practice";
  if (CONFUSED.test(t)) return "student_confused";
  if (ATTEMPT.test(t) || t.length > 160) return "student_attempted";
  if (QUESTION.test(t)) return "new_question";
  return "neutral";
}

/** The pedagogical order plans follow after their first step. */
const ORDER: AgentStrategy[] = ["concept_review", "explanation", "source_guided", "scaffolded_hints", "socratic", "worked_example", "self_check"];

function openQuiz(evidence: RunEvidence) {
  return Boolean(evidence.quizzes?.some((q) => q.attemptsLeft === null || q.attemptsLeft > 0));
}

/**
 * A new plan: the rule-based recommendation first, then the next kinds of support in pedagogical
 * order, within the teacher's strategies. Source-guided only with matching sources, self-check only
 * with an open mini assessment, and only one of guided hints / guiding questions.
 */
export function createPlan(allowed: AgentStrategy[], evidence: RunEvidence, personaMethod: TeachingMethod): SessionPlan {
  const first = recommendStrategy(allowed, evidence, personaMethod).strategy;
  const usable = (s: AgentStrategy) =>
    allowed.includes(s) && (s !== "source_guided" || Boolean(evidence.sources?.length)) && (s !== "self_check" || openQuiz(evidence));
  const sequence: AgentStrategy[] = [first];
  for (const s of ORDER.slice(Math.max(0, ORDER.indexOf(first) + 1))) {
    if (sequence.length >= PLAN_LIMITS.maxSteps) break;
    if (!usable(s) || sequence.includes(s)) continue;
    if ((s === "socratic" && sequence.includes("scaffolded_hints")) || (s === "scaffolded_hints" && sequence.includes("socratic"))) continue;
    sequence.push(s);
  }
  return {
    steps: sequence.map((strategy, i) => ({ strategy, status: i === 0 ? "active" : "pending", setBy: "agent" })),
    current: 0,
    status: "active",
    adaptations: 0,
  };
}

function moveTo(plan: SessionPlan, index: number): SessionPlan {
  return {
    ...plan,
    current: index,
    // Skipped steps stay skipped (not allowed any more, or passed over by a practice request).
    steps: plan.steps.map((step, i) => ({
      ...step,
      status: i === index ? "active" : step.status === "skipped" ? "skipped" : i < index ? (step.status === "pending" ? "skipped" : "done") : "pending",
    })),
  };
}

/**
 * The plan after the student's next message. Confused → back to the previous kind of support (or
 * a prerequisite review in front); an attempt → the next step (not mastery: the record says so);
 * a practice request → the self-check step when a mini assessment is open; otherwise stay.
 * Bounded by PLAN_LIMITS.maxAdaptations per session.
 */
export function adaptPlan(plan: SessionPlan, signal: PlanSignal, allowed: AgentStrategy[], evidence: RunEvidence): { plan: SessionPlan; transition: PlanTransition } {
  // Steps the teacher no longer allows are skipped (a configuration change normally starts a new session).
  let next: SessionPlan = { ...plan, steps: plan.steps.map((s) => (allowed.includes(s.strategy) ? s : { ...s, status: "skipped" })) };
  if (!allowed.includes(next.steps[next.current]?.strategy)) {
    const fallbackIndex = next.steps.findIndex((s, i) => i > next.current && allowed.includes(s.strategy));
    if (fallbackIndex < 0) return { plan: createPlan(allowed, evidence, "socratic"), transition: "created" };
    next = { ...moveTo(next, fallbackIndex), corrected: false };
  }
  // The teacher's correction for this session wins over the next signal, once.
  if (next.corrected) return { plan: { ...next, corrected: false }, transition: "teacher_corrected" };
  if (next.adaptations >= PLAN_LIMITS.maxAdaptations) return { plan: next, transition: "stayed" };
  const bump = (p: SessionPlan, transition: PlanTransition) => ({ plan: { ...p, adaptations: p.adaptations + 1 }, transition });

  switch (signal) {
    case "asked_practice": {
      if (!allowed.includes("self_check") || !openQuiz(evidence)) return { plan: next, transition: "stayed" };
      let index = next.steps.findIndex((s) => s.strategy === "self_check");
      if (index < 0) {
        if (next.steps.length >= PLAN_LIMITS.maxSteps) next = { ...next, steps: next.steps.slice(0, PLAN_LIMITS.maxSteps - 1) };
        next = { ...next, steps: [...next.steps, { strategy: "self_check", status: "pending", setBy: "agent" }] };
        index = next.steps.length - 1;
      }
      if (index === next.current) return { plan: next, transition: "stayed" };
      return bump(moveTo(next, index), "jumped_to_practice");
    }
    case "student_confused": {
      const previous = next.steps.findLastIndex((s, i) => i < next.current && s.status !== "skipped");
      if (previous >= 0) return bump(moveTo(next, previous), "stepped_back");
      if (allowed.includes("concept_review") && !next.steps.some((s) => s.strategy === "concept_review") && next.steps.length < PLAN_LIMITS.maxSteps) {
        const withReview: SessionPlan = { ...next, steps: [{ strategy: "concept_review", status: "pending", setBy: "agent" }, ...next.steps] };
        return bump(moveTo(withReview, 0), "stepped_back");
      }
      return { plan: next, transition: "stayed" };
    }
    case "student_attempted": {
      const following = next.steps.findIndex((s, i) => i > next.current && s.status !== "skipped");
      if (following < 0) return { plan: { ...next, status: "completed" }, transition: "completed" };
      return bump(moveTo(next, following), "advanced");
    }
    default:
      return { plan: next, transition: "stayed" };
  }
}

/**
 * A teacher's correction for this session only: the current step becomes the teacher's strategy and
 * the next turn uses it. A paused or completed plan becomes active again.
 */
export function applyCorrection(plan: SessionPlan, strategy: AgentStrategy): SessionPlan {
  // The same strategy later in the plan is dropped, so the plan doesn't repeat it.
  const steps = plan.steps
    .map((s, i): PlanStep => (i === plan.current ? { strategy, status: "active", setBy: "teacher" } : s))
    .filter((s, i) => i <= plan.current || s.strategy !== strategy);
  return { ...plan, status: "active", corrected: true, steps };
}

export function currentStrategy(plan: SessionPlan): AgentStrategy {
  return plan.steps[plan.current].strategy;
}

/** Plan validity check for stored JSON (never trust it blindly). */
export function isSessionPlan(value: unknown): value is SessionPlan {
  const p = value as SessionPlan;
  return Boolean(
    p &&
      Array.isArray(p.steps) &&
      p.steps.length > 0 &&
      p.steps.length <= PLAN_LIMITS.maxSteps &&
      Number.isInteger(p.current) &&
      p.current >= 0 &&
      p.current < p.steps.length &&
      ["active", "paused", "completed"].includes(p.status) &&
      Number.isInteger(p.adaptations) &&
      p.steps.every((s) => (AGENT_STRATEGIES as readonly string[]).includes(s.strategy)),
  );
}
