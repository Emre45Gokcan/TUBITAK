// Zod helpers for teacher-written text that ends up in a system prompt. Client-safe.
import { z } from "zod";

/** Single line: whitespace (including line breaks) collapses to one space. */
export const singleLine = (min: number, max: number, label: string) =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(min, `${label} en az ${min} karakter olmalı.`)
        .max(max, `${label} en fazla ${max} karakter olabilir.`),
    );

/** Keeps line breaks, drops other control characters. */
export const paragraph = (max: number, label: string, min = 0) =>
  z
    .string()
    .transform((value) => value.replace(/[^\S\n]+/g, " ").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim())
    .pipe(
      z
        .string()
        .min(min, `${label} en az ${min} karakter olmalı.`)
        .max(max, `${label} en fazla ${max} karakter olabilir.`),
    );
