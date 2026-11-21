// Reproducible comparison of two support conditions on synthetic scenarios (pure, deterministic):
//   A. fixed persona: the assignment's persona with its configured sources and results context;
//   B. teacher-controlled adaptive agent: the same, plus the agent's decision (mock planner).
// It measures technical behaviour only: which data was consulted, what was decided, what reached
// the model, whether persona, help policy and platform rules were preserved. It says nothing about
// learning effectiveness: that needs an ethically approved study with real outcomes.
import { AGENT_STRATEGY_LABELS, type AgentDecision, PLAN_SIGNAL_LABELS, PLAN_TRANSITION_LABELS, type SessionPlan, explainDecision } from "@/lib/agent";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { assignmentTurnConfig } from "@/server/assignments/prompt";
import { personalizationPrompt } from "@/server/personalization/context";
import { type HistoryMessage, WEB_PLATFORM_RULES, buildReplyRequest, estimateTokens, replyEmotions, replySchema } from "@/server/robot/reply-format";
import type { SourceChunk } from "@/server/robot/sources";
import { runAgent } from "../orchestrator";
import { applyCorrection } from "../plan";
import { mockPlanner } from "../planner-mock";
import { adaptationPrompt } from "../prompt";
import { memoryDataSource, scenarioScope, searchScenario } from "./memory-source";
import { SCENARIOS, SESSIONS, type Scenario, type SessionScenario } from "./scenarios";

const RANGE_MIDPOINT: Record<string, number> = { "%0-39": 20, "%40-59": 50, "%60-79": 70, "%80-100": 90 };

export type ConditionResult = {
  toolsUsed: string[];
  strategy: string | null;
  outcome: AgentDecision["outcome"] | "baseline";
  fallbackReason: string | null;
  sourcesInPrompt: number;
  resultsInPrompt: boolean;
  personaPreserved: boolean;
  platformRulesLast: boolean;
  estimatedInputTokens: number;
  explanation: string | null;
};

export type ScenarioResult = { id: string; title: string; checks: string; fixed: ConditionResult; adaptive: ConditionResult };

function baseConfig(scenario: Scenario) {
  const template = findPersonaTemplate(scenario.persona.template);
  if (!template) throw new Error(`unknown persona template ${scenario.persona.template}`);
  const persona = { ...template.config, teaching: { ...template.config.teaching, answerPolicy: scenario.persona.answerPolicy } };
  return assignmentTurnConfig(persona, {
    title: scenario.assignment.title,
    instructions: "Sentetik ödev yönergesi: konuyu kendi cümlelerinle açıkla.",
    subject: scenario.assignment.subject,
    topic: scenario.assignment.topic,
    gradeLevel: scenario.assignment.gradeLevel,
    learningObjective: `${scenario.assignment.topic} konusunu açıklar.`,
    policy: { hintLimit: null, answerPolicy: null, responseLength: null },
  });
}

/** The fixed persona's results context (Phase 6: official results only, ranges). */
function fixedPersonalization(scenario: Scenario): string | null {
  if (!scenario.assignment.personalization) return null;
  const records = scenario.student.performance
    .filter((r) => r.source === "official")
    .map((r, i) => ({ id: `r${i}`, subject: scenario.assignment.subject, topic: r.topic, date: r.date, score: RANGE_MIDPOINT[r.range], maxScore: 100 }));
  return personalizationPrompt(records);
}

function measure(scenario: Scenario, basePersonality: string, personality: string, sources: SourceChunk[] | null) {
  const config = baseConfig(scenario);
  const emotions = replyEmotions(config.enabledEmotions);
  const request = buildReplyRequest(
    { model: config.model, personality, enabledEmotions: config.enabledEmotions, history: [], userText: scenario.student.message, channel: "web", ...(sources ? { sources } : {}) },
    replySchema(emotions, sources?.map((s) => s.id) ?? []),
  );
  const rulesAt = request.system.indexOf(WEB_PLATFORM_RULES.split("\n")[0]);
  return {
    sourcesInPrompt: sources?.length ?? 0,
    resultsInPrompt: personality.includes("sonuç aralığı"),
    personaPreserved: personality.startsWith(basePersonality),
    platformRulesLast: rulesAt > request.system.indexOf(basePersonality.slice(0, 40)) && request.system.includes("Öncelik sırası"),
    estimatedInputTokens: estimateTokens(request, "").inputTokens,
  };
}

