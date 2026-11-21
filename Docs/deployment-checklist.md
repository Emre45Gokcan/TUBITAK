# Deployment checklist: Phases 1–8C to production (Phase 9B)

A short, safe procedure for deploying the integration branch (`integration/phases-1-8`) to the
existing Vercel project and its Neon database. Work through it top to bottom, and stop at any
"STOP".

**What deploying does:** it adds the Phase 1–8C code and 13 database migrations
(`0003`–`0015`). Every new feature stays **off** until you switch it on.

**What was verified locally (Phase 9A):**
- A rehearsal applied main's migrations, production-like data, then `0003`–`0015` in one run. It
  took about 0.5 s; every row was kept; new class settings default to off; and main's code still
  works on the new schema.
- The Raspberry Pi API contract is unchanged.

## 0. Before you start

- [ ] **Confirm the Vercel project.** You named it `tubitak-one`, but this checkout is linked to a
      project called `tubitak` (`.vercel/project.json`). Check the project name and its production
      domain in the Vercel dashboard before deploying anything.
- [ ] **Know what you are deploying:** the commit at the tip of `integration/phases-1-8`.
- [ ] **Pick a quiet time:** no real users are expected; students are not using the platform yet.
- [ ] **Know the rollback** (section 7) before you begin.

## 1. Back up the database (mandatory)

1. **Neon branch (instant, recommended):** in the Neon console, go to **Branches → Create branch**,
   with the parent set to the production branch, "from now", and a name such as
   `backup-before-phase-9`. This is a full copy you can switch back to.
2. **Optional file backup:**
   ```sh
   pg_dump --format=custom --no-owner "$DATABASE_URL_UNPOOLED" > backup-before-phase-9.dump
   ```
   Use a `pg_dump` at least as new as the server, and keep the file off the repository.
- [ ] The backup branch exists (and the dump, if made).

## 2. Check the production database (read-only)

Get the production connection settings without printing them:
```sh
npx vercel env pull .env.production.local --environment=production
```
`DATABASE_URL_UNPOOLED` must be the **direct** (non-pooled) address; see `DEPLOYMENT.md` if it comes
out empty.

Run this query in the Neon SQL editor:
```sql
select id, created_at from drizzle.__drizzle_migrations order by created_at;
```
- [ ] It shows exactly **3 rows** (`0000`–`0002`). **STOP** if it shows anything else, and find out why
      first.

## 3. Environment variables (Vercel → Settings → Environment Variables → Production)

- [ ] **Already set and unchanged:** `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `BETTER_AUTH_SECRET`,
      `BETTER_AUTH_URL`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, and e-mail settings (`RESEND_API_KEY`,
      `EMAIL_FROM`).
- [ ] **Leave unset for the first deploy:**
  - `WEB_ROBOT_ENABLED`
  - `TRANSCRIPT_ACCESS_ENABLED`
  - `STUDENT_IMAGES_ENABLED`
  - `IMAGE_STORAGE`
  - `ASSESSMENTS_ENABLED`
  - `PERSONALIZATION_ENABLED`
  - `RESOURCES_ENABLED`
  - `RESOURCE_STORAGE`
  - `MINI_ASSESSMENTS_ENABLED`
  - `MINI_ASSESSMENT_AI_ENABLED`
  - `AGENTIC_ENABLED`
- [ ] **Never set in production:**
  - `AGENT_CLAUDE_PLANNER`: real Claude planning stays off.
  - `ROBOT_AI_MOCK`: it is ignored in production anyway.
- [ ] **Optional:** `CRON_SECRET`, if you add a daily retention cron. Retention also runs hourly from
      traffic.

## 4. Apply the migrations (before the new code goes live)

The migrations are additive and the current production code keeps working on the new schema, so
migrate first, then deploy. They run in **one transaction**: either all 13 apply, or none do.

```sh
git switch integration/phases-1-8
ENV_FILE=.env.production.local npm run db:migrate
```
- [ ] The command ends with "migrations applied successfully".
- [ ] `select count(*) from drizzle.__drizzle_migrations;` returns **16**.
- [ ] Spot check: `select name, ai_enabled, agent_enabled from classroom limit 5;` shows existing
      classes with `false`/`false`.
- [ ] **If the command fails, STOP.** Nothing was applied (transaction). Keep the error and don't deploy.

## 5. Deploy

**Option A (recommended): a preview first, then production.**
1. Push the branch, or run `npx vercel deploy`. The preview uses its own Neon branch if "branch per
   preview" is on; otherwise it uses the production database, so check that setting.
2. Smoke-test the preview (section 6).
3. Promote it to production in the Vercel dashboard (or `npx vercel deploy --prod`).

**Option B:** merge `integration/phases-1-8` into `main` and push. Vercel builds `main` for production.
`main` is an ancestor of the integration branch, so this is a fast-forward with no conflicts.

- [ ] The build succeeds.
- [ ] The deployment is live on the production domain.

## 6. Smoke checks (every new feature still off)

- [ ] **Sign-in:** synthetic admin, teacher and student accounts can sign in. Each lands on its home
      page; a pending teacher sees the waiting page.
- [ ] **Existing classes:** classes, join codes and enrollment work as before.
- [ ] **Physical robot:** a heartbeat and one spoken conversation work, and the dashboard shows it
      online. This step makes paid AI calls; one short conversation is enough.
- [ ] **New admin pages load:** `/admin/kullanim`, `/admin/ajan` (platform switch off),
      `/admin/guvenlik` (human review off), `/admin/arastirma`.
- [ ] **The web robot is unavailable** to students and the assignment chat is off (the robot is gated).
- [ ] **Security headers present:** `curl -sI https://<domain>/giris` shows `x-frame-options: DENY`,
      `content-security-policy: frame-ancestors 'none'`, `x-content-type-options: nosniff`.
