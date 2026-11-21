# Measuring real learning outcomes (plan for a future, approved study)

Status: **design notes only. No study has started; no student is enrolled in one; the platform does
not assign anyone to a condition.** This is a draft for the research team and the ethics committee.
Statistical choices need a methodologist's review, and every legal or institutional point needs the
school's and the ethics committee's confirmation.

The synthetic evaluation (Phase 8C) shows how the two conditions *behave*. Whether students *learn*
better can only be answered with real students, under approval, with valid measures of learning.

## Research question (roadmap)

> What is the effect of teacher-supervised, multiple pedagogical personas and adaptive support based
> on performance data on high-school students' learning gains and independent problem-solving skills?

## Conditions

The roadmap names three:
- **Control:** usual materials and teacher support.
- **A. Fixed AI persona:** the same content and a fixed teaching strategy, with adaptation off.
- **B. Supervised adaptive AI:** strategy adaptation from limited, teacher-permitted results.

A two-arm A versus B study isolates the effect of adaptation. Adding the control arm also answers
whether AI support adds anything over usual teaching. Every arm keeps the same teacher, curriculum
and time on task as far as possible.

## Design options

1. **Cluster randomisation by class.** The research lead randomises whole classes to conditions,
   stratified by grade, school and teacher, using a documented script and a sealed seed, outside the
   platform. Classes avoid contamination between students, but teacher and class effects are
   confounded with condition unless several classes per teacher are spread across arms.
2. **Counterbalanced crossover by unit.** Each class uses A for one unit and B for another, in an
   order randomised across classes. This controls teacher and class effects. The risks are carry-over
   and unit difficulty differences, so units should be matched and a washout considered.

Choose the design with the methodologist, based on the number of classes available.

## Measures

**Primary outcome: learning gain.**
- A **baseline (pre-test)** on the unit's learning objectives, before any support.
- An **immediate post-test** after the unit, on a parallel form.
- A **delayed retention test** 2–4 weeks later, if possible.

Use the Phase 7C mini assessments:
- items are teacher-approved and aligned to the assignment's learning objective;
- versions are immutable, so every student answers exactly the same form;
- scoring is automatic for closed items;
- teachers score open items **blind to condition**. AI score suggestions stay off for research
  scoring.
- Build parallel forms from an item bank and pilot them in non-study classes to match difficulty.

**Secondary outcomes:**
- **Independent problem solving:** an item set answered with the robot off.
- **Process indicators from real logs:** hint usage, the number of turns before an attempt, and
  `learning_message.support_mode` (fixed, adaptive, fallback or safeguard) as a fidelity check that
  each class actually received its condition.
- **The framework's indicators on real traffic:** compliance, fallback rate, refused tool calls and
  cost per turn.
- **Teacher workload:** decisions reviewed and minutes spent.
- **Usability and student experience:** a short validated questionnaire.

More messages or more time is **not** a learning outcome.

## Keeping research data separate from grades

- Mini-assessment results are formative. They are never transferred to official records
  (`assessment_record`); that transfer stays disabled.
- Participation and condition never affect a grade.
- Research analysis uses a separate, pseudonymised export (study ids, no names). It contains only
  consenting students and only the variables in the analysis plan. **This export is not built yet.**

## Analysis (pre-registered)

- Write the analysis plan before data collection (for example on OSF): hypotheses, outcomes, model,
  exclusions, missing-data handling and the smallest effect of interest.
- **Primary model:** the post-test adjusted for the pre-test (ANCOVA), as a multilevel model with
  students nested in classes (a random class effect) and stratification factors as covariates.
  Report effect sizes (Hedges' g) with confidence intervals. For three arms, plan the contrasts in
  advance.
- **Power (illustrative only; to be redone with real parameters):**
  - detecting d = 0.30 at α = 0.05 (two-sided) with 80% power takes about 175 students per arm if
    students were randomised individually;
  - a pre-test correlation of r ≈ 0.6 reduces that by a factor of (1 − r²) ≈ 0.64, to about 112;
  - class randomisation multiplies it by the design effect 1 + (m − 1)·ICC; with 25 students per
    class and ICC = 0.15 that is 4.6, so roughly 515 students (about 21 classes) per arm.

  A crossover design or more classes per teacher can reduce this.
- **Exploratory only:** subgroups (grade, prior achievement), labelled as exploratory.
- **Threats to report:**
  - contamination between classes;
  - novelty and Hawthorne effects;
  - teacher expectations;
  - differential attrition;
  - time on task;
  - test familiarity.

## What the platform needs before a study (not built)

- A **study registry**: the condition per class and unit, entered by the research lead and never
  assigned automatically, with the randomisation record attached.
- **Consent and assent records** and a per-student participation flag. Non-participants keep usual
  teaching with no research data collected.
- A **pseudonymised research export** with small-cell suppression (n ≥ 5) and an audit trail.
- **Scorer blinding** for open items in research mini assessments.
- **Retention** rules for research data, set by the protocol.

See [ethics-protocol.md](ethics-protocol.md) for approvals, information, consent and safeguards.
