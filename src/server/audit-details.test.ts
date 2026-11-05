import { describe, expect, it } from "vitest";
import { auditDetailsProblem } from "./audit-details";

describe("auditDetailsProblem", () => {
  it("allows ids, counts, enums, field names and nested structures", () => {
    expect(
      auditDetailsProblem({
        classroomId: "4b6f2a2e-8c1d-4f8e-9a51-1f0c2b3d4e5f",
        copiedFrom: "persona:4b6f2a2e-8c1d-4f8e-9a51-1f0c2b3d4e5f",
        fields: ["name", "hintLimit"],
        verdict: "incorrect",
        deletedSessions: 3,
        policy: { hintLimit: null, answerPolicy: "hints_only" },
        personaVersion: { from: "a", to: "b" },
        enabled: true,
      }),
    ).toBeNull();
  });

  it("refuses conversation text, notes, names and e-mail addresses", () => {
    expect(auditDetailsProblem({ content: "Türev nedir? Bana açıklar mısın?" })).toMatch(/free text/);
    expect(auditDetailsProblem({ note: "x".repeat(81) })).toMatch(/longer than 80/);
    expect(auditDetailsProblem({ student: "Ali Demir" })).toMatch(/free text/);
    expect(auditDetailsProblem({ email: "ali@example.com" })).toMatch(/e-mail/);
    expect(auditDetailsProblem({ nested: [{ deep: "bir iki üç" }] })).toMatch(/details\.nested\[0\]\.deep/);
    expect(auditDetailsProblem({ fn: () => 1 })).toMatch(/unsupported/);
  });
});
