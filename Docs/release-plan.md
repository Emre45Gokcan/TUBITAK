# Integrating and releasing Phases 1–8 safely

Status: **plan, not executed.**
- Nothing has been merged, pushed or deployed.
- Production still runs `main` (`88c4870`), with migrations `0000`–`0002`.
- Phases 1–8C sit on stacked local branches.

## 1. Where things stand

| Phase | Branch | Migration |
|---|---|---|
| 1 Web robot | `feature/web-robot` | `0003_web_robot` |
| 2 Personas | `feature/persona-management` | `0004_personas`, `0005_immutable_history` |
| 3 Assignments | `feature/assignment-persona` | `0006_assignments` |
| 4 Analytics and privacy | `feature/teacher-analytics` | `0007_privacy_analytics` |
| 5 Student photos | `feature/student-images` | `0008_student_images` |
| 6 Assessment results and personalization | `feature/assessment-personalization` | `0009_assessments_personalization` |
| 7A Control center | `feature/teacher-control-center` | `0010_control_center` |
| 7B Teacher resources | `feature/teacher-rag` | `0011_teacher_resources` |
| 7C Mini assessments | `feature/mini-assessments` | `0012_mini_assessments` |
| 8A Agentic foundation | `feature/agentic-foundation` | `0013_agentic_foundation` |
| 8B Adaptive support and safeguarding | `feature/agentic-adaptation` | `0014_agentic_adaptation` |
| 8C Evaluation | `feature/agentic-evaluation` | `0015_agentic_evaluation` |

- **No conflicts expected:** `main` is an ancestor of the whole stack, so as long as `main` doesn't move
  the stack integrates without conflicts.
- **Migrations are additive:** they add tables, nullable or defaulted columns, enum values, triggers and
  constraints that existing rows already satisfy.
- **Enum values can't be removed:** Postgres can't drop enum values, so `usage_purpose` values and the
  `researcher` role stay after a rollback (unused).

## 2. Integration risks reviewed

| Risk | Assessment | Mitigation |
|---|---|---|
| A large change set: through Phase 8B, 305 files and about 77,000 inserted lines versus `main`, before Phase 8C | Review fatigue; hidden regressions | One PR per phase, in order (each against the previous branch), or one integration PR with per-phase commits; CI must run lint, typecheck, unit, DB, E2E and Pi tests |
| Migrations `0003`–`0015` on production data | They have run on local and test databases only | Run them first on a Neon branch copied from production; check timings and locks (the new unique constraint on `assignment (id, classroom_id)` and the triggers) |
| `ALTER TYPE … ADD VALUE` inside the migration transaction | Works on Postgres 12+; a new value can't be used in the same transaction (it isn't) | Confirm the production Postgres version (Neon: 16/17) |
| Behaviour that changes as soon as the code is live, whatever the flags | Usage budgets replace the old counters (same defaults); safeguarding safe replies apply to the web robot | Both are web-robot-only, and the web robot is off until `WEB_ROBOT_ENABLED=1`; review the defaults at `/admin/kullanim` |
| Feature gates | All new features are off on Vercel by default | Keep every gate off at the first deploy (section 4) |
| Raspberry Pi API contract | Unchanged; the Pi client tests (32) and the E2E Pi regression pass | Keep the robot endpoints and token format frozen; deploy without touching robot credentials |
| Vercel limits | Request bodies are capped at 4.5 MB (resource PDFs allow up to 5 MB); the talk route needs `maxDuration` 120 | Lower the PDF limit, or build direct-to-Blob uploads, before enabling resources; keep Fluid compute |
| Storage | Photos and resources need a private Blob store, and none is provisioned | Provision it and set `IMAGE_STORAGE`/`RESOURCE_STORAGE=vercel-blob` before enabling those gates |
| Retention | Runs hourly from traffic (`after()`); `/api/cron/retention` exists, but no cron is configured | Add a daily Vercel cron with `CRON_SECRET` |
| Cost | Real AI calls start only when the web robot and AI features are on | Provider spending limits, platform usage budgets, agent budgets; `AGENT_CLAUDE_PLANNER` stays unset |
| Dependencies | 38 npm audit findings, mostly in tooling chains (`Docs/security-audit-2026-11-18.md`) | Re-audit before release; no forced downgrades |
| New roles and tables | `researcher` sees synthetic evaluations only; the talk API refuses it | The admin assigns the role deliberately; grants are audited |

## 3. Blockers before production use with real students

