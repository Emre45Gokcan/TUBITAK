// Text handling for learning resources: normalising extracted text, splitting it into chunks,
// search words and excerpts. Pure (no "server-only", no database), unit-tested.
import { RETRIEVAL_LIMITS } from "@/lib/resources";

/** Lowercase with Turkish rules (I→ı, İ→i), whatever the database or server locale. */
export function turkishLower(text: string): string {
  return text.normalize("NFC").toLocaleLowerCase("tr");
}

const FOLD: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };

/** Lowercase text without accents ("Işığın" → "isigin"), for words typed on a keyboard without Turkish letters. */
export function foldTurkish(text: string): string {
  return turkishLower(text)
    .replace(/[çğıöşüâîû]/g, (c) => FOLD[c])
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

// Question words, fillers and chat phrases: they match nearly every text, so they never count as
// evidence that a chunk is about the student's question.
const STOPWORD_LIST = [
    "acaba", "ama", "ancak", "artık", "aslında", "az", "bana", "bazı", "belki", "ben", "beni", "benim", "bile", "bir",
    "biraz", "birçok", "biri", "birkaç", "biz", "bize", "bizim", "bu", "buna", "bunda", "bundan", "bunlar", "bunu",
    "bunun", "burada", "çok", "çünkü", "da", "daha", "de", "değil", "diye", "diğer", "en", "gibi", "göre", "hem", "hep",
    "hepsi", "her", "hiç", "için", "ile", "ise", "işte", "kadar", "kendi", "ki", "kim", "mı", "mi", "mu", "mü", "mısın",
    "misin", "musun", "müsün", "mıdır", "midir", "mudur", "müdür", "nasıl", "ne", "neden", "nedir", "nerede", "neler",
    "nelerdir", "niçin", "niye", "o", "olan", "olarak", "oldu", "olduğu", "olsun", "olur", "ona", "ondan", "onlar",
    "onu", "onun", "öyle", "peki", "sadece", "sana", "sen", "seni", "senin", "siz", "size", "şey", "şu", "şuna", "şunu",
    "tamam", "ve", "veya", "ya", "yani", "yine", "evet", "hayır", "merhaba", "selam", "lütfen", "teşekkür",
    "teşekkürler", "sağol", "sağ", "anlamadım", "anlamıyorum", "anlat", "anlatır", "anlatabilir", "açıkla",
    "açıklar", "açıklayabilir", "yardım", "yardımcı", "soru", "sorum", "soruyu", "sorusu",
    "istiyorum", "bilmiyorum", "demek", "var", "yok", "hangi", "hangisi", "kaç", "şimdi", "bugün", "ödev", "ödevde",
    "ödevi", "ödevin", "olabilir", "yapabilir", "yapmak", "yap", "nasil", "lazım", "gerek", "gerekir", "biliyor",
    "musunuz", "misiniz", "verir", "ver", "söyle", "söyler", "örnek", "mesela",
];
const STOPWORDS = new Set(STOPWORD_LIST.map(turkishLower));
// The same words typed without Turkish letters ("nasil", "icin"), except where the folded form is
// a meaningful word of its own ("şu" → "su", water).
const FOLDED_STOPWORDS = new Set(STOPWORD_LIST.map(foldTurkish).filter((w) => w !== "su"));

function isStopword(lower: string, folded: string): boolean {
  return STOPWORDS.has(lower) || (/^[a-z0-9]+$/.test(lower) && FOLDED_STOPWORDS.has(folded));
}


export type SearchTerm = {
  /** Turkish-lowercased word, for the Turkish stemmer. */
  lower: string;
  /** Accent-folded word. */
  folded: string;
  /**
   * The folded form for prefix matching: the first five letters of longer words (a simple,
   * well-tested stemming rule for Turkish), the whole word for 4-letter words; null for shorter
   * words, which must match exactly.
   */
  prefix: string | null;
};

const WORD = /[\p{L}\p{N}]+/gu;

/** The meaningful words of a message, in order, without duplicates (at most RETRIEVAL_LIMITS.maxTerms). */
export function searchTerms(text: string): SearchTerm[] {
  const terms: SearchTerm[] = [];
  const seen = new Set<string>();
  for (const word of turkishLower(text).match(WORD) ?? []) {
    const folded = foldTurkish(word);
    if (folded.length < 2 || isStopword(word, folded) || /^\d$/.test(folded) || seen.has(folded)) continue;
    seen.add(folded);
    const prefix = /^[a-z0-9]+$/.test(folded) && folded.length >= 4 ? folded.slice(0, 5) : null;
    terms.push({ lower: word, folded, prefix });
    if (terms.length >= RETRIEVAL_LIMITS.maxTerms) break;
  }
  return terms;
}

/** Chunks needed to match this many terms to count as relevant: two, or one for a one-word question. */
export function requiredMatches(termCount: number): number {
  return Math.min(2, termCount);
}

/** Whether a word of a text matches a search term (the same rule as the database query, in JS). */
export function wordMatches(word: string, term: SearchTerm): boolean {
  const folded = foldTurkish(word);
  if (folded === term.folded) return true;
  return term.prefix !== null && folded.startsWith(term.prefix);
}

// --- Normalising extracted text -------------------------------------------------------------

// Control characters (except tab and line breaks), soft hyphen, zero-width and direction marks,
// line/paragraph separators and BOM. Built from code points so the source stays plain ASCII.
const INVISIBLE = new RegExp(
  "[" +
    [
      [0x00, 0x08],
      [0x0b, 0x0c],
      [0x0e, 0x1f],
      [0x7f, 0x7f],
      [0xad, 0xad],
      [0x200b, 0x200f],
      [0x2028, 0x2029],
      [0xfeff, 0xfeff],
    ]
      .map(([from, to]) => `\\u${from.toString(16).padStart(4, "0")}-\\u${to.toString(16).padStart(4, "0")}`)
      .join("") +
    "]",
  "g",
);

/**
 * Cleans text taken from a file: NFC, no control characters (tabs and line breaks kept), no
 * soft hyphens, words hyphenated across lines joined ("kırıl-\nma" → "kırılma"), at most one
 * blank line in a row, no trailing spaces.
 */
export function normalizeExtractedText(text: string): string {
  return (
    text
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .replace(INVISIBLE, (c) => (c === "\u2028" || c === "\u2029" ? "\n" : ""))
      .replace(/\t/g, " ")
      .replace(/(\p{Ll})-\n(\p{Ll})/gu, "$1$2")
      .replace(/[ \u00a0]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

/** Letters in a text (to tell a text PDF from a scanned one). */
export function letterCount(text: string): number {
  return text.match(/\p{L}/gu)?.length ?? 0;
}

export type Section = { page: number | null; heading: string | null; text: string };

/**
 * Markdown as sections under their nearest heading, reduced to readable text: front matter,
 * HTML tags, image and link targets, emphasis and code markers removed. Nothing is rendered.
 */
export function markdownSections(source: string): Section[] {
  let text = source.replace(/^---\n[\s\S]*?\n---\n/, "");
  text = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/^```.*$/gm, "")
    .replace(/(\*\*|__|`)/g, "");

  const sections: Section[] = [];
  let heading: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    const body = normalizeExtractedText(lines.join("\n"));
    if (body) sections.push({ page: null, heading, text: body });
    lines = [];
  };
  for (const line of text.split("\n")) {
    const match = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) {
      flush();
      heading = normalizeExtractedText(match[1]).slice(0, 200) || null;
    } else {
      lines.push(line);
    }
  }
  flush();
  return sections;
}

