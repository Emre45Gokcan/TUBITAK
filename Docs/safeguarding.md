# Safeguarding for risky student messages (Phase 8B)

Status: **technical workflow built; human review off until the school configures and approves it.**
This document describes what the platform does, and the procedure a school-designated responsible
adult follows once the school has approved one. The legal and pedagogical decisions (who reviews,
how fast, which outside services are contacted, how records are kept) are the school's, together
with its guidance counsellor and data protection contact. Nothing here replaces the school's own
child protection procedure.

## What the platform does by default

1. **Detection.** Every message to the web robot is checked against a small, fixed list of Turkish
   phrases (`src/lib/safeguarding.ts`). The check also works when Turkish letters are left out. There
   are four categories:
   - self-harm;
   - violence or abuse against the student;
   - harm to others;
   - acute distress or bullying.

   Phrases are used instead of single words, and academic uses ("hücre intiharı", "apoptoz") are
   excluded. It is a safety net, not a diagnosis: it will miss messages and sometimes match harmless
   ones.
2. **Safe reply.** When a message matches:
   - no AI is called and the agent does not run;
   - the student gets a fixed, pre-written reply, which thanks them, says they are not alone, and
     asks them to talk to a trusted adult (their teacher, the school counsellor or a family member);
   - for danger, the reply gives 112, and for violence or abuse also ALO 183;
   - the reply is stored like any other reply, with `support_mode = 'safeguard'`, and follows the
     conversation's retention.
3. **Nothing else, until the school decides.** While human review is off (the default):
   - no safeguarding record is created and nobody is notified;
   - the reply never says or implies that anyone is watching;
   - the conversation stays as private as any other: transcript access remains gated by the admin
     switch and is audited.
4. **No automatic outside notification, ever.** The platform does not contact parents, the police,
   social services or anyone else. Contacting outside parties is a human decision under the school's
   procedure.

Admins can switch safe replies off at `/admin/guvenlik`; the messages then take the normal chat
path. This is not recommended.

## Turning human review on (school decision)

Human review means that matched messages are recorded so that designated adults can follow up. The
admin page `/admin/guvenlik` enables it only when both of these hold:

- **The procedure's basis is recorded:** at least 20 characters, for example "Okul güvenlik
  prosedürü, müdür onayı 2026/14, rehber öğretmen: …";
- **At least one reviewer is designated.** Reviewers must be active admin accounts; the school gives
  its designated adult (for example the guidance counsellor) an admin account for this purpose.

Once it is on:

- **The safe reply changes:** it adds one honest sentence, "Okulunun belirlediği bir sorumlu, okulun
  onaylı prosedürüne göre bu mesajı görebilir."
- **A record is created** for each matched message in an assignment or class chat
  (`safeguarding_event`). It holds the student, class, category, time and status, but not the
  message text. Teacher previews are never recorded.
- **Only designated reviewers see the records,** and only while review is on. Other admins and
  teachers see neither the list nor the messages.
- **The audit log** gets the settings change (on/off and the number of reviewers; never the
  procedure text), every view of a record and every review outcome. It holds ids and codes only,
  never message text.

Switching review off hides the records again and stops new ones. The existing records expire with
their conversations.

## Procedure for the designated responsible adult

Follow the school's approved procedure. The platform supports these steps:

1. **Check the list.** Open `/admin/guvenlik` regularly, at the frequency the school's procedure
   sets. Open records are listed first, with date, class, student and category.
2. **Open a record.** *İncele* shows only the flagged message and the fixed reply it got, not the
   rest of the conversation. Opening it is audited. If more context is really needed, the
   transcript is available only through the separate, admin-gated and audited transcript access,
   and only where the school's procedure allows it.
3. **Act under the school's procedure.** For example: talk with the student, involve the guidance
   counsellor, or start the school's child protection procedure. In an emergency, follow the
   school's emergency steps (112) without waiting for the platform.
4. **Record the outcome as a code:**
   - *student supported*;
   - *referred to the counsellor*;
   - *school procedure started*;
   - *false match*;
   - *other*.

   Keep detailed notes in the school's own record system, not in the platform: the platform keeps
   only the code.
5. **Mind the retention.** A record is deleted together with its conversation: after the class's
   retention period (30 days by default), or when a deletion request is completed. The school's own
   records are not affected. Follow up within the retention period.

## Privacy and limits

- **Records:** they hold the category, not the message. The message stays in the conversation and
  follows its retention, deletion requests and export rules. The student's own export contains
  their messages and the safe replies, but not the safeguarding records (see
  [data-access-requests.md](data-access-requests.md)).
- **Physical robot:** the physical robot does not use this workflow (no per-student identity).
  Don't use it for one-to-one student conversations.
- **Before human review is switched on**, the school decides:
  - who the designated adults are, and their response times;
  - what students and parents are told;
  - the lawful basis;
  - how the school's own records are kept.

  Until then, keep human review off. The safe replies still work.
- **Open items:**
  - the phrase list should be reviewed with the school's guidance counsellor;
  - real student messages must not be used to test it;
  - there is no per-class reviewer assignment and no notification inside the platform (by design:
    nothing is pushed anywhere).
