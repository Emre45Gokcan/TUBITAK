"use server";

import { and, eq, inArray } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db";
import { platformSetting, safeguardingEvent, user } from "@/db/schema";
import type { ActionState } from "@/lib/action-state";
import { SAFEGUARDING_OUTCOMES, type SafeguardingOutcome, type SafeguardingSettings, normalizeSafeguarding } from "@/lib/safeguarding";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { SAFEGUARDING_KEY, getSafeguardingSettings, isReviewer } from "@/server/safeguarding/config";
import { requireRole } from "@/server/session";

/**
 * Safeguarding settings (admin). Safe replies are on by default. Human review stays off until the
 * school records the basis of its approved procedure and designates at least one reviewer (an
 * active admin account); only then are risky messages recorded and the reply says so.
 */
export async function updateSafeguardingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const safeReplies = formData.get("safeReplies") === "on";
  const reviewEnabled = formData.get("reviewEnabled") === "on";
  const basis = String(formData.get("basis") ?? "").trim();
  if (basis.length > 300) return { error: "Prosedür açıklaması en fazla 300 karakter olabilir." };
  const requested = [...new Set(formData.getAll("reviewer").map(String))].filter((id) => id.length <= 64).slice(0, 10);
  const reviewers = requested.length
    ? await db
        .select({ id: user.id })
        .from(user)
        .where(and(inArray(user.id, requested), eq(user.role, "admin"), eq(user.status, "active")))
    : [];
  if (reviewers.length !== requested.length) return { error: "Sorumlu olarak yalnızca etkin yönetici hesapları seçilebilir." };
  if (reviewEnabled) {
    if (basis.length < 20) return { error: "İnsan incelemesini açmak için okulun onaylı prosedürünü (en az 20 karakter) yazın." };
    if (!reviewers.length) return { error: "İnsan incelemesini açmak için en az bir sorumlu seçin." };
    if (!safeReplies) return { error: "İnsan incelemesi yalnızca güvenli yanıtlar açıkken kullanılabilir." };
  }
  const value: SafeguardingSettings = normalizeSafeguarding({
    safeReplies,
    review: { enabled: reviewEnabled, basis, reviewerIds: reviewers.map((r) => r.id) },
  });
  await db.transaction(async (tx) => {
    const before = await getSafeguardingSettings(tx);
    await tx
      .insert(platformSetting)
      .values({ key: SAFEGUARDING_KEY, value, updatedById: admin.id })
      .onConflictDoUpdate({ target: platformSetting.key, set: { value, updatedById: admin.id, updatedAt: new Date() } });
    // Codes and counts only: the procedure text stays in the setting, never in the immutable log.
    await recordAudit(tx, {
      actorId: admin.id,
      action: "platform.safeguarding_changed",
      targetType: "platform",
      targetId: SAFEGUARDING_KEY,
      details: {
        from: { safeReplies: before.safeReplies, reviewEnabled: before.review.enabled, reviewers: before.review.reviewerIds.length },
        to: { safeReplies: value.safeReplies, reviewEnabled: value.review.enabled, reviewers: value.review.reviewerIds.length },
      },
    });
  });
  refresh();
  return {
    success: value.review.enabled
      ? "Kaydedildi. Riskli mesajlar artık yalnızca seçilen sorumluların görebileceği şekilde kaydedilecek; öğrenciye bu söylenir."
      : "Kaydedildi. İnsan incelemesi kapalı: riskli mesajlar kaydedilmez, yanıtlar kimsenin izlediğini söylemez.",
  };
}

/** A designated reviewer records the outcome of one event (a fixed code; notes stay in the school's own records). */
export async function reviewSafeguardingEventAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireRole("admin");
  const settings = await getSafeguardingSettings();
  if (!isReviewer(settings, admin.id)) return { error: "Bu işlem yalnızca okulun belirlediği sorumlulara açıktır." };
  const id = uuidSchema.safeParse(formData.get("eventId"));
  const outcome = String(formData.get("outcome") ?? "") as SafeguardingOutcome;
  if (!id.success) return { error: "Kayıt bulunamadı." };
  if (!SAFEGUARDING_OUTCOMES.includes(outcome)) return { error: "Bir sonuç seçin." };
  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(safeguardingEvent)
      .set({ status: "reviewed", outcome, reviewedById: admin.id, reviewedAt: new Date() })
      .where(eq(safeguardingEvent.id, id.data))
      .returning({ id: safeguardingEvent.id, category: safeguardingEvent.category });
    if (!row) return false;
    await recordAudit(tx, {
      actorId: admin.id,
      action: "safeguarding_event.review",
      targetType: "safeguarding_event",
      targetId: row.id,
      details: { category: row.category, outcome },
    });
    return true;
  });
  if (!changed) return { error: "Kayıt bulunamadı (konuşmanın saklama süresi dolmuş olabilir)." };
  refresh();
  return { success: "İnceleme sonucu kaydedildi." };
}
