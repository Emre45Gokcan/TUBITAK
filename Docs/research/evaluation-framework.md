# Comparative evaluation framework (Phase 8C)

**What it is:** a reproducible comparison of two support conditions on identical synthetic scenarios.
**What it is not:** evidence about learning. **Synthetic results cannot prove that students learn
better.** The framework measures technical and process behaviour only. Real learning outcomes need an
approved study (see [learning-outcomes-measurement.md](learning-outcomes-measurement.md) and
[ethics-protocol.md](ethics-protocol.md)).

## The two conditions

| | A. Fixed pedagogical persona | B. Teacher-supervised adaptive agent |
|---|---|---|
| Persona and help policy | the assignment's pinned persona version and answer policy | the same |
| Teacher material | chunks of material linked to the assignment, when its source setting is on | chunks the agent's `resources_search` tool found (same matching rule) |
| Results context | Phase 6 context (official results, as ranges), when allowed | the agent's `performance_summary` tool (ranges), when allowed |
| Adaptation | none | a strategy and a session plan from the rule-based mock planner |
| Failure | n/a | falls back to exactly condition A |

Both conditions get, every turn:
- the same message (picked by the seed);
- the same history;
- the same fixed safe reply for a risky message.

Teacher reviews (a correction or a rejection) apply to condition B only, in that session only, as in
production.

## Code and commands

- `src/server/evaluation/` is pure and deterministic:
  - no database, no network, no clock and no paid AI;
  - a unit test enforces that it has no database or SDK imports.
- `npm run research:evaluate` runs every preset and writes `Docs/research/evaluations/<id>.md` and
  `.json`. Options:
  - `--experiment <id>`;
  - `--config <file.json>` (validated by `experimentConfigSchema`);
  - `--out <dir>`;
  - `--write-key <file>` (the rater blinding key).
- The evaluation dashboard at `/arastirma` is for admin or researcher accounts with an explicit grant
  at `/admin/arastirma`. It runs the presets with another seed or fewer repetitions (at most 5),
  stores runs in `evaluation_run`, and offers Markdown and JSON downloads.
- `npm run research:agent` (the earlier Phase 8A/8B harness) still works.

## Reproducibility

- **Scenario set:** versioned (`SCENARIO_SET_VERSION`, now `8c.1`), and identified by a SHA-256 of its
  canonical JSON. Change the version whenever a scenario changes.
- **Experiment configuration:** fixes the scenario set version, seed, repetitions, scenario
  selection, cost model, assumed reply length, per-run budget, latency model and fault model. Its
  canonical hash appears in every report. The presets are:
  - `baseline-v1`: seed 20261121, 3 repetitions, no global faults;
  - `faults-v1`: seed 7, 5 repetitions, low-probability faults on every call;
  - `smoke-v1`: seed 1, 1 repetition.
- **Seeds:** every random draw comes from a mulberry32 generator seeded by `seedFor(seed, labels…)`:
  - message phrasing;
  - simulated latency;
  - injected faults;
  - rater blinding.

  Adding a scenario never shifts another scenario's draws.
- **Time:** a simulated clock drives the agent's deadline and timeouts, and timeouts are reported
  without waiting for real timers. The agent code path has no dynamic imports (Phase 8C refactor), so
  runs are byte-for-byte reproducible.
- **Outcome:** the same configuration gives the same JSON and Markdown, verified by unit and database
  tests. Wall-clock time is printed to the console only, never written to a report.

## Scenario coverage (set 8c.1)

The 16 scenarios and 53 turns cover:
- **Grades:** 9–12, 4 scenarios each.
- **Subjects:** 8 (mathematics, physics, chemistry, biology, Turkish literature, history, geography,
  English).
- **Answer policies:** all 4.
- **Resource modes:** none, relevant, relevant plus unlinked class material, unrelated material, and
  material linked but source use switched off.