**Security**
- No external security review or penetration test has been done. Still to cover: IDOR/BOLA across
  every route, the rate limits, and file-upload abuse.
- No production monitoring or alerting (error tracking, uptime, cost alerts).
- No backup-and-restore test for the production database.

**Privacy and legal**
- **Consent and information:**
  - no consent or assent records;
  - no approved information texts (students, parents, teachers).
- **KVKK review:**
  - the lawful basis;
  - a processor agreement;
  - cross-border transfer to the AI providers.
- **Retention:** all periods are provisional development defaults (conversations 30 days, quizzes 90,
  official results 365, usage 180).
- **Missing data-subject tools:**
  - account deletion;
  - an admin-side authorized-access export (still the manual process in
    `Docs/data-access-requests.md`).
- **Physical robot:** shared memory across students, with no per-student isolation. Turn memory off
  on any robot used by more than one student.
- **Approval-dependent features:**
  - **Transcript access:** needs an approved policy and basis per class.
  - **Personalization from results:** needs consent and authorization; keep `PERSONALIZATION_ENABLED`
    off.
  - **Safeguarding:** the procedure is not approved, no reviewers are designated, and the phrase list
    has not been reviewed by the school counsellor.

**Deployment**
- The private Blob store is provisioned (`IMAGE_STORAGE`/`RESOURCE_STORAGE=vercel-blob`), and resource PDFs are capped at 4 MB to fit the 4.5 MB body limit (section 2).
- The retention cron is not configured.
- The real Claude planner has never been tested against the live API; it stays disabled.

**Research**
- The study registry, the participation flag, the pseudonymised export and scorer blinding are not
  built. No study may start; see `Docs/research/ethics-protocol.md`.

## 4. Step-by-step plan

1. **Freeze and review (no deploy).**
   - Code review per phase PR.
   - Run `/security-review` on the integration diff.
   - Dependency re-audit.
   - Fix findings on the phase branches.
2. **Integrate.** Rebase only if `main` moved, then merge the phases in order. CI must pass all six
   suites on the final commit.
3. **Staging.**
   - Set up a Vercel preview with a Neon branch copied from production.
   - Apply `0003`–`0015` and record how long each takes.
   - Smoke-test with synthetic accounts only, all gates off.
   - Confirm that existing behaviour (sign-in, classes, physical robot API) is unchanged.
   - Test rollback: the previous deployment must still run against the migrated schema (additive
     migrations make this possible).
4. **Production, dark.**
   - Apply the migrations, then deploy with every gate off: `WEB_ROBOT_ENABLED`, `STUDENT_IMAGES_ENABLED`,
     `ASSESSMENTS_ENABLED`, `PERSONALIZATION_ENABLED`, `RESOURCES_ENABLED`, `MINI_ASSESSMENTS_ENABLED`,
     `MINI_ASSESSMENT_AI_ENABLED`, `AGENTIC_ENABLED`, `TRANSCRIPT_ACCESS_ENABLED`, and
     `AGENT_CLAUDE_PLANNER` unset.
   - Verify with synthetic accounts.
   - Vercel instant rollback is the first response to any problem.
5. **Teacher-only pilot.** Teachers use personas, assignments, previews and the control center with
   synthetic student accounts. Collect feedback; nothing real-student-facing yet.
6. **School approvals.**
   - KVKK review, information texts, consent and assent, retention decisions.
   - Safeguarding procedure and reviewers.
   - Transcript access policy.
   - AI provider terms.
7. **Limited real-student pilot,** one class at a time, with monitoring and a rollback per gate.
   Enable in this order:
   1. Web robot (Phase 1);
   2. Assignments (Phase 3);
   3. Analytics (Phase 4);
   4. Budgets (7A);
   5. Mini assessments without AI (7C);
   6. Resources (7B; after Blob);
   7. Photos (5; after Blob);
   8. Personalization (6; after consent);
   9. The agent last (8A/8B; only with approval, and the rule-based planner only).
8. **Research,** only after `Docs/research/ethics-protocol.md` is complete and the research features are
   built. Synthetic evaluations (Phase 8C) can run at any time; they describe system behaviour and
   **cannot prove learning gains.**

## 5. Rollback

- **Code:** Vercel instant rollback to the previous deployment. Older code ignores the new tables and
  columns.
- **Data:** every phase's undo SQL is in `DEPLOYMENT.md`. Use it only before real data exists in the
  new tables, and take a backup first.
- **Features:** every gate is an environment variable or an admin or teacher switch. Switching one off
  takes effect on the next request (the agent mid-run on its next step).
