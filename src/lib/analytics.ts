// Teacher dashboard filters and date handling. Pure and client-safe, unit-tested.
//
// Every metric on the dashboard is a count of stored messages in the selected range: a
// "conversation" is a session with at least one message in the range. Nothing here measures
// learning, hint use or whether the robot followed an answer policy.

const DAY_MS = 24 * 60 * 60 * 1000;
// Turkey has used UTC+3 all year since 2016.
const OFFSET_MS = 3 * 60 * 60 * 1000;
export const DEFAULT_RANGE_DAYS = 30;
export const MAX_RANGE_DAYS = 366;
/** Longer ranges are shown per week instead of per day. */
export const DAILY_BUCKET_MAX_DAYS = 62;

/** "YYYY-MM-DD" of an instant, in Istanbul time. */
export function istanbulDate(instant: Date): string {
  return new Date(instant.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** Midnight (Istanbul) at the start of a "YYYY-MM-DD" day, or null if it isn't a real date. */
export function istanbulDayStart(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const start = new Date(`${day}T00:00:00+03:00`);
  return Number.isNaN(start.getTime()) || istanbulDate(start) !== day ? null : start;
}

export type DateRange = {
  /** Inclusive first day and last day ("YYYY-MM-DD", Istanbul). */
  from: string;
  to: string;
  /** Instants for the query: [start, end). */
  start: Date;
  end: Date;
  days: number;
  bucket: "day" | "week";
  /** Set when the requested range was invalid and the default was used instead. */
  problem: string | null;
};

export function resolveDateRange(from: string | undefined, to: string | undefined, now: Date): DateRange {
  const today = istanbulDate(now);
  const defaultFrom = istanbulDate(new Date(istanbulDayStart(today)!.getTime() - (DEFAULT_RANGE_DAYS - 1) * DAY_MS));
  const make = (f: string, t: string, problem: string | null): DateRange => {
    const start = istanbulDayStart(f)!;
    const end = new Date(istanbulDayStart(t)!.getTime() + DAY_MS);
    const days = Math.round((end.getTime() - start.getTime()) / DAY_MS);
    return { from: f, to: t, start, end, days, bucket: days <= DAILY_BUCKET_MAX_DAYS ? "day" : "week", problem };
  };
  if (!from && !to) return make(defaultFrom, today, null);

  const f = from ? istanbulDayStart(from) : istanbulDayStart(defaultFrom);
  const t = to ? istanbulDayStart(to) : istanbulDayStart(today);
  if (!f || !t) return make(defaultFrom, today, "Tarih biçimi geçersiz; son 30 gün gösteriliyor.");
  if (t < f) return make(defaultFrom, today, "Bitiş tarihi başlangıçtan önce olamaz; son 30 gün gösteriliyor.");
  const fDay = istanbulDate(f);
  const tDay = istanbulDate(t);
  if ((t.getTime() - f.getTime()) / DAY_MS + 1 > MAX_RANGE_DAYS) {
    return make(defaultFrom, today, `En fazla ${MAX_RANGE_DAYS} günlük aralık seçilebilir; son 30 gün gösteriliyor.`);
  }
  return make(fDay, tDay, null);
}

/** Monday (Istanbul) of the week containing `day`. */
export function weekStart(day: string): string {
  const start = istanbulDayStart(day)!;
  const weekday = (new Date(start.getTime() + OFFSET_MS).getUTCDay() + 6) % 7; // Monday = 0
  return istanbulDate(new Date(start.getTime() - weekday * DAY_MS));
}

export type TrendPoint = { bucket: string; studentMessages: number; conversations: number };

/** Every bucket in the range, with zeros where nothing happened (so gaps are visible). */
export function fillTrend(range: Pick<DateRange, "from" | "to" | "bucket">, rows: TrendPoint[]): TrendPoint[] {
  const byBucket = new Map(rows.map((r) => [r.bucket, r]));
  const out: TrendPoint[] = [];
  const step = range.bucket === "day" ? 1 : 7;
  let cursor = range.bucket === "day" ? range.from : weekStart(range.from);
  const last = range.bucket === "day" ? range.to : weekStart(range.to);
  while (cursor <= last) {
    out.push(byBucket.get(cursor) ?? { bucket: cursor, studentMessages: 0, conversations: 0 });
    cursor = istanbulDate(new Date(istanbulDayStart(cursor)!.getTime() + step * DAY_MS));
  }
  return out;
}

/** "12 / 30 (%40)" style share with its denominator always shown; "—" when there is no denominator. */
export function share(part: number, whole: number): string {
  if (whole <= 0) return "—";
  return `${part} / ${whole} (%${Math.round((part / whole) * 100)})`;
}

const STUDENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AnalyticsFilters = {
  studentId: string | null;
  /** "general": general chat only; an assignment id; or null for both. */
  assignment: "general" | string | null;
  /** "default": the default robot (general chat); a persona version id; or null for all. */
  persona: "default" | string | null;
  /** Page of the student table and of the conversation list. */
  page: number;
  conversationPage: number;
  range: DateRange;
};

/** Search params → filters. Unknown or malformed values are ignored rather than trusted. */
export function parseAnalyticsFilters(params: Record<string, string | string[] | undefined>, now: Date): AnalyticsFilters {
  const one = (key: string) => {
    const value = params[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const student = one("ogrenci");
  const assignment = one("odev");
  const persona = one("persona");
  const pageOf = (key: string) => {
    const page = Number.parseInt(one(key) ?? "1", 10);
    return Number.isInteger(page) && page > 0 ? page : 1;
  };
  return {
    studentId: student && STUDENT_ID.test(student) ? student : null,
    assignment: assignment === "genel" ? "general" : assignment && UUID.test(assignment) ? assignment : null,
    persona: persona === "varsayilan" ? "default" : persona && UUID.test(persona) ? persona : null,
    page: pageOf("sayfa"),
    conversationPage: pageOf("konusmaSayfa"),
    range: resolveDateRange(one("baslangic"), one("bitis"), now),
  };
}
