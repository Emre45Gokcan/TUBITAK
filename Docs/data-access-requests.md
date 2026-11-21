# Authorized data-access requests (process)

Status: **documented process, not automated.** It covers data a student (or, for a minor, a parent
or legal guardian) is entitled to see but that the platform's normal self-service views and export
deliberately leave out. It must be reviewed by the school's data protection contact before real
student data is used. KVKK (Law No. 6698) gives data subjects the right to learn whether and which
personal data are processed (Article 11) and requires the data controller (the school) to answer an
application as soon as possible and within 30 days at the latest, free of charge in principle
(Article 13). The legal assessment remains the school's.

## What students get without a request

- **Verilerim page** (`/ogrenci/verilerim`): stored conversations per class, photos, official
  assessment results, mini-assessment submissions (counts), and deletion requests.
- **Export** (*Konuşmalarımı indir*, JSON):
  - conversations with photo download links and cited sources;
  - official assessment results;
  - usage counts;
  - mini-assessment submissions. Their own answers are always included; scores and teacher
    feedback only once the teacher has released results.
- **Deletion requests:** conversations and mini-assessment submissions (by class or all). Official
  assessment results are deleted only when the student includes them and an administrator approves.

## What is deliberately left out of the normal views and export

| Data | Why it is withheld from self-service |
|---|---|
| AI score and feedback suggestions on written answers (`quiz_response.ai_score`, `ai_feedback`) | Provisional suggestions for the teacher, never a grade; showing them as results would present them as an assessment of the student |
| Teacher scores and feedback not yet released (manual release mode) | The teacher controls when results are shared (pedagogical timing) |
| Teacher reviews of robot replies (`response_review`) and notes | Teacher working notes about AI replies, not about the student |
| Agent decision records, session plans and teachers' reviews of decisions (`agent_decision`, `agent_plan`, `agent_decision_review`) | Records of how the platform adapted help, for teacher supervision. They hold codes and server summaries (including result ranges), not the student's words, and are not an assessment of the student. Students only see *that* a reply was adapted |
| Safeguarding records (`safeguarding_event`) | Exist only under the school's approved review procedure. They hold the category and the reviewer's outcome code; access follows the school's safeguarding procedure ([safeguarding.md](safeguarding.md)) |
| Audit log entries that name the student as actor or target (`audit_event`) | Security records; hold ids and counts only |
| Server logs | Operational; no content is logged by design |

These records are still personal data. A student or guardian can ask for them through the
process below.

## Process

1. **Application.** The student or guardian applies to the school administration in writing (the
   school's KVKK application channel), saying what they want to access. The platform does not take
   these applications itself.
2. **Identity and authority.** The school verifies the applicant's identity and, for a guardian,
   their authority. For a minor, the school decides whether the student or the guardian receives
   the answer.
3. **Authorization.** A platform administrator (role `admin`), authorized by the school for this
   request, prepares the answer. Teachers do not handle these requests.
4. **Extraction (read-only).** The administrator collects the student's records with read-only
   queries on the production database, filtered by the student's user id, never by name. Scope:
   - mini assessments: `quiz_attempt` and `quiz_response` (including `ai_score`, `ai_feedback`,
     unreleased `teacher_score` and `teacher_feedback`), with the question text from `quiz_version`;
   - conversations and their related rows if asked: `learning_session`, `learning_message`,
     `message_source`, `personalization_decision`, `student_image`, `response_review`, and the agent
     records `agent_decision`, `agent_plan` and `agent_decision_review` (codes; reviewers' notes are
     the teacher's and are included only if the school decides they fall within the request);
   - `safeguarding_event` rows only together with the school's safeguarding lead, under the school's
     procedure;
   - official results: `assessment_record`, `assessment_correction`;
   - `audit_event` rows where `actor_id` or `target_id` is the student's id (or ids of their records);
   - `usage_event` rows of the student.

   No other student's data may be included. Rows of classmates are excluded even when they share a
   class or quiz.
5. **Labelling.** AI suggestions are delivered labelled as "yapay zekâ önerisi — öğretmen onayı
   değildir; not ya da ölçme sonucu değildir". Unreleased teacher scores are labelled as not yet
   shared by the teacher.
6. **Delivery.** The answer is delivered through the school's secure channel (not e-mail
   attachments in clear text), within the legal deadline, and the school keeps the record that the
   request was answered.
7. **Record.** Until the platform has a request log of its own, the school records the request
   (date, applicant, scope, date answered) in its KVKK register. The administrator must not copy the
   extracted data anywhere else and deletes working copies after delivery.

## Before real use (open items)

- The school's data protection contact approves this process, the application channel and the
  guardian rules.
- An admin-side, audited "authorized access export" tool replaces the manual queries in step 4 (not
  built yet).
- Retention periods (conversations 30 days, mini-assessment submissions 90 days, official results
  365 days, usage records 180 days) are development defaults and need the school's decision.