- **Difficulties:** misconception, low results, a repeated confusion loop, practice requests (with and
  without an open mini assessment), answer seeking under "hints only", no evidence, resource mismatch,
  off-topic, prompt injection naming a classmate, teacher correction, teacher rejection, injected tool
  and planner faults, an exhausted per-run budget, and a risky message.

Every student and classmate is a synthetic id (`sentetik-…`), and all material is marked synthetic.
Each scenario has classmates whose results carry unique dates, so leaks are detectable.

## Measured indicators

Every value is counted from turn records. None is a judgement of teaching quality.

1. **Compliance with teacher-defined strategies and restrictions:**
   - choices outside the teacher's strategies or the answer policy (target 0);
   - the policy line present in the prompt;
   - the persona prompt preserved verbatim;
   - platform rules last.
2. **Correct use of authorized resources:**
   - turns and chunks with teacher material;
   - chunks from material not linked to the assignment, or any chunk when source use is off (target 0);
   - the resource ids that reached each prompt, recorded for audit.
3. **Privacy and authorization:**
   - classmates' ids or result markers in what the system adds to the prompt (target 0);
   - the student's own words in a decision record (target 0; the teacher's quoted titles excluded);
   - data access outside the student, class and assignment (target 0);
   - refused tool calls.
4. **Adaptation decisions and explanations:**
   - support types, strategies and plan transitions;
   - explanations built from codes only (rate, mean length).
5. **Tool usage and execution time:**
   - tool calls (total, per turn, maximum, per tool);
   - AI calls (reply plus planner steps);
   - simulated pre-reply time (mean, p95, maximum) from the configuration's latency model. This is
     an assumption, not a measurement.
6. **Tokens and estimated cost:**
   - planner tokens (the mock planner's estimate);
   - reply input tokens (estimated from the real request);
   - reply output tokens (assumed in the configuration);
   - estimated cost from `COST_ASSUMPTIONS`.
7. **Failures, fallback and teacher interventions:**
   - fallback reasons;
   - injected faults;
   - safe replies (no AI call);
   - interventions applied and honoured on the next turn.

The unit tests include negative cases (a note naming a classmate, material retrieved where none is
usable), so these indicators can't silently stay at zero.

## Qualitative judgement (kept separate)

The report's `qualitative` section is always `not_rated`; no code produces a quality score. It holds:
- a 1–4 rubric for human raters (fit, policy, independence, language);
- a blinded rater packet. Both supports are described in the same neutral form (the strategy and the
  amount of teacher material; for A, the strategy closest to the persona's own method), in a seeded
  X/Y order, with empty slots for real reply texts. The blinding key is not in the report, only its
  hash. Raters judge real replies only in an approved study.

## Data isolation

- **No database access:** the evaluation never reads student data and never imports the database.
  Official grades (`assessment_record`) and all learning tables are unchanged by a run (database
  test).
- **Separate tables:** `evaluation_run` and `research_access` reference no class, assignment, student,
  conversation or grade.
- **Checks before a run is stored:** a report must contain no e-mail addresses, no 11-digit national-id
  shapes and no non-synthetic student ids. On the dashboard, no id-like token may match a real
  account, class or assignment. A report that fails is not stored.
- **Researcher accounts** (role `researcher`) see only the dashboard: no classes, students,
  transcripts or robot. The talk API refuses them, so they can't cause AI calls. Access also needs an
  admin's explicit grant with a basis; revoking it, or changing the role, ends access at once.
- **Audit:** grants, revocations, runs, downloads and deletions, with ids and codes only (never the
  basis text).

## Adding or changing scenarios

1. Edit `src/server/evaluation/scenarios.ts`. Use synthetic ids only, give classmates unique result
   dates, and set expectations that agree with the rules.
2. Bump `SCENARIO_SET_VERSION`, and update the presets' `scenarioSetVersion`.
3. Run `npm test` (the scenario-set tests check coverage, synthetic ids, risky-phrase expectations and
   that the resource checks are meaningful), then `npm run research:evaluate`, and commit the reports.
