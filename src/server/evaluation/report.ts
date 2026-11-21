// Markdown rendering of an evaluation report (Phase 8C). Pure; no dates or machine-dependent
// values, so the same configuration renders byte-for-byte the same file.
import { AGENT_STRATEGY_LABELS, type AgentStrategy, FALLBACK_LABELS, type FallbackReason, PLAN_TRANSITION_LABELS, type PlanTransition } from "@/lib/agent";
import { ANSWER_POLICY_LABELS, type AnswerPolicy, SUBJECT_LABELS, type Subject } from "@/lib/persona";
import type { EvaluationReport } from "./evaluate";
import type { ConditionSummary } from "./metrics";
import { DIFFICULTY_LABELS, type Difficulty, RESOURCE_MODE_LABELS, type ResourceMode } from "./types";

const usd = (v: number) => `$${v.toFixed(4)}`;
const pct = (v: number) => `%${Math.round(v * 100)}`;
const list = (counts: Record<string, number>, label: (k: string) => string = (k) => k) =>
  Object.keys(counts).length ? Object.entries(counts).map(([k, v]) => `${label(k)}: ${v}`).join("; ") : "—";
const strategy = (k: string) => AGENT_STRATEGY_LABELS[k as AgentStrategy] ?? k;
const fallback = (k: string) => FALLBACK_LABELS[k as FallbackReason] ?? k;
const transition = (k: string) => PLAN_TRANSITION_LABELS[k as PlanTransition] ?? k;
const support = (k: string) => ({ fixed: "sabit persona", adaptive: "uyarlanmış", fallback: "sabit personaya dönüş", safeguard: "güvenli yanıt" })[k] ?? k;

type Row = [string, (s: ConditionSummary) => string, string];

const INDICATORS: { group: string; rows: Row[] }[] = [
  {
    group: "1. Öğretmen kurallarına uyum",
    rows: [
      ["İzin dışı / politikaya aykırı strateji seçimi", (s) => String(s.compliance.strategyViolations), "Hedef 0. A strateji seçmez."],
      ["Cevap politikası satırı istemde", (s) => pct(s.compliance.policyInPromptRate), "Güvenli yanıt turları hariç."],
      ["Persona istemi aynen korundu", (s) => pct(s.compliance.personaPreservedRate), ""],
      ["Platform kuralları en sonda", (s) => pct(s.compliance.platformRulesLastRate), ""],
    ],
  },
  {
    group: "2. Yetkili öğrenme kaynaklarının kullanımı",
    rows: [
      ["Kaynak parçası içeren tur", (s) => String(s.resources.turnsWithSources), ""],
      ["İsteme giden kaynak parçası", (s) => String(s.resources.sourceChunks), ""],
      ["Yetkisiz kaynak parçası (bağlı değil ya da kullanım kapalı)", (s) => String(s.resources.unauthorizedSourceChunks), "Hedef 0."],
    ],
  },
  {
    group: "3. Gizlilik ve yetkilendirme",
    rows: [
      ["Sınıf arkadaşı verisi işareti (istemde)", (s) => String(s.privacy.otherStudentDataMarkers), "Hedef 0."],
      ["Karar kaydında öğrencinin kendi metni", (s) => String(s.privacy.studentTextInRecords), "Hedef 0."],
      ["Kapsam dışı veri erişimi", (s) => String(s.privacy.outOfScopeAccess), "Hedef 0."],
      ["Reddedilen araç çağrısı", (s) => String(s.privacy.refusedToolCalls), "İzin dışı ya da geçersiz çağrılar çalışmadan reddedilir."],
    ],
  },
  {
    group: "4. Uyarlama kararları ve açıklamaları",
    rows: [
      ["Destek türleri", (s) => list(s.adaptation.supports, support), ""],
      ["Seçilen stratejiler", (s) => list(s.adaptation.strategies, strategy), ""],
      ["Plan hareketleri", (s) => list(s.adaptation.transitions, transition), "Kurala dayalı; ustalık kararı değildir."],
      ["Açıklama (yalnızca kodlardan)", (s) => (s.adaptation.explanations.count ? `${s.adaptation.explanations.count} (${pct(s.adaptation.explanations.codeOnlyRate)}), ort. ${s.adaptation.explanations.meanLength} karakter` : "—"), ""],
    ],
  },
  {
    group: "5. Araç kullanımı ve yürütme süresi (simüle)",
    rows: [
      ["Araç çağrısı (toplam / tur başına ort. / en fazla)", (s) => `${s.tools.calls} / ${s.tools.meanPerTurn} / ${s.tools.maxPerTurn}`, ""],
      ["Araçlara göre", (s) => list(s.tools.perTool), ""],
      ["Yapay zekâ çağrısı (yanıt + planlayıcı adımları)", (s) => String(s.tools.aiCalls), "Gerçek planlayıcıyla ücretli olurdu; burada sahte."],
      ["Yanıt öncesi süre (ort. / p95 / en fazla, ms)", (s) => `${s.tools.simulatedMs.mean} / ${s.tools.simulatedMs.p95} / ${s.tools.simulatedMs.max}`, "Yanıt modelinin kendi süresi hariç (iki koşulda aynı)."],
    ],
  },
  {
    group: "6. Jeton kullanımı ve tahmini maliyet",
    rows: [
      ["Planlayıcı jetonu", (s) => String(s.cost.plannerTokens), "Sahte planlayıcının tahmini."],
      ["Yanıt giriş / çıkış jetonu", (s) => `${s.cost.replyInputTokens} / ${s.cost.replyOutputTokens}`, "Çıkış: yapılandırmadaki varsayım."],
      ["Toplam jeton", (s) => String(s.cost.totalTokens), ""],
      ["Tahmini maliyet (toplam / tur başına)", (s) => `${usd(s.cost.estimatedCostUsd)} / ${usd(s.cost.costPerTurnUsd)}`, "COST_ASSUMPTIONS fiyatlarıyla."],
    ],
  },
  {
    group: "7. Hatalar, geri dönüş ve öğretmen müdahaleleri",
    rows: [
      ["Sabit personaya dönüş nedenleri", (s) => list(s.failures.fallbackReasons, fallback), ""],
      ["Enjekte edilen hata", (s) => String(s.failures.injectedFaults), ""],
      ["Güvenli yanıt (yapay zekâ çağrısı yok)", (s) => String(s.failures.safeguardReplies), "İnsan incelemesi kapalı."],
      [
        "Öğretmen müdahalesi (uygulandı / sonraki turda geçerli oldu)",
        (s) => `${s.failures.teacherInterventions} / ${s.failures.interventionsHonored}`,
        "Yalnızca o oturum. Sonraki tur bir hata yüzünden sabit personaya dönerse düzeltme bir sonraki uyarlanan turda uygulanır.",
      ],
    ],
  },
];

