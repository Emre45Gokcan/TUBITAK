# Ethical research protocol (draft for a future study)

Status: **draft. No study has started; no real student is enrolled or assigned to a group.** The
platform does not assign students to research groups, and must not do so automatically.

This draft lists what has to be in place before a study comparing condition A (fixed persona) and
condition B (teacher-supervised adaptive agent) can begin. Legal references must be confirmed by the
school's data protection contact and the ethics committee for the versions in force. Nothing here is
legal advice.

## 1. Approvals before any data collection

- **School:** written approval from the school administration, and agreement of the participating
  teachers, including their workload.
- **Ministry:** research permission under the Ministry of National Education's procedure for
  research in schools (at the time of writing, the circular on research, competition and social
  activity permissions; confirm the version in force), through the provincial or district
  directorate.
- **Ethics committee:** approval from an ethics committee for research with human participants, for
  example the partner university's committee, as required by the funding programme. TÜBİTAK
  generally requires ethics committee approval for projects with human participants; confirm with
  the current call text.
- **Personal data (KVKK, Law No. 6698):**
  - the school is the data controller, and the platform operator a processor under a written
    agreement;
  - the data protection contact reviews the information texts, the lawful basis and consent;
  - AI providers are located abroad, so the cross-border transfer rules (KVKK Article 9, as amended)
    and the providers' data-processing terms must be covered before any student data reaches them.
- **Pre-registration** of hypotheses and the analysis plan
  (see [learning-outcomes-measurement.md](learning-outcomes-measurement.md)).

## 2. Participant information

- **Separate, plain-language information sheets:**
  - for students: age-appropriate, in Turkish;
  - for parents or guardians;
  - for teachers.
- **Content:**
  - the purpose of the study and the conditions, in neutral wording;
  - what data is collected: messages, mini-assessment answers and results, usage logs, and photos only
    if they are part of the study;
  - who can see it: the teacher, gated transcript access, the research team (pseudonymised);
  - that messages are processed by an AI provider abroad;
  - retention periods, the right to withdraw at any time without consequences, the alternatives, and
    contacts;
  - that the AI may be wrong, is not a teacher, and never sets grades;
  - how risky messages are handled, matching the approved safeguarding procedure
    ([safeguarding.md](../safeguarding.md)).

## 3. Consent and assent

- **Students under 18:** written informed consent from a parent or guardian, plus the student's own
  assent. Students who are 18 or older give their own consent.
- **Separate consent for research use** of data, distinct from ordinary platform use. A student may
  use the platform in class without their data being used for research.
- **Records:** the school keeps the consent records. The platform needs a per-student participation
  flag before any research export (**not built**). Withdrawal stops future collection, and the
  student's research data is deleted where the protocol allows.
- **Voluntary participation:** grades, teacher attitude and access to usual teaching never depend on
  participation or condition.

## 4. Study-group assignment

- **Who randomises:** the research lead, outside the platform, at class level (or by unit in a
  crossover). It uses a documented script, a seed sealed before randomisation, and stratification
  agreed in advance. The randomisation record is kept with the protocol.
- **No automatic assignment:** the platform does not assign or move students between groups.
  Teachers configure each class's assignments to the allocated condition (the agent on or off per
  assignment), and `learning_message.support_mode` records what each reply actually used, as a
  fidelity check.
- **Fairness:** no class is left without support. If condition B proves beneficial, it is offered to
  the other classes afterwards.

## 5. Safeguards

- **Safeguarding:** the procedure is approved, and responsible reviewers are designated in
  `/admin/guvenlik`, before any student takes part. Until then, human review stays off; safe replies
  still work.
- **Teacher control:**
  - every adaptive decision is reviewable;
  - teachers can reject or correct (session-only) and switch the agent off immediately;
  - the fixed persona remains the fallback.
- **Kill switches** at platform, class and assignment level. **Budgets** (daily and per run) and
  timeouts stay on.
- **Real Claude planning stays disabled** unless separately evaluated and approved. Every AI-provider
  setting used in the study is recorded.
- **Adverse events:** distressing AI output, safeguarding incidents or data incidents are reported to
  the research lead and the school at once. KVKK breach notification follows the Board's rules (to
  the Board without delay; 72 hours under its current decision; confirm).
- **Stopping rules:** pause the study on any serious safeguarding incident, systematic harmful output,
  a data breach, or a request by the school or the ethics committee.

## 6. Data management

- **Minimisation:** only the variables in the analysis plan.
- **Pseudonymisation:** study ids, and the key held by the school.
- **Access:** limited to named researchers. Research analyses use synthetic or pseudonymised data
  only. Researcher accounts on the platform see synthetic evaluations only.
- **Retention:** platform retention (conversations 30 days, mini assessments 90 days) stays in
  force. Research data retention is set in the protocol and approved by the committee.
- **Publication:** aggregated results only, with small cells suppressed (n ≥ 5). No quotes that could
  identify a student. Negative and null results are reported too.
- **Official records:** research data never enters official records, and official grades are never
  used beyond what consent covers.

## 7. Roles

| Role | Responsibility |
|---|---|
| Principal investigator | Protocol, approvals, randomisation, analysis, reporting |
| School administration | Approval, consent records, data controller duties, safeguarding procedure |
| Designated safeguarding reviewer(s) | Review under the approved procedure |
| Teachers | Teaching, agent configuration per allocation, decision review, blind scoring of open items |
| Platform operator | Processor duties, security, retention, audit, no automatic group assignment |

## 8. Checklist before the first participant

- [ ] Ministry permission, ethics committee approval and school approval are on file.
- [ ] The KVKK review is complete: information texts, lawful basis, processor agreement, cross-border transfer.
- [ ] Consent and assent are collected; the participation flag and research export are built and reviewed.
- [ ] The safeguarding procedure is approved and reviewers are designated (human review on).
- [ ] Transcript access policy and basis are approved, if teachers will read transcripts.
- [ ] Pre-registration is published, and the randomisation record is sealed.
- [ ] Mini-assessment forms are piloted, and scorers are trained and blinded.
- [ ] Retention and deletion periods are set by the school.
- [ ] Synthetic evaluation reports are reviewed (`Docs/research/evaluations/`). They describe system behaviour only; **they cannot prove learning gains.**
