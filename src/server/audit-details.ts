// Pure (no "server-only"), unit-tested.
//
// Audit events can never be changed or deleted, so they must never hold anything that a deletion
// request or the retention period would have to remove: no conversation text, names, e-mail
// addresses or free-text notes. Only ids, counts, enum values and short field names are allowed.

const MAX_STRING = 80;

/** A reason the details are unsafe for the immutable log, or null. */
export function auditDetailsProblem(details: unknown, path = "details"): string | null {
  if (details === null || typeof details === "number" || typeof details === "boolean") return null;
  if (typeof details === "string") {
    if (details.length > MAX_STRING) return `${path}: strings longer than ${MAX_STRING} characters are not allowed`;
    if (/@/.test(details)) return `${path}: looks like an e-mail address`;
    if (/\s/.test(details.trim())) return `${path}: free text is not allowed (ids, enums and field names only)`;
    return null;
  }
  if (Array.isArray(details)) {
    for (const [index, value] of details.entries()) {
      const problem = auditDetailsProblem(value, `${path}[${index}]`);
      if (problem) return problem;
    }
    return null;
  }
  if (typeof details === "object") {
    for (const [key, value] of Object.entries(details)) {
      const problem = auditDetailsProblem(value, `${path}.${key}`);
      if (problem) return problem;
    }
    return null;
  }
  return `${path}: unsupported value`;
}