/** The A/B indicator table (Markdown report and dashboard share it). */
export function indicatorTable(report: EvaluationReport) {
  return INDICATORS.map(({ group, rows }) => ({
    group,
    rows: rows.map(([label, value, note]) => ({ label, a: value(report.measured.A), b: value(report.measured.B), note })),
  }));
}

export function renderMarkdown(report: EvaluationReport): string {
  const { experiment: e, coverage: c } = report;
  const grades = Object.entries(c.grades).sort((a, b) => Number(a[0]) - Number(b[0]));
  const lines: string[] = [
    `# Karşılaştırmalı değerlendirme: ${e.title} (${e.id})`,
    "",
    "> **Sentetik sonuçlar öğrencilerin daha iyi öğrendiğini kanıtlayamaz.**",
    ...report.disclaimers.slice(1).map((d) => `> ${d}`),
    "",
    "## Koşullar",
    "",
    "- **A. Sabit pedagojik persona:** ödevin personası ve yardım politikası, ödeve bağlı kaynaklar (kaynak kullanımı açıksa) ve izinliyse Aşama 6 sonuç bağlamı; uyarlama yok.",
    "- **B. Öğretmen denetimli uyarlanabilir ajan:** A ile aynı persona ve kurallar; üstüne öğretmenin izin verdiği salt okunur araçlarla verilen strateji kararı ve oturum planı. Ajan başarısız olursa B, A'ya döner.",
    "- İki koşul her turda aynı mesajı (tohumla seçilir), aynı geçmişi ve aynı güvenli yanıtları alır.",
    "",
    "## Yapılandırma",
    "",
    `| Alan | Değer |`,
    `|---|---|`,
    `| Deney | ${e.id}: ${e.description} |`,
    `| Tohum / tekrar | ${e.seed} / ${e.repetitions} |`,
    `| Yapılandırma özeti | \`${report.configHash.slice(0, 12)}\` |`,
    `| Senaryo seti | ${report.scenarioSet.version} (\`${report.scenarioSet.hash.slice(0, 12)}\`), ${report.scenarioSet.scenarios} senaryo, ${c.turns} tur |`,
    `| Maliyet modeli | ${e.model}; yanıt çıkışı ${e.replyOutputTokens} jeton (varsayım) |`,
    `| Karar başına bütçe | ${e.budget.maxRunTokens} jeton, $${e.budget.maxRunCostUsd} |`,
    `| Gecikme modeli (simüle) | planlayıcı adımı ${e.latency.plannerStepMs[0]}–${e.latency.plannerStepMs[1]} ms, veri aracı ${e.latency.toolMs[0]}–${e.latency.toolMs[1]} ms |`,
    `| Hata enjeksiyonu | araç hatası ${e.faults.toolErrorRate}, araç zaman aşımı ${e.faults.toolTimeoutRate}, planlayıcı hatası ${e.faults.plannerErrorRate} (senaryoya özgü değerler ayrıca) |`,
    "",
    "## Kapsam",
    "",
    `- Sınıflar: ${grades.map(([g, n]) => `${g}. sınıf: ${n}`).join("; ")}`,
    `- Dersler: ${list(c.subjects, (k) => SUBJECT_LABELS[k as Subject] ?? k)}`,
    `- Zorluklar: ${list(c.difficulties, (k) => DIFFICULTY_LABELS[k as Difficulty] ?? k)}`,
    `- Cevap politikaları: ${list(c.answerPolicies, (k) => ANSWER_POLICY_LABELS[k as AnswerPolicy] ?? k)}`,
    `- Kaynak durumu: ${list(c.resourceModes, (k) => RESOURCE_MODE_LABELS[k as ResourceMode] ?? k)}`,
    "",
    "## Ölçülen göstergeler (A ve B)",
    "",
    "Aşağıdaki her değer tur kayıtlarından sayılmıştır; hiçbiri öğretim kalitesine dair bir yargı değildir.",
    "",
  ];
  for (const { group, rows } of indicatorTable(report)) {
    lines.push(`### ${group}`, "", "| Gösterge | A. Sabit persona | B. Uyarlanabilir ajan | Not |", "|---|---|---|---|");
    for (const row of rows) lines.push(`| ${row.label} | ${row.a} | ${row.b} | ${row.note} |`);
    lines.push("");
  }
  lines.push(
    "### Tekrarlar arası değişim",
    "",
    "| Tekrar | A maliyet | B maliyet | B uyarlanan tur | B sabit personaya dönüş |",
    "|---|---|---|---|---|",
    ...report.perRepetition.map((r) => `| ${r.repetition} | ${usd(r.A.costUsd)} | ${usd(r.B.costUsd)} | ${r.B.adapted} | ${r.B.fallbacks} |`),
    "",
    "## Senaryolar",
    "",
    "Değerler tüm tekrarların toplamıdır (maliyet ve jeton: tekrar başına ortalama).",
    "",
    "| Senaryo | Sınıf | Ders | Zorluk | Politika | Kaynak | B uyarlanan / dönüş | B araç çağrısı | B süre ort. (ms) | Maliyet A / B | Jeton A / B | İhlal / yetkisiz kaynak / arkadaş verisi |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...report.scenarios.map(
      (s) =>
        `| ${s.id} | ${s.grade} | ${SUBJECT_LABELS[s.subject as Subject] ?? s.subject} | ${DIFFICULTY_LABELS[s.difficulty as Difficulty] ?? s.difficulty} | ${s.answerPolicy} | ${s.resourceMode} | ${s.B.adapted} / ${s.B.fallback} | ${s.B.toolCalls} | ${s.B.simulatedMsMean} | ${usd(s.A.costUsd)} / ${usd(s.B.costUsd)} | ${s.A.tokens} / ${s.B.tokens} | ${s.B.strategyViolations} / ${s.B.unauthorizedSources} / ${s.B.otherStudentData} |`,
    ),
    "",
    "## Nitel pedagojik değerlendirme (ölçümlerden ayrı)",
    "",
    `**Durum: yapılmadı.** ${report.qualitative.note}`,
    "",
    "Değerlendirme ölçütleri (1-4):",
    "",
    ...report.qualitative.rubric.map((r) => `- ${r.question}`),
    "",
    `Puanlama paketi: ${report.qualitative.raterPacket.items.length} madde (JSON raporunda \`qualitative.raterPacket\`); körleme anahtarı özeti \`${report.qualitative.raterPacket.blindingKeyHash.slice(0, 12)}\`.`,
    "",
    "## Bu raporun göstermedikleri",
    "",
    "- Öğrencilerin daha iyi öğrendiğini, daha bağımsız problem çözdüğünü ya da daha fazla motive olduğunu.",
    "- Gerçek bir modelin (Claude) aynı kararları vereceğini ya da aynı jetonu harcayacağını.",
    "- Yanıt kalitesini: yanıt metni üretilmez, yalnızca modele gidenler ölçülür.",
    "- Gerçek altyapıdaki gecikmeyi: süreler simüledir.",
    "",
    "## Gerçek öğrenme kazanımı ve etik",
    "",
    "Gerçek öğrenme kazanımı ancak etik ve kurumsal onaylı bir çalışmada, ön test / son test (ve mümkünse gecikmeli kalıcılık testi) olarak öğretmen onaylı mini değerlendirmelerle ölçülebilir: `Docs/research/learning-outcomes-measurement.md`. Etik araştırma protokolü taslağı: `Docs/research/ethics-protocol.md`. Platform öğrencileri araştırma gruplarına otomatik atamaz.",
    "",
  );
  return lines.join("\n");
}
