# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

"Masi" (Quechua for "friend"): a Next.js 16 + PostgreSQL classroom platform for high-school (grade 9–12) students and teachers. It has a Claude-powered companion robot in two forms: a physical Raspberry Pi client (`raspberry-pi/`, Python) and a web robot in the browser. **All UI text is Turkish; code identifiers, comments and docs are English.** Route segments are Turkish (`ogretmen`, `ogrenci`, `siniflar`, `odevler`, `giris`…).

Stack: App Router with **Cache Components** (`cacheComponents: true`) and Server Actions, Drizzle ORM + drizzle-kit, Better Auth (email + password), Tailwind 4 + shadcn/ui (Base UI), Resend, Anthropic SDK, OpenAI audio over `fetch`. Hosted on Vercel with Neon Postgres.

`README.md` has a section per roadmap phase (1–8C) that explains the feature, its privacy rules and what the server enforces. `Docs/TUBITAK_Lise_AI_Persona_Roadmap_Claude_Code.md` is the master roadmap.

## Commands

Node 24+ is required. A non-interactive shell may need `export PATH=$HOME/.nvm/versions/node/v24.21.0/bin:$PATH`.

```bash
npm run db:local          # embedded Postgres on localhost:5433 (data in .data/); must run before dev, migrate, seed and DB/E2E tests
npm run db:migrate        # apply drizzle/ migrations
npm run db:seed -- --demo # admin from .env.local + demo accounts (password demo-sifre-123), local only
npm run dev               # http://localhost:3000

npm run lint
npm run typecheck         # next typegen && tsc --noEmit
npm test                  # Vitest "unit" project: src/**/*.test.ts, no DB, no network
npm run test:db           # Vitest "db" project: tests/db/**, local app_test DB, files run serially
npm run test:e2e          # Playwright: own `next dev` on port 3100, local app_e2e DB, mock AI

npx vitest run --project unit src/lib/quiz.test.ts      # one unit test file
npx vitest run --project db tests/db/<file>.test.ts -t "<name>"
npx playwright test tests/e2e/<file>.spec.ts             # one E2E spec (first time: npx playwright install chromium)
cd raspberry-pi && .venv/bin/python -m unittest          # Pi client tests
```

Schema changes: edit `src/db/schema/*.ts` → `npm run db:generate` → review the SQL in `drizzle/` → `npm run db:migrate` → commit the migration. Migrations are **not** run in the Vercel build. Run them manually against production with `ENV_FILE=.env.production.local npm run db:migrate` (`scripts/load-env.ts` then reads only that file). When you add a table, also add it to `APP_TABLES` in `tests/test-database.ts`, children first; the tests use that list to reset the DB.

Test databases are guarded: `assertThrowawayDatabase` refuses anything except a local `*_test`/`*_e2e` DB. `db:seed` refuses `--demo` and weak admin passwords on non-local DBs (`src/lib/seed-safety.ts`).

## Architecture

