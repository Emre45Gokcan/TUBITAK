import "server-only";
import { z } from "zod";
import { RESOURCE_LIMITS } from "@/lib/resources";
import { singleLine } from "@/lib/text-fields";
import { uuidSchema } from "@/lib/validation";
import { assertSameOrigin } from "@/server/companion/api";
import { RobotApiError } from "@/server/robot/errors";
import { type CurrentUser, getCurrentUser } from "@/server/session";

/** Form fields besides the file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;
export const MAX_UPLOAD_BODY_BYTES = RESOURCE_LIMITS.pdfMaxBytes + FORM_OVERHEAD_BYTES;

export const resourceTitleSchema = singleLine(0, RESOURCE_LIMITS.titleMax, "Başlık");

/** Route Handler auth for teacher resource routes: same-site request, active teacher, or a JSON error. */
export async function requireApiTeacher(request: Request): Promise<CurrentUser> {
  assertSameOrigin(request);
  const user = await getCurrentUser();
  if (!user) throw new RobotApiError(401, "UNAUTHORIZED", "Oturumunuz kapanmış. Lütfen yeniden giriş yapın.");
  if (user.role !== "teacher" || user.status !== "active") throw new RobotApiError(403, "FORBIDDEN", "Bu işlem yalnızca öğretmenler içindir.");
  return user;
}

export function requireUuid(value: string): string {
  if (!uuidSchema.safeParse(value).success) throw new RobotApiError(404, "NOT_FOUND", "Sınıf ya da kaynak bulunamadı.");
  return value;
}

/**
 * The multipart body, read with a hard byte cap while streaming (a missing or false
 * Content-Length doesn't get past it).
 */
export async function readLimitedForm(request: Request, maxBytes: number = MAX_UPLOAD_BODY_BYTES): Promise<FormData> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Dosya en fazla 5 MB olabilir.");
  if (!request.body) throw new RobotApiError(400, "INVALID_INPUT", "İstek okunamadı.");
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new RobotApiError(413, "PAYLOAD_TOO_LARGE", "Dosya en fazla 5 MB olabilir.");
    }
    parts.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }
  const form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } })
    .formData()
    .catch(() => null);
  if (!form) throw new RobotApiError(400, "INVALID_INPUT", "İstek okunamadı.");
  return form;
}

export function uploadedFile(form: FormData): File {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new RobotApiError(400, "INVALID_INPUT", "Bir dosya seçin.");
  return file;
}

export function uploadTitle(form: FormData): string {
  const parsed = resourceTitleSchema.safeParse(form.get("title") ?? "");
  if (!parsed.success) throw new RobotApiError(400, "INVALID_INPUT", parsed.error.issues[0]?.message ?? "Geçersiz başlık.");
  return parsed.data;
}

export const resourceIdSchema = z.uuid();