// --- Chunking ---------------------------------------------------------------------------------

export const CHUNKING = { target: 1200, max: 1600, overlap: 200 } as const;

export type Chunk = { ordinal: number; page: number | null; heading: string | null; content: string };

/** Sentences (and paragraph ends) of a text, each with its trailing punctuation. */
export function sentences(text: string): string[] {
  return text
    .split(/\n{2,}/)
    // Not after "19." or "2.": Turkish ordinals ("9. sınıf") end with a period.
    .flatMap((paragraph) => paragraph.replace(/\n/g, " ").split(/(?<=[!?…:;]|[^\d\s]\.)\s+(?=\S)/u))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A sentence longer than `max` cut at word boundaries. */
function splitLong(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence];
  const parts: string[] = [];
  let current = "";
  for (const word of sentence.split(" ")) {
    if (current && current.length + 1 + word.length > max) {
      parts.push(current);
      current = "";
    }
    // A single "word" longer than max (e.g. a long formula): hard cut.
    let rest = word;
    while (rest.length > max) {
      parts.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    current = current ? `${current} ${rest}` : rest;
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Splits sections into chunks of about `target` characters (never more than `max`), on sentence
 * boundaries, with up to `overlap` characters of the previous chunk repeated at the start of the
 * next, so an explanation cut in two still reads in context. Chunks never span two sections
 * (PDF pages, Markdown headings), so every chunk has one page or heading to cite.
 */
export function chunkSections(sections: Section[], options: { target: number; max: number; overlap: number } = CHUNKING): Chunk[] {
  const chunks: Chunk[] = [];
  for (const section of sections) {
    const pieces = sentences(section.text).flatMap((s) => splitLong(s, options.max));
    let current: string[] = [];
    let length = 0;
    const emit = () => {
      if (current.length) {
        chunks.push({ ordinal: chunks.length, page: section.page, heading: section.heading, content: current.join(" ") });
      }
    };
    for (const piece of pieces) {
      if (length > 0 && length + 1 + piece.length > options.target) {
        emit();
        // Overlap: the last sentences of the chunk just written, as long as they fit.
        const carried: string[] = [];
        let carriedLength = 0;
        for (let i = current.length - 1; i >= 0; i--) {
          const next = carriedLength + current[i].length + 1;
          if (next > options.overlap || next + piece.length > options.max) break;
          carried.unshift(current[i]);
          carriedLength += current[i].length + 1;
        }
        current = carried;
        length = carriedLength;
      }
      current.push(piece);
      length += piece.length + 1;
    }
    emit();
  }
  return chunks;
}

// --- Excerpts and prompt safety ---------------------------------------------------------------

/**
 * The part of a chunk most related to the question, for students: the sentence matching the most
 * search terms, followed by the next sentences while they fit in `max` characters.
 */
export function bestExcerpt(content: string, terms: SearchTerm[], max: number = RETRIEVAL_LIMITS.excerptChars): string {
  const parts = sentences(content);
  if (!parts.length) return "";
  const score = (sentence: string) => {
    const words = turkishLower(sentence).match(WORD) ?? [];
    return terms.filter((t) => words.some((w) => wordMatches(w, t))).length;
  };
  let best = 0;
  let bestScore = -1;
  parts.forEach((sentence, index) => {
    const value = score(sentence);
    if (value > bestScore) {
      best = index;
      bestScore = value;
    }
  });
  let excerpt = parts[best];
  for (let i = best + 1; i < parts.length && excerpt.length + 1 + parts[i].length <= max; i++) excerpt += ` ${parts[i]}`;
  if (excerpt.length > max) {
    const cut = excerpt.slice(0, max - 1);
    excerpt = `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2)).trimEnd()}…`;
  }
  return best > 0 ? `…${excerpt}` : excerpt;
}

/**
 * Text placed inside the prompt's source block: angle brackets become look-alike characters, so
 * nothing in a document (or a student's message) can close the block or open a fake one.
 */
export function neutralizeTags(text: string): string {
  return text.replace(/</g, "‹").replace(/>/g, "›");
}
