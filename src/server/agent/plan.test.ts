import { describe, expect, it } from "vitest";
import { type AgentStrategy, PLAN_LIMITS, PLAN_SIGNAL_LABELS, type SessionPlan, explainDecision, explainReview } from "@/lib/agent";
import { adaptPlan, applyCorrection, classifySignal, createPlan, currentStrategy, isSessionPlan } from "./plan";
import type { RunEvidence } from "./types";

const ALL: AgentStrategy[] = ["concept_review", "explanation", "source_guided", "scaffolded_hints", "socratic", "worked_example", "self_check"];
const low: RunEvidence = { askedPractice: false, performance: [{ source: "official", topic: "Kırılma", date: "2026-11-02", range: "%40-59" }] };
const openQuiz = { title: "Kırılma mini değerlendirmesi", topic: "Kırılma", linkedToAssignment: true, attemptsLeft: 1 };
const withQuiz: RunEvidence = { ...low, quizzes: [openQuiz] };
const strategies = (plan: SessionPlan) => plan.steps.map((s) => s.strategy);

describe("message signals (fixed rules, never the planner)", () => {
  it("classifies by priority: practice > confused > attempted > question > neutral", () => {
    expect(classifySignal("anlamadım", false)).toBe("plan_start");
    expect(classifySignal("Kendimi denemek istiyorum, anlamadım", true)).toBe("asked_practice");
    expect(classifySignal("Hâlâ anlamadim, kafam karisti", true)).toBe("student_confused");
    expect(classifySignal("Bence n = c / v", true)).toBe("student_attempted");
    expect(classifySignal("3/2 = 1,5 buldum", true)).toBe("student_attempted");
    expect(classifySignal("Snell yasası ne söylüyor?", true)).toBe("new_question");
    expect(classifySignal("tamam", true)).toBe("neutral");
  });

  it("an attempt is never labelled as mastery", () => {
    expect(PLAN_SIGNAL_LABELS.student_attempted).toContain("ustalık kanıtı sayılmaz");
  });
});

describe("creating a session plan", () => {
  it("sequences review → explanation → hints → worked example → mini assessment within the teacher's strategies", () => {
    const plan = createPlan(["concept_review", "explanation", "scaffolded_hints", "worked_example", "self_check"], withQuiz, "socratic");
    expect(strategies(plan)).toEqual(["concept_review", "explanation", "scaffolded_hints", "worked_example", "self_check"]);
    expect(plan).toMatchObject({ current: 0, status: "active", adaptations: 0 });
    expect(plan.steps.map((s) => s.status)).toEqual(["active", "pending", "pending", "pending", "pending"]);
    expect(plan.steps.every((s) => s.setBy === "agent")).toBe(true);
  });

  it("uses sources only when found, a mini assessment only when one is open, and one of hints/questions", () => {
    const plan = createPlan(ALL, low, "socratic");
    expect(strategies(plan)).not.toContain("source_guided");
    expect(strategies(plan)).not.toContain("self_check");
    expect(strategies(plan).filter((s) => s === "socratic" || s === "scaffolded_hints")).toHaveLength(1);
    expect(plan.steps.length).toBeLessThanOrEqual(PLAN_LIMITS.maxSteps);
    const closed = createPlan(ALL, { ...low, quizzes: [{ ...openQuiz, attemptsLeft: 0 }] }, "socratic");
    expect(strategies(closed)).not.toContain("self_check");
  });

  it("never contains a strategy the teacher didn't allow", () => {
    const plan = createPlan(["socratic"], withQuiz, "socratic");
    expect(strategies(plan)).toEqual(["socratic"]);
  });
});

