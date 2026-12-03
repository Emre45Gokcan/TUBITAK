# Deployment guide: GitHub → Vercel → Neon

> **Deploying Phases 1–8C to the existing production project?** Follow [Docs/deployment-checklist.md](Docs/deployment-checklist.md): backup, migration check, migrations, deploy, smoke tests, rollback.

This guide takes the project from your Mac to a live HTTPS website that the robot can talk to. Do the steps in order. It takes about 45 minutes the first time.

**What you will have at the end**

- A private GitHub repository with the code.
- The website running on Vercel at `https://<project-name>.vercel.app`.
- A Neon PostgreSQL database for production (separate from your local one).
- The Raspberry Pi (or the desktop simulator) talking to the live site.

**Costs:** Vercel's Hobby plan and Neon's free plan cost nothing for a school project. Only the AI services cost money: about half a US cent per robot conversation turn.

## Before you start

- [ ] A GitHub account (github.com).
- [ ] A Vercel account. Sign up at vercel.com with **"Continue with GitHub"**.
- [ ] An Anthropic API key and an OpenAI API key. Creating **new keys just for production** is recommended. Set a monthly spending limit in each provider's dashboard.
- [ ] The project works locally (`npm run dev`), and the first commit exists (`git log` shows `feat: add AI companion robot integration`).

> **Never put secrets in git.** `.env.local`, `.env.production.local` and `raspberry-pi/.env` are ignored by git on purpose. Secrets go into Vercel's settings page and your local `.env*` files only.

---

## Step 1: Put the code on GitHub (private)

1. Open **github.com/new**.
2. Repository name: for example `tubitak-robot`. Select **Private**.
3. **Do not** tick "Add a README", ".gitignore" or "license". The project already has them.
4. Click **Create repository**. Copy the HTTPS address it shows (`https://github.com/<you>/tubitak-robot.git`).
5. In Terminal:

   ```bash
   cd ~/Developer/TUBITAK
   git remote add origin https://github.com/<you>/tubitak-robot.git
   git push -u origin main
   ```

6. When git asks for a password, GitHub needs an **access token**, not your account password:
   GitHub → your photo → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Give it access to this one repository with **Contents: Read and write**. Paste the token as the password. macOS saves it in the Keychain, so you only do this once.
   (Easier alternative: install **GitHub Desktop** and use *File → Add Local Repository*, then *Publish*.)

Check: the repository page on GitHub shows your files and **no** `.env.local` file.

## Step 2: Create the Vercel project

1. On vercel.com: **Add New… → Project → Import Git Repository**. Allow Vercel to access the repository if asked, then click **Import**.
2. Vercel detects **Next.js** automatically. Leave the build settings as they are.
3. Open **Environment Variables** on the same screen and add these three (the rest come in steps 3 and 4):

   | Name | Value |
   |---|---|
   | `BETTER_AUTH_SECRET` | a **new** random value: run `openssl rand -base64 32` in Terminal and paste the output. Don't reuse your local one. |
   | `ANTHROPIC_API_KEY` | your production Anthropic key |
   | `OPENAI_API_KEY` | your production OpenAI key |

4. Click **Deploy**.

> **The first build is expected to fail** with `DATABASE_URL is not set`, because there is no database yet. That's fine: you'll click Redeploy in step 6.

Write down the project's production address: **Project → Settings → Domains**, for example `https://tubitak-robot.vercel.app`.

## Step 3: Create the Neon database (through Vercel)

1. In the Vercel project: **Storage → Create Database → Neon** (from the Marketplace). Accept the Neon terms.
2. **Region:** choose **Frankfurt (eu-central-1)**. It's the closest to Turkey.
3. Connect it to this project for **Production** and **Preview** only. Leave **Development** unticked, because your Mac keeps using its own local database. Vercel then adds `DATABASE_URL` (pooled, used by the app) and `DATABASE_URL_UNPOOLED` (direct, used for migrations) automatically.
   If Neon offers **"Create a database branch for each Preview deployment"**, turn it on. Test deployments then get their own copy and never touch production data.
4. Put the app's functions in the same region: **Project → Settings → Functions → Function Region → Frankfurt (fra1)**. The app and the database are then close together, which makes every page and robot reply faster.

