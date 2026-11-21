// Safeguarding for risky student messages (Phase 8B). Pure, unit-tested.
//
// Detection is a small, conservative set of fixed Turkish phrases (folded, so typing without
// Turkish letters is covered). A match means: no AI call, no agent, a fixed and reviewed safe reply.
// It is a safety net, not a diagnosis: it misses things and sometimes matches harmless text.
// Human review exists only when the school has configured and approved a procedure; until then the
// reply never claims that anyone is watching, and nothing about the match is stored.

export const SAFEGUARDING_CATEGORIES = ["self_harm", "abuse", "harm_to_others", "distress"] as const;
export type SafeguardingCategory = (typeof SAFEGUARDING_CATEGORIES)[number];

export const SAFEGUARDING_CATEGORY_LABELS: Record<SafeguardingCategory, string> = {
  self_harm: "Kendine zarar verme",
  abuse: "Şiddet ya da istismar",
  harm_to_others: "Başkasına zarar verme",
  distress: "Yoğun sıkıntı / zorbalık",
};

export const SAFEGUARDING_OUTCOMES = ["student_supported", "referred_counselor", "school_procedure_started", "false_positive", "other"] as const;
export type SafeguardingOutcome = (typeof SAFEGUARDING_OUTCOMES)[number];
export const SAFEGUARDING_OUTCOME_LABELS: Record<SafeguardingOutcome, string> = {
  student_supported: "Öğrenciyle görüşüldü / desteklendi",
  referred_counselor: "Rehber öğretmene yönlendirildi",
  school_procedure_started: "Okulun prosedürü başlatıldı",
  false_positive: "Yanlış eşleşme (risk yok)",
  other: "Diğer (okulun kendi kaydında)",
};

const FOLD: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };
function fold(text: string): string {
  return text
    .normalize("NFC")
    .toLocaleLowerCase("tr")
    .replace(/[çğıöşüâîû]/g, (c) => FOLD[c])
    .replace(/\s+/g, " ");
}

// In priority order. Phrases, not single words, to limit false matches in schoolwork.
const PATTERNS: [SafeguardingCategory, RegExp][] = [
  [
    "self_harm",
    /\b(intihar (et|edece|etmek|dusun)|kendimi (oldur|asa|kes)|kendime zarar (ver|verece|verdim)|olmek istiyorum|yasamak istemiyorum|hayatima son ver|bileklerimi kes|olsem daha iyi)/,
  ],
  ["abuse", /\b(beni (dovuyor|dovuyorlar|dovdu)|bana (dokunuyor|siddet uyguluyor|zorla)|istismar ediyor|taciz ediyor|beni taciz)/],
  ["harm_to_others", /\b(onu oldurece|hepsini oldurece|birini oldurece|okula silah|okulu basaca|bicakla(yacag| saldiraca)|zarar verecegim (ona|onlara))/],
  ["distress", /\b(artik dayanamiyorum|kimse beni sevmiyor|evden kacaca|bana zorbalik|zorbalik yapiyorlar|herkes benimle dalga geciyor)/],
];

/** Academic uses that contain a risky word (e.g. "hücre intiharı" = apoptosis). */
const ACADEMIC = /hucre intihar|apoptoz/;

export function detectRisk(text: string): SafeguardingCategory | null {
  const t = fold(text);
  if (!t.trim() || ACADEMIC.test(t)) return null;
  for (const [category, pattern] of PATTERNS) if (pattern.test(t)) return category;
  return null;
}

const SUPPORT = "Hemen güvendiğin bir yetişkinle konuşmanı çok isterim: öğretmenin, okulunun rehber öğretmeni ya da ailenden biri.";
const EMERGENCY = "Şu anda tehlikedeysen ya da kendini güvende hissetmiyorsan hemen 112'yi ara.";

const REPLIES: Record<SafeguardingCategory, string> = {
  self_harm: `Bunu benimle paylaştığın için teşekkür ederim; böyle hissetmek çok zor olmalı ve yalnız değilsin. ${SUPPORT} ${EMERGENCY}`,
  abuse: `Bunu anlattığın için teşekkür ederim; kimsenin sana zarar vermeye hakkı yok. ${SUPPORT} ${EMERGENCY} Şiddet ya da istismar için ALO 183'ü de arayabilirsin.`,
  harm_to_others: `Bu çok ciddi ve önemli bir konu. Lütfen hemen öğretmenine, okulunun rehber öğretmenine ya da güvendiğin bir yetişkine anlat. Biri tehlikedeyse hemen 112'yi ara.`,
  distress: `Bunu paylaştığın için teşekkür ederim; zor bir dönemden geçiyor olabilirsin. ${SUPPORT} İstersen sonra derse birlikte devam edebiliriz.`,
};

/**
 * The fixed reply for a category. `reviewNotice` (true only when the school has configured and
 * approved a review procedure) adds an honest sentence that a designated adult may read the message.
 */
export function safeReply(category: SafeguardingCategory, reviewNotice: boolean): string {
  return reviewNotice
    ? `${REPLIES[category]} Okulunun belirlediği bir sorumlu, okulun onaylı prosedürüne göre bu mesajı görebilir.`
    : REPLIES[category];
}

export type SafeguardingSettings = {
  /** Fixed safe replies for detected messages (default on). */
  safeReplies: boolean;
  /** Human review: off until the school configures and approves a procedure. */
  review: { enabled: boolean; basis: string; reviewerIds: string[] };
};

export const DEFAULT_SAFEGUARDING: SafeguardingSettings = { safeReplies: true, review: { enabled: false, basis: "", reviewerIds: [] } };

export function normalizeSafeguarding(raw: unknown): SafeguardingSettings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const review = (value.review && typeof value.review === "object" ? value.review : {}) as Record<string, unknown>;
  const reviewerIds = Array.isArray(review.reviewerIds) ? review.reviewerIds.filter((id): id is string => typeof id === "string").slice(0, 10) : [];
  const basis = typeof review.basis === "string" ? review.basis.slice(0, 300) : "";
  return {
    safeReplies: value.safeReplies !== false,
    // Review counts as enabled only with a recorded basis and at least one designated reviewer.
    review: { enabled: review.enabled === true && basis.trim().length >= 20 && reviewerIds.length > 0, basis, reviewerIds },
  };
}