describe("adapting the plan after the next message", () => {
  const allowed: AgentStrategy[] = ["concept_review", "explanation", "scaffolded_hints", "worked_example", "self_check"];
  const start = () => createPlan(allowed, withQuiz, "socratic");

  it("advances on an attempt, steps back on confusion, jumps to practice on request", () => {
    const advanced = adaptPlan(start(), "student_attempted", allowed, withQuiz);
    expect(advanced.transition).toBe("advanced");
    expect(currentStrategy(advanced.plan)).toBe("explanation");
    expect(advanced.plan.steps[0].status).toBe("done");

    const back = adaptPlan(advanced.plan, "student_confused", allowed, withQuiz);
    expect(back.transition).toBe("stepped_back");
    expect(currentStrategy(back.plan)).toBe("concept_review");

    const practice = adaptPlan(advanced.plan, "asked_practice", allowed, withQuiz);
    expect(practice.transition).toBe("jumped_to_practice");
    expect(currentStrategy(practice.plan)).toBe("self_check");
    expect(practice.plan.steps.filter((s) => s.status === "skipped").length).toBeGreaterThan(0);
  });

  it("stays without an open mini assessment, on a neutral message and a new question", () => {
    expect(adaptPlan(start(), "asked_practice", allowed, low).transition).toBe("stayed");
    expect(adaptPlan(start(), "neutral", allowed, withQuiz).transition).toBe("stayed");
    expect(adaptPlan(start(), "new_question", allowed, withQuiz).transition).toBe("stayed");
  });

  it("puts a prerequisite review in front when confused at the first step", () => {
    const plan = createPlan(["concept_review", "socratic"], { askedPractice: false }, "socratic");
    expect(strategies(plan)).toEqual(["socratic"]);
    const back = adaptPlan(plan, "student_confused", ["concept_review", "socratic"], { askedPractice: false });
    expect(back.transition).toBe("stepped_back");
    expect(strategies(back.plan)).toEqual(["concept_review", "socratic"]);
    expect(currentStrategy(back.plan)).toBe("concept_review");
  });

  it("completes at the end and keeps the last support (never a mastery verdict)", () => {
    let plan = start();
    for (let i = 0; i < plan.steps.length - 1; i++) plan = adaptPlan(plan, "student_attempted", allowed, withQuiz).plan;
    const end = adaptPlan(plan, "student_attempted", allowed, withQuiz);
    expect(end.transition).toBe("completed");
    expect(end.plan.status).toBe("completed");
    expect(currentStrategy(end.plan)).toBe("self_check");
    expect(JSON.stringify(end.plan)).not.toMatch(/mastery|level|score|label/i);
  });

  it("is bounded per session", () => {
    let plan = start();
    for (let i = 0; i < PLAN_LIMITS.maxAdaptations + 5; i++) plan = adaptPlan(plan, i % 2 ? "student_confused" : "student_attempted", allowed, withQuiz).plan;
    expect(plan.adaptations).toBe(PLAN_LIMITS.maxAdaptations);
    expect(adaptPlan(plan, "student_attempted", allowed, withQuiz).transition).toBe("stayed");
  });

  it("skips steps the teacher no longer allows", () => {
    const next = adaptPlan(start(), "neutral", ["explanation", "scaffolded_hints"], withQuiz);
    expect(currentStrategy(next.plan)).toBe("explanation");
    expect(next.plan.steps.filter((s) => s.status === "skipped").map((s) => s.strategy)).toEqual(["concept_review", "worked_example", "self_check"]);
  });
});

describe("teacher corrections (this session only)", () => {
  const allowed: AgentStrategy[] = ["concept_review", "explanation", "scaffolded_hints", "worked_example", "self_check"];

  it("sets the current step, wins once over the next signal, then rules continue", () => {
    const plan = adaptPlan(createPlan(allowed, withQuiz, "socratic"), "student_attempted", allowed, withQuiz).plan;
    const corrected = applyCorrection(plan, "worked_example");
    expect(corrected.corrected).toBe(true);
    expect(corrected.steps[corrected.current]).toEqual({ strategy: "worked_example", status: "active", setBy: "teacher" });
    expect(strategies(corrected).filter((s) => s === "worked_example")).toHaveLength(1);

    const next = adaptPlan(corrected, "student_confused", allowed, withQuiz);
    expect(next.transition).toBe("teacher_corrected");
    expect(currentStrategy(next.plan)).toBe("worked_example");
    expect(next.plan.corrected).toBe(false);
    expect(adaptPlan(next.plan, "student_attempted", allowed, withQuiz).transition).toBe("advanced");
  });

  it("reactivates a paused plan, and a correction that is no longer allowed is not applied", () => {
    const plan = createPlan(allowed, withQuiz, "socratic");
    expect(applyCorrection({ ...plan, status: "paused" }, "explanation").status).toBe("active");
    const stale = adaptPlan(applyCorrection(plan, "worked_example"), "neutral", ["concept_review", "explanation"], withQuiz);
    expect(stale.transition).not.toBe("teacher_corrected");
  });

  it("explains reviews without changing any setting", () => {
    expect(explainReview({ verdict: "corrected", correctedStrategy: "worked_example" })).toMatch(/Benzer çözümlü örnek.*Yalnızca bu oturum etkilenir.*yeniden eğitilmez/);
    expect(explainReview({ verdict: "rejected", correctedStrategy: null })).toContain("sabit persona");
    expect(explainReview({ verdict: "approved", correctedStrategy: null })).toContain("Hiçbir ayar değişmedi");
  });
});

describe("stored plans and explanations", () => {
  it("validates stored JSON", () => {
    const plan = createPlan(["socratic"], { askedPractice: false }, "socratic");
    expect(isSessionPlan(plan)).toBe(true);
    expect(isSessionPlan({ ...plan, current: 3 })).toBe(false);
    expect(isSessionPlan({ ...plan, steps: [{ strategy: "grades_update", status: "active", setBy: "agent" }] })).toBe(false);
    expect(isSessionPlan({ ...plan, status: "mastered" })).toBe(false);
    expect(isSessionPlan(null)).toBe(false);
  });

  it("explains the plan in the decision record from codes only", () => {
    const text = explainDecision({
      outcome: "adapted",
      fallbackReason: null,
      strategy: "explanation",
      rationale: ["session_plan"],
      steps: [],
      plan: { steps: ["concept_review", "explanation", "self_check"], current: 1, transition: "advanced", signal: "student_attempted" },
    });
    expect(text).toContain("oturum planının sıradaki adımı");
    expect(text).toContain("Oturum planı: 1) Önkoşul kavram tekrarı → 2) Kısa kavram açıklaması → 3)");
    expect(text).toContain("şu an 2. adım (plan bir adım ilerledi;");
    expect(text).toContain("ustalık kanıtı sayılmaz");
  });
});