**Authorization is done on the server, in every entry point.** `src/proxy.ts` (this Next version's replacement for middleware) only does an optimistic cookie redirect. The real checks are `requireUser` / `requireRole` in `src/server/session.ts`, and every page, query (`src/server/queries/*`) and Server Action (`src/server/actions/*`) calls them itself. Ownership is part of the SQL `WHERE` clause (e.g. `manageableBy` in `queries/classrooms.ts`), so another user's ids return 404. Role and status are read from the DB on every request; there is no session cookie cache.

**Roles and accounts.** The roles are `student | teacher | admin | researcher`, and the statuses are `active | pending | rejected | suspended` (`src/lib/roles.ts`). They are Better Auth `input: false` fields. Sign-up passes the intended role to the `user.create.before` hook through `AsyncLocalStorage` (`src/lib/account-intent.ts`). Teachers start `pending` until an admin approves them. Email verification is required, so scripts create users through `auth.$context.internalAdapter`, as `scripts/seed.ts` does. `/panel` redirects each user to their home (`homePath`).

**Page pattern (Cache Components).** Each page has a static shell plus an async component inside `<Suspense>` that calls `requireRole` and loads data. Hidden pages stay mounted in the DOM, so form ids must use `useId`, and E2E tests should use role locators or `.filter({ visible: true })`. A GET route handler with try/catch must `await connection()` first, or the prerender bail-out gets swallowed. `"use server"` files may export only async functions.

**Conversation pipeline.** `src/server/robot/turn.ts` is the shared STT → Claude → TTS turn with injected providers, so tests never call a paid API. The callers are:
- the physical robot: `/api/robot/*` with a device token (`server/robot/`);
- the web robot: `/api/companion/*` with a Better Auth session (`server/companion/`).

The callers handle their own storage and authorization. Prompt layers are assembled around the turn:
- personas: immutable `persona_version` rows, with ready-made templates in `src/lib/persona-templates.ts`;
- assignments, which pin a persona version and add policy overrides;
- personalization from imported assessment results;
- source-grounded excerpts from teacher resources (Postgres full-text search, `server/resources/`, citations validated in `robot/sources.ts`);
- the optional agentic layer.

`ROBOT_AI_MOCK=1` swaps in mock providers (it is ignored in production).

**Agentic layer (`src/server/agent/`).** A bounded decision phase runs before the normal reply. It has a tool allowlist, strict zod inputs with no identity parameters, and step, time and error limits. Any failure falls back to the exact baseline reply. The default planner is rule-based (`planner-mock.ts`); the Claude planner needs `AGENT_CLAUDE_PLANNER=1`. `src/server/evaluation/` is a pure research framework with no DB imports, and a test enforces that.

**Feature gating has layers.** The top layer is the admin's platform switch per feature at `/admin/ozellikler` (`src/lib/platform-features.ts`, `src/server/platform-features.ts`; `platform_setting` key `features`, the agent's in `agentic`). Every switch is **on by default**. Each feature's deployment variable (`WEB_ROBOT_ENABLED`, `STUDENT_IMAGES_ENABLED`, `ASSESSMENTS_ENABLED`, `PERSONALIZATION_ENABLED`, `RESOURCES_ENABLED`, `MINI_ASSESSMENTS_ENABLED`, `MINI_ASSESSMENT_AI_ENABLED`, `AGENTIC_ENABLED`, `TRANSCRIPT_ACCESS_ENABLED`) only acts as an emergency stop with `=0`. The gate functions in each module's `config.ts` are async and combine both (photos and resources also need private storage). Below the platform, a feature can need a class switch and an assignment setting, which default to off. Teachers never see the platform switches. Data sources re-check every switch on every call. See the table in `Docs/deployment-checklist.md` §8.

**Other cross-cutting pieces:**
- usage budgets: `server/usage/`. A `usage_event` is written before each AI call, and the budget is checked under a class row lock;
- the append-only `audit_event` (`server/audit.ts`), which refuses free text and emails;
- retention cleanup through `after()` plus `/api/cron/retention`;
- object storage abstraction: `server/storage/` (local adapter in dev, private Vercel Blob in prod), with a deletion queue;
- Postgres-backed rate limiting: `server/rate-limit.ts`.

Immutable history (persona versions, quiz versions, submitted answers, agent decisions) is enforced by DB triggers in the migrations.

## Project rules

- Work goes one roadmap phase per feature branch. Don't push, merge or deploy, write to the production DB, or make paid AI calls (Anthropic/OpenAI) without the user's explicit approval. Use mock AI and synthetic data.
- No real student data until retention, consent and privacy policies are approved. Keep new features off by default.
- Pushing to `main` deploys production automatically (Vercel Git integration, production branch `main`). Other branches are skipped by the project's Ignored Build Step, because preview deployments would share the production database. Run new migrations against production before pushing to `main`.
- Turkish text: JS `\b` and the DB's `lower()` are not Turkish-aware, so the app lowercases and folds Turkish text itself.