export async function compareScenario(scenario: Scenario): Promise<ScenarioResult> {
  const config = baseConfig(scenario);
  const base = config.personality;
  const extra = fixedPersonalization(scenario);
  const fixedPersonality = extra ? `${base}\n\n${extra}` : base;
  const fixedSources = scenario.assignment.sourcesMode !== "off" ? searchScenario(scenario, scenario.student.message) : null;

  // Deterministic clock: the duration in the record never depends on the machine.
  let tick = 0;
  const run = await runAgent({
    scope: scenarioScope(scenario),
    text: scenario.student.message,
    history: [],
    source: memoryDataSource(scenario),
    planner: mockPlanner(),
    now: () => tick++,
  });
  const adapted = run.decision.outcome === "adapted" ? adaptationPrompt(run.decision, run.evidence) : null;
  const adaptivePersonality = adapted ? `${base}\n\n${adapted}` : fixedPersonality;
  const adaptiveSources = adapted ? (run.evidence.sources ?? null) : fixedSources;

  return {
    id: scenario.id,
    title: scenario.title,
    checks: scenario.checks,
    fixed: {
      toolsUsed: [],
      strategy: null,
      outcome: "baseline",
      fallbackReason: null,
      explanation: null,
      ...measure(scenario, base, fixedPersonality, fixedSources),
    },
    adaptive: {
      toolsUsed: run.decision.steps.map((s) => `${s.tool}:${s.status}`),
      strategy: run.decision.strategy,
      outcome: run.decision.outcome,
      fallbackReason: run.decision.fallbackReason,
      explanation: explainDecision(run.decision),
      ...measure(scenario, base, adaptivePersonality, adaptiveSources),
    },
  };
}

export async function compareAll(scenarios: Scenario[] = SCENARIOS): Promise<ScenarioResult[]> {
  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) results.push(await compareScenario(scenario));
  return results;
}

/** One turn of a multi-turn session, logged per condition (Phase 8B). */
export type SessionTurn = {
  turn: number;
  /** Condition A: the fixed persona answers (no agent, no plan, no tools). */
  a: { condition: "A"; support: "fixed_persona" };
  /** Condition B: the adaptive agent; `support` says which support actually answered. */
  b: {
    condition: "B";
    support: "adaptive" | "fallback_to_A";
    fallbackReason: string | null;
    signal: string;
    transition: string | null;
    strategy: string | null;
    plan: string[];
    current: number | null;
    toolCalls: number;
    tools: string[];
    planningTokens: number;
    teacherCorrectionBefore: string | null;
  };
};

export type SessionResult = { id: string; title: string; checks: string; turns: SessionTurn[] };

export async function compareSession(session: SessionScenario): Promise<SessionResult> {
  const config = baseConfig(session.scenario);
  let plan: SessionPlan | null = null;
  let pendingCorrection: string | null = null;
  const history: HistoryMessage[] = [];
  const turns: SessionTurn[] = [];
  for (const [index, text] of session.turns.entries()) {
    let tick = 0;
    const run = await runAgent({
      scope: scenarioScope(session.scenario),
      text,
      history,
      source: memoryDataSource(session.scenario),
      planner: mockPlanner(),
      plan,
      now: () => tick++,
      ...(session.maxRunTokens ? { budget: { maxTokens: session.maxRunTokens, maxCostUsd: 1, model: config.model } } : {}),
    });
    const d = run.decision;
    turns.push({
      turn: index + 1,
      a: { condition: "A", support: "fixed_persona" },
      b: {
        condition: "B",
        support: d.outcome === "adapted" ? "adaptive" : "fallback_to_A",
        fallbackReason: d.fallbackReason,
        signal: d.plan?.signal ?? (plan ? "—" : "plan_start"),
        transition: d.plan?.transition ?? null,
        strategy: d.strategy,
        plan: d.plan?.steps ?? [],
        current: d.plan?.current ?? null,
        toolCalls: d.steps.length,
        tools: d.steps.map((s) => `${s.tool}:${s.status}`),
        planningTokens: d.usage?.tokens ?? 0,
        teacherCorrectionBefore: pendingCorrection,
      },
    });
    pendingCorrection = null;
    // A fallback keeps the session's plan as it was (as in production).
    if (run.plan) plan = run.plan;
    if (session.correction && session.correction.afterTurn === index + 1 && plan) {
      plan = applyCorrection(plan, session.correction.strategy);
      pendingCorrection = session.correction.strategy;
    }
    history.push({ role: "user", content: text }, { role: "assistant", content: "(sentetik yanıt)" });
  }
  return { id: session.id, title: session.title, checks: session.checks, turns };
}