- [ ] **Logs are clean:** Vercel → Logs shows no new errors.

## 7. Rollback

- **Code:** Vercel → **Deployments** → the previous production deployment → **Instant Rollback**. The
  old code runs fine on the migrated schema (verified), so the migrations can stay.
- **Database:** only if data was damaged (it shouldn't be, since migrations only add). Switch the
  project's database to the `backup-before-phase-9` Neon branch, or restore the dump with
  `pg_restore`. The undo SQL for each migration is in `DEPLOYMENT.md`; use it only before real data
  exists in the new tables.
- **A feature that misbehaves:** remove its variable and redeploy, or turn off its admin or teacher
  switch. A switch takes effect on the next request.

## 8. Turning features on for manual testing (synthetic accounts only)

Turn on one feature at a time, test it, and turn it off again if you're not continuing. In
production every AI feature makes **real, paid calls** (mock AI is disabled there). Before you start,
set spending limits at Anthropic and OpenAI and keep the platform budgets low (`/admin/kullanim`).

| Feature | Environment variable(s) | In-app switches | Notes |
|---|---|---|---|
| Web robot (1), persona previews (2), assignment chat (3) | `WEB_ROBOT_ENABLED=1` | The teacher turns on the class robot; assignments are published, with chat on | Paid: Claude replies, plus OpenAI speech if voice is used |
| Teacher dashboard (4) | (none) | — | Transcripts additionally need `TRANSCRIPT_ACCESS_ENABLED=1`, plus the admin's class switch with a basis |
| Student photos (5) | `STUDENT_IMAGES_ENABLED=1`, `IMAGE_STORAGE=vercel-blob` | The assignment allows photos | Needs a **private** Vercel Blob store connected first; Blob usage is billed |
| Excel imports (6) | `ASSESSMENTS_ENABLED=1` | — | Personalization additionally needs `PERSONALIZATION_ENABLED=1`, the class switch and the assignment setting |
| Control center and budgets (7A) | (none, live) | — | Applies to the web robot only |
| Teacher resources (7B) | `RESOURCES_ENABLED=1`, `RESOURCE_STORAGE=vercel-blob` | The assignment's source setting | Needs the Blob store; Vercel caps uploads at 4.5 MB (the app allows 5 MB for PDFs) |
| Mini assessments (7C) | `MINI_ASSESSMENTS_ENABLED=1` | — | AI drafts and score suggestions additionally need `MINI_ASSESSMENT_AI_ENABLED=1` (paid) |
| Agentic support (8A/8B) | `AGENTIC_ENABLED=1` (plus the web robot) | `/admin/ajan` platform switch → class switch → assignment configuration | Rule-based planner only (no extra AI call); safe replies are active with the web robot |
| Evaluation dashboard (8C) | (none) | The researcher role, plus a grant at `/admin/arastirma` | Synthetic data only; no AI calls |

Changing an environment variable needs a **redeploy** to take effect.

## 9. After testing

- [ ] Record what was tested and any problems found.
- [ ] Turn off every gate you don't want to keep on, then redeploy.
- [ ] Keep the Neon backup branch until you're confident, then delete it.
- [ ] Real students only after the school approvals listed in `Docs/release-plan.md`, section 3.