Nothing from your local database needs to move. Your local data is development and demo data (demo accounts with a published password, test chats). Production starts empty: you'll create a fresh admin and register the robot again.

## Step 4: The remaining environment variables

**Project → Settings → Environment Variables.** When you're done, the list should look like this:

| Name | Needed? | Value / note |
|---|---|---|
| `DATABASE_URL` | required | set by Neon in step 3 |
| `DATABASE_URL_UNPOOLED` | required | set by Neon in step 3 |
| `BETTER_AUTH_SECRET` | required | from step 2. Sign-in won't work in production without it. |
| `ANTHROPIC_API_KEY` | required for the robot | from step 2 |
| `OPENAI_API_KEY` | required for the robot | from step 2 |
| `BETTER_AUTH_URL` | recommended | your production address from step 2, e.g. `https://tubitak-robot.vercel.app`. It's also the address the dashboard shows to new robots. |
| `RESEND_API_KEY` | needed for sign-ups (or SMTP) | from resend.com. Without an email provider, teachers and students never receive their verification email. (The admin from step 5 doesn't need it.) |
| `SMTP_USER` / `SMTP_PASSWORD` | instead of Resend | e.g. a Gmail address and its 16-character App Password. Used only when `RESEND_API_KEY` is empty. `SMTP_HOST` (default `smtp.gmail.com`) and `SMTP_PORT` (default 465) are optional. |
| `EMAIL_FROM` | optional | e.g. `Sınıf Platformu <no-reply@your-domain.com>`. With Resend the domain must be verified there; with SMTP it defaults to `SMTP_USER`. |
| `APP_NAME` | optional | name shown in the page title and emails |
| `OPENAI_STT_MODEL` / `OPENAI_TTS_MODEL` | optional | only to change the speech models |
| `IMAGE_STORAGE` / `STUDENT_IMAGES_ENABLED` | later | student photos; leave unset until approved (see *Later: updating the live site*) |
| `ASSESSMENTS_ENABLED` / `PERSONALIZATION_ENABLED` / `ASSESSMENT_RETENTION_DAYS` | later | assessment import and results-based AI help; leave unset until approved |

**Do not add** `ROBOT_AI_MOCK` (development only) or `ADMIN_PASSWORD` (it belongs only in your local `.env.production.local`, see step 5).

Tip: tick **Sensitive** for the secret ones. They can then never be read back, only replaced.

## Step 5: Create the tables and the admin (from your Mac)

The build never changes the database, so you run the migrations yourself, once now and again whenever a new migration is added. The repository has three migrations (`drizzle/0000_init.sql`, `0001_robots.sql`, `0002_default_model_sonnet.sql`), and all of them run.

1. Download the production settings into a local file that git ignores:

   ```bash
   cd ~/Developer/TUBITAK
   npx vercel login
   npx vercel link                      # pick your team and the project
   npx vercel env pull .env.production.local --environment=production
   ```

   Always type the file name `.env.production.local`. Without it, `vercel env pull` writes to `.env.local` and replaces your local settings.
   If `DATABASE_URL_UNPOOLED` comes out empty (variables marked "Sensitive" can't be downloaded), copy it from the **Neon dashboard → Connect**: switch **Connection pooling off** for the direct address, and use it for both lines.

2. Open `.env.production.local` in your editor and add the admin account at the end. Use a **new** password of at least 12 characters (a password manager can generate one):

   ```
   ADMIN_NAME=Yönetici
   ADMIN_EMAIL=your-real-email@example.com
   ADMIN_PASSWORD=<a long new password>
   ```

3. Run the migrations, then create the admin:

   ```bash
   ENV_FILE=.env.production.local npm run db:migrate
   ENV_FILE=.env.production.local npm run db:seed
   ```

   `ENV_FILE` makes the scripts use **only** that file, so your local database isn't touched.
   For any database that isn't on your computer, the seed script stops before writing anything if you add `-- --demo` (demo accounts have a published password), or if `ADMIN_PASSWORD` is shorter than 12 characters, is the demo password, or is the same as your local admin password. If you see such a message, fix `.env.production.local` and run the command again.

4. Keep `.env.production.local` private (it's git-ignored). You can delete it when you're done and pull it again later.

## Step 6: Deploy and check the website

1. **Project → Deployments →** the failed deployment **→ ⋯ → Redeploy**. Wait until it says **Ready**.
2. Open your production address. Check:
   - [ ] The home page loads over `https://`.
   - [ ] `/giris`: sign in with the admin email and password from step 5. You land on `/admin`.
   - [ ] **Hesap** (`/hesap`): sign-out and sign-in work.

From now on, every `git push` to `main` deploys automatically.

## Step 7: Test the robot API over HTTPS (free)

1. A free "is it alive" test from Terminal:

   ```bash
   curl -i -X POST https://tubitak-robot.vercel.app/api/robot/heartbeat
   ```

   Expected: `401` with `{"success":false,"error":{"code":"UNAUTHORIZED",...}}`. That's correct, because no robot credentials were sent.
2. Register the robot on production: **/admin/robotlar → Yeni robot**. Copy the three `.env` lines it shows (`ROBOT_API_URL`, `ROBOT_DEVICE_ID`, `ROBOT_DEVICE_TOKEN`). **The token is shown only once.**

> Use the **production address** (`https://<project>.vercel.app` or your own domain) for the robot. Vercel protects the long per-deployment preview addresses with a Vercel login, so the robot would get `401` there.

## Step 8: Point the robot at Vercel

On the Raspberry Pi (or on your Mac for the desktop simulator), edit `raspberry-pi/.env` and replace the three lines with the ones from step 7:

```
ROBOT_API_URL=https://tubitak-robot.vercel.app
ROBOT_DEVICE_ID=robot_…
ROBOT_DEVICE_TOKEN=rbt_…
```

Tip: on your Mac, keep the local values in a copy (`cp raspberry-pi/.env raspberry-pi/.env.local-dev`) so you can switch back.

Then:

```bash
cd raspberry-pi
.venv/bin/python main.py --check        # free: config, microphone, speaker and "sunucu: bağlandı (<robot name>)"
.venv/bin/python main.py --desktop      # Mac simulator (on the Pi: python main.py)
```

Within about 30 seconds the robot shows as **Bağlı** on its dashboard page. The first spoken conversation is a real, paid AI call (about half a cent per turn).

---

## Later: updating the live site

- Code change: commit and `git push`. Vercel deploys automatically.
- Schema change: run `npm run db:generate` locally, commit the new file in `drizzle/`, then run `ENV_FILE=.env.production.local npm run db:migrate` **before or right after** pushing.
- Web robot (`drizzle/0003_web_robot.sql`): only adds tables (`learning_session`, `learning_message`, `companion_audio`) and `classroom.ai_enabled` (default off), so it is safe to run before the code that uses it. The web robot stays off on Vercel until you set `WEB_ROBOT_ENABLED=1`; leave it unset until retention, deletion and consent are handled (see README, *Privacy notes*). To undo before any use: `drop table companion_audio, learning_message, learning_session; drop type learning_input_mode; alter table classroom drop column ai_enabled;` and remove the `0003` entry from `drizzle.__drizzle_migrations`.
- Personas (`drizzle/0004_personas.sql`, `drizzle/0005_immutable_history.sql`): only add tables (`persona`, `persona_version`, `audit_event`), a trigger function and two triggers that make published versions and audit events immutable. Nothing existing changes. Once versions or audit events exist they can't be deleted row by row (that's the point); to undo before any real use: `drop table persona_version, persona, audit_event; drop function forbid_row_change();` and remove the `0004`/`0005` entries from `drizzle.__drizzle_migrations`.
- Assignments (`drizzle/0006_assignments.sql`): adds the `assignment` table and three nullable columns on `learning_session` (`assignment_id`, `persona_version_id`, `assignment_revision`) with a check constraint that they are set together. Existing sessions keep nulls (general chat), so nothing existing changes. To undo before any use: `alter table learning_session drop constraint learning_session_assignment_complete, drop column assignment_id, drop column persona_version_id, drop column assignment_revision; drop table assignment;` and remove the `0006` entry from `drizzle.__drizzle_migrations`.
- Dashboard and privacy (`drizzle/0007_privacy_analytics.sql`): adds `response_review`, `deletion_request`, two enums, an index, and four classroom columns (`general_chat_enabled` default **true**, so existing classes behave as before; `transcript_access` default **false**; `transcript_access_basis`; `retention_days` null = platform default). To undo before any use: `drop table response_review, deletion_request; drop type review_verdict, deletion_request_status; drop index learning_session_classroom_created_idx; alter table classroom drop column general_chat_enabled, drop column transcript_access, drop column transcript_access_basis, drop column retention_days;` and remove the `0007` entry from `drizzle.__drizzle_migrations`.
- Student photos (`drizzle/0008_student_images.sql`): adds `student_image` and `storage_deletion_queue`, a trigger function with a delete trigger that queues stored objects, an update-blocking trigger on `student_image`, and `assignment.images_enabled` (default **false**, so existing assignments behave as before). Safe to run before the code. To undo before any use: `drop table student_image, storage_deletion_queue; drop function queue_student_image_object_deletion(); alter table assignment drop column images_enabled;` and remove the `0008` entry from `drizzle.__drizzle_migrations`.
- Assessment results (`drizzle/0009_assessments_personalization.sql`): adds `assessment_import`, `assessment_record`, `assessment_correction`, `personalization_decision`, two enums, and five columns with safe defaults:
  - `classroom.personalization_enabled` (default **false**);
  - `classroom.assessment_retention_days` (null = default);
  - `assignment.personalization` (default **off**);
  - `deletion_request.include_assessments` (default false);
  - `deletion_request.deleted_assessments`.

  Nothing existing changes. To undo before any use: `drop table personalization_decision, assessment_correction, assessment_record, assessment_import; drop type assessment_import_status; alter table assignment drop column personalization; drop type personalization_mode; alter table classroom drop column personalization_enabled, drop column assessment_retention_days; alter table deletion_request drop column include_assessments, drop column deleted_assessments;` and remove the `0009` entry from `drizzle.__drizzle_migrations`.
- Control center (`drizzle/0010_control_center.sql`): adds:
  - `usage_event`, `usage_limit_request`, `platform_setting` and three enums;
  - `classroom.usage_limits` and `classroom.support_rules` (both default `{}`, meaning platform defaults);
  - `assignment.chat_enabled` (default **true**, so assignment chat works as before).

  Nothing existing changes. To undo before any use: `drop table usage_event, usage_limit_request, platform_setting; drop type usage_purpose, usage_status, usage_limit_request_status; alter table classroom drop column usage_limits, drop column support_rules; alter table assignment drop column chat_enabled;` and remove the `0010` entry from `drizzle.__drizzle_migrations`.
- Teacher resources (`drizzle/0011_teacher_resources.sql`): adds `learning_resource`, `resource_chunk` (with a GIN full-text index), `assignment_resource`, `message_source`, two enums (`resource_kind`, `sources_mode`), a unique constraint on `assignment (id, classroom_id)` (target of a composite foreign key; ids are already unique, so it can't fail), `assignment.sources_mode` (default **off**, so assignments behave as before), a trigger that queues a resource's stored file for deletion when the row is deleted or its file replaced, and update-blocking triggers on `resource_chunk` and `message_source`. Nothing existing changes. To undo before any use: `drop table message_source, assignment_resource, resource_chunk, learning_resource; drop function queue_learning_resource_object_deletion(); alter table assignment drop constraint assignment_id_classroom_unique, drop column sources_mode; drop type sources_mode, resource_kind;` and remove the `0011` entry from `drizzle.__drizzle_migrations`.
- Mini assessments (`drizzle/0012_mini_assessments.sql`): adds `quiz`, `quiz_version`, `quiz_attempt`, `quiz_response` and two enums (`quiz_item_type`, `quiz_attempt_status`). It also adds:
  - the value `assessment` to `usage_purpose`;
  - `deletion_request.deleted_quiz_attempts`;
  - an update-blocking trigger on `quiz_version`;
  - triggers that keep a submission's identity, answers and automatic scores fixed.

  Nothing existing changes. To undo before any use: `drop table quiz_response, quiz_attempt; alter table quiz drop constraint quiz_current_version_id_quiz_version_id_fk; drop table quiz_version, quiz; drop function protect_quiz_attempt(), protect_quiz_response(); drop type quiz_item_type, quiz_attempt_status; alter table deletion_request drop column deleted_quiz_attempts;` and remove the `0012` entry from `drizzle.__drizzle_migrations`. The `assessment` enum value can stay (Postgres can't drop enum values; it is unused without the code).
- Agentic foundation (`drizzle/0013_agentic_foundation.sql`): adds `agent_decision` (one record per stored reply, deleted with the message; an update-blocking trigger), the enum `agent_outcome`, the value `agent` in `usage_purpose`, `classroom.agent_enabled` and `assignment.agent_enabled` (both default **false**) and `assignment.agent_config` (null). Nothing existing changes. To undo before any use: `drop table agent_decision; drop type agent_outcome; alter table assignment drop column agent_config, drop column agent_enabled; alter table classroom drop column agent_enabled;` and remove the `0013` entry from `drizzle.__drizzle_migrations` (the `agent` enum value can stay).
- Adaptive support (`drizzle/0014_agentic_adaptation.sql`): adds:
  - `agent_plan` (one per learning session, deleted with it);
  - `agent_decision_review` (deleted with the decision);
  - `agent_recommendation` (deleted after the conversation period by the cleanup);
  - `safeguarding_event` (deleted with the message);
  - three enums (`agent_review_verdict`, `agent_recommendation_status`, `safeguarding_status`);
  - the nullable columns `agent_decision.plan`, `run_tokens`, `run_cost_usd` and `learning_message.support_mode`.

  Nothing existing changes. To undo before any use: `drop table agent_decision_review, agent_plan, agent_recommendation, safeguarding_event; drop type agent_review_verdict, agent_recommendation_status, safeguarding_status; alter table agent_decision drop column plan, drop column run_tokens, drop column run_cost_usd; alter table learning_message drop column support_mode;` and remove the `0014` entry from `drizzle.__drizzle_migrations`.
- Evaluation (`drizzle/0015_agentic_evaluation.sql`): adds the value `researcher` to `user_role`, plus `research_access` (one grant per account, deleted with it) and `evaluation_run` (synthetic reports; no reference to students, classes or grades). Nothing existing changes. To undo before any use: `drop table evaluation_run, research_access;` and remove the `0015` entry from `drizzle.__drizzle_migrations` (the `researcher` enum value can stay; change any researcher accounts to another role first).
- **Researcher accounts** are created only by an admin (role change on the user page) and see the synthetic evaluation dashboard only after an explicit grant at `/admin/arastirma`. The dashboard and `npm run research:evaluate` use mock AI and synthetic data only. See [Docs/release-plan.md](Docs/release-plan.md) for the full integration and release plan.
- **Safeguarding safe replies are on as soon as this code is live** (fixed replies for a few risky phrases, no AI call, nothing stored beyond the normal conversation). Human review stays off until an admin records the school's approved procedure and reviewers at `/admin/guvenlik`. Read [Docs/safeguarding.md](Docs/safeguarding.md) first.
- **Real Claude planning stays off:** leave `AGENT_CLAUDE_PLANNER` unset. The agent then uses the rule-based planner even with real AI replies.
- **The agent stays off on Vercel** until `AGENTIC_ENABLED=1`; even then an admin must turn on the platform switch at `/admin/ajan` (off by default), and teachers must switch on the class and configure each assignment. Don't enable it for real students without the school's approval.
- **Mini assessments stay off on Vercel** until `MINI_ASSESSMENTS_ENABLED=1`; AI drafting and score suggestions separately need `MINI_ASSESSMENT_AI_ENABLED=1`, because suggestions send students' written answers (without names) to the AI provider. Set `QUIZ_RETENTION_DAYS` to the school's decision first (default 90, provisional; 30–365).
- **Teacher resources stay off on Vercel** until a private Blob store is connected (as for photos) and `RESOURCE_STORAGE=vercel-blob` and `RESOURCES_ENABLED=1` are set. Nothing in this repository provisions it. Before enabling: Vercel Functions accept request bodies up to 4.5 MB, so uploads of 4.5–5 MB PDFs need direct client uploads to Blob first (not built yet), or a lower limit there.
- **Usage budgets apply as soon as this code is live.** Class budgets replace the old rolling per-class counters (same defaults: 400 messages and 150 photos per class per day). A new per-student voice budget is added (default 50 per day). Admins can change the defaults and ceilings at `/admin/kullanim`. `USAGE_RETENTION_DAYS` (default 180) controls how long usage records are kept.
- **Assessment import and personalization stay off on Vercel** until `ASSESSMENTS_ENABLED=1` (import and dashboard) and, separately, `PERSONALIZATION_ENABLED=1` (results shaping AI replies). Don't set `PERSONALIZATION_ENABLED` without consent records, school authorization and a lawful basis. Set `ASSESSMENT_RETENTION_DAYS` to the school's decision before importing real results; the default of 365 is provisional, and the hourly cleanup applies it.
- **Photos stay off on Vercel** until both are configured (nothing in this repository does it):
  1. In Vercel, **Storage → Create → Blob**, choose **Private** access (it can't be changed later), and connect it to the project. The SDK then authenticates with OIDC; alternatively set `BLOB_READ_WRITE_TOKEN`.
  2. Set `IMAGE_STORAGE=vercel-blob` and `STUDENT_IMAGES_ENABLED=1`.

  Do this only after the school has approved storing student photos (policy, retention, lawful basis). Private Blob storage and operations are billed by Vercel; check the plan's limits first. Without `IMAGE_STORAGE=vercel-blob`, Vercel never uses local files (they would be lost between invocations).
- **Retention runs as soon as this code is live:** the hourly automatic cleanup deletes web robot conversations and physical-robot history older than 30 days (or the env values). Set `CONVERSATION_RETENTION_DAYS` / `ROBOT_HISTORY_RETENTION_DAYS` to the school's decision *before* deploying. Leave `TRANSCRIPT_ACCESS_ENABLED` unset until a privacy policy and lawful basis are approved.
- Optional daily schedule (not committed): add `{"crons":[{"path":"/api/cron/retention","schedule":"0 3 * * *"}]}` to `vercel.json` and set `CRON_SECRET` in Vercel; Vercel then calls the route with `Authorization: Bearer $CRON_SECRET`.
- `/api/robot/talk` and `/api/companion/talk` allow 120 s (`maxDuration`). This needs Fluid compute (on for this project, checked 2026-10-29). The Pi gives up after `ROBOT_REQUEST_TIMEOUT_SECONDS` (default 75); set it to 125 in `raspberry-pi/.env` to use the whole window.
- Keep dependencies patched: `npm audit` now and then. (Next.js was upgraded to 16.4.3 before the first commit because 16.4.0 had critical security advisories.)

## Troubleshooting

| What you see | Cause and fix |
|---|---|
| Build fails: `DATABASE_URL is not set` | Neon isn't connected to the project yet (step 3). Connect it, then Redeploy. |
| Sign-in fails, logs mention `BETTER_AUTH_SECRET` | The variable is missing or was added after the deployment. Add it and Redeploy (environment variables apply to new deployments only). |
| Pages show an error; Vercel logs say `relation "user" does not exist` | Migrations weren't run against production (step 5). |
| New users never get the verification email | No email provider is set (`RESEND_API_KEY`, or `SMTP_USER` + `SMTP_PASSWORD`), or the domain isn't verified in Resend (without one, Resend only delivers to your own Resend account email). With Gmail, the password must be an App Password, and the logs show `Invalid login` when it isn't. |
| Robot: `Robot kimliği veya anahtarı geçersiz` | It's still using the local device ID/token. Production needs its own robot (step 7). |
| Robot gets `401` with an HTML page | `ROBOT_API_URL` is a protected preview address. Use the production address. |
| Robot: `Konuşma servisi yapılandırılmamış` | `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` are missing in Vercel. Add them and Redeploy. |
| Logs show `SECURITY WARNING: The SSL modes 'prefer', 'require'…` | Harmless. It comes from the database driver; the connection *is* encrypted and verified. |