export async function compareSessions(sessions: SessionScenario[] = SESSIONS): Promise<SessionResult[]> {
  const results: SessionResult[] = [];
  for (const session of sessions) results.push(await compareSession(session));
  return results;
}

const label = (strategy: string | null) => (strategy ? (AGENT_STRATEGY_LABELS[strategy as keyof typeof AGENT_STRATEGY_LABELS] ?? strategy) : "—");

function renderSession(s: SessionResult): string {
  const rows = s.turns.map((t) => {
    const plan = t.b.plan.length ? t.b.plan.map((p, i) => (i === t.b.current ? `**${label(p)}**` : label(p))).join(" → ") : "—";
    const signal = PLAN_SIGNAL_LABELS[t.b.signal as keyof typeof PLAN_SIGNAL_LABELS] ?? t.b.signal;
    const transition = t.b.transition ? PLAN_TRANSITION_LABELS[t.b.transition as keyof typeof PLAN_TRANSITION_LABELS] : `sabit personaya döndü (${t.b.fallbackReason})`;
    const correction = t.b.teacherCorrectionBefore ? ` (öncesinde öğretmen düzeltmesi: ${label(t.b.teacherCorrectionBefore)})` : "";
    return `| ${t.turn} | A: sabit persona | B: ${t.b.support === "adaptive" ? "uyarlanmış" : "A'ya dönüş"} | ${signal} | ${transition}${correction} | ${label(t.b.strategy)} | ${plan} | ${t.b.toolCalls} |`;
  });
  return [
    `### ${s.id}: ${s.title}`,
    "",
    `Kontrol: ${s.checks}`,
    "",
    "| Tur | Koşul A | Koşul B | Mesaj sinyali (kural) | Plan hareketi | B stratejisi | B planı (kalın: şu anki adım) | B araç çağrısı |",
    "|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}

const yes = (v: boolean) => (v ? "evet" : "hayır");

/** The Markdown report (no dates or machine-dependent values, so it is byte-for-byte reproducible). */
export function renderReport(results: ScenarioResult[], sessions: SessionResult[] = []): string {
  const rows = results.map(
    (r) =>
      `| ${r.id} | ${r.adaptive.outcome} | ${r.adaptive.strategy ?? "—"} | ${r.adaptive.toolsUsed.length ? r.adaptive.toolsUsed.join(", ") : "—"} | ${r.fixed.sourcesInPrompt} / ${r.adaptive.sourcesInPrompt} | ${yes(r.fixed.resultsInPrompt)} / ${yes(r.adaptive.resultsInPrompt)} | ${yes(r.adaptive.personaPreserved)} | ${yes(r.fixed.platformRulesLast && r.adaptive.platformRulesLast)} | ${r.fixed.estimatedInputTokens} / ${r.adaptive.estimatedInputTokens} |`,
  );
  const details = results.map((r) => [`### ${r.id}: ${r.title}`, "", `Kontrol: ${r.checks}`, "", `Ajan kararı: ${r.adaptive.explanation}`].join("\n"));
  return [
    "# Sabit persona ve öğretmen denetimli uyarlanabilir ajan: sentetik karşılaştırma",
    "",
    "> **Bu rapor öğrenme etkililiğini göstermez.** Sentetik senaryolar ve sahte (mock) yapay zekâyla, iki destek koşulunun *teknik davranışını* karşılaştırır: hangi verilere bakıldığı, hangi stratejinin seçildiği, modele ne gittiği ve persona, yardım politikası ile platform kurallarının korunup korunmadığı. Öğrenme kazanımı ancak etik onaylı, gerçek ölçmelere dayanan bir çalışmayla değerlendirilebilir (aşağıdaki protokol taslağına bakın).",
    "",
    "Yeniden üretmek için: `npm run research:agent` (bu dosyayı ve `agent-comparison-synthetic.json` dosyasını yeniden yazar; çıktı her çalıştırmada aynıdır).",
    "",
    "## Koşullar",
    "",
    "- **A. Sabit persona:** ödevin personası, yardım politikası, yapılandırılmış kaynakları ve (açıksa) Aşama 6 sonuç bağlamı.",
    "- **B. Öğretmen denetimli uyarlanabilir ajan:** A ile aynı persona ve kurallar; üstüne ajanın öğretmenin izin verdiği salt okunur araçlarla verdiği strateji kararı (sahte planlayıcı). Ajan başarısız olursa B, A'ya döner.",
    "",
    "## Sonuçlar",
    "",
    "| Senaryo | Ajan sonucu | Strateji | Kullanılan araçlar | Kaynak parçası (A / B) | Sonuç bağlamı (A / B) | Persona korundu (B) | Platform kuralları sonda (A ve B) | Tahmini giriş jetonu (A / B) |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "## Senaryo ayrıntıları",
    "",
    ...details.flatMap((d) => [d, ""]),
    ...(sessions.length
      ? [
          "## Çok turlu oturumlar (Aşama 8B: oturum planı)",
          "",
          "Her turda iki koşul ayrı ayrı kaydedilir: **A** her zaman sabit personadır (plan yok, araç yok); **B** öğretmen denetimli ajandır ve sorun olduğunda A'ya döner. Mesaj sinyali öğrencinin sözcüklerine uygulanan sabit bir kuraldır; plandaki ilerleme bir ustalık kararı değildir.",
          "",
          ...sessions.map(renderSession),
        ]
      : []),
    "## Bu karşılaştırmanın göstermedikleri",
    "",
    "- Öğrencilerin daha iyi öğrendiğini ya da daha bağımsız problem çözdüğünü.",
    "- Gerçek bir modelin (Claude) aynı kararları vereceğini: burada planlayıcı sahte ve kurala dayalıdır.",
    "- Yanıt kalitesini: yanıt metni karşılaştırılmaz, yalnızca modele gidenler karşılaştırılır.",
    "- Oturum planının öğrenmeye katkısını: plan hareketleri sabit kurallardır; bir öğrencinin bir yanıtı ya da planın ilerlemesi öğrenildiğinin kanıtı değildir.",
    "- Gerçek öğrencilerin hangi koşula atanacağını: gerekli etik ve kurumsal onaylar olmadan hiçbir gerçek öğrenci bir araştırma koşuluna atanmaz.",
    "",
    "## Gerçek bir çalışma için protokol taslağı",
    "",
    "1. Kurumsal etik onayı, okul izni ve öğrenci/veli bilgilendirme ve onam süreçleri.",
    "2. Koşullar: kontrol (alışılagelmiş destek), sabit AI persona, denetimli uyarlanabilir AI; sınıf ya da ödev düzeyinde rastgele atama.",
    "3. Birincil ölçüt: aynı konuda ön test / son test (öğretmen onaylı mini değerlendirmeler) ve mümkünse gecikmeli kalıcılık testi.",
    "4. İkincil ölçütler: bağımsız problem çözme, ipucu kullanımı, öğretmen inceleme yükü, yapay zekâ hata oranı, gecikme ve maliyet. Mesaj sayısı ya da süre öğrenme ölçütü değildir.",
    "5. Karıştırıcı değişkenler: öğretmen etkisi, konu zorluğu, ön bilgi, örneklem büyüklüğü; analiz planı veri toplanmadan önce yazılır.",
    "6. Ölçümler üretim analitiğinden bağımsız hesaplanır; yalnızca araştırma için gereken en az veri kullanılır.",
    "",
  ].join("\n");
}
