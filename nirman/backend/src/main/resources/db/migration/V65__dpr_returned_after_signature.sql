-- Nirman — a signed report sent back by the office, and what happens to the work it claimed.
--
-- ---------------------------------------------------------------- what changes
-- Until now the last person who could send a report back was the engineer, and only while it
-- was still on his desk. Once he signed it the document was closed to correction: VERIFIED and
-- APPROVED were both the end of the line, and a report the office read a week later and found
-- wrong — the wrong day's weather, a quantity the tape did not agree with, a photograph of the
-- wrong face — could only be argued about, because nothing could reopen it.
--
-- So the office may send a signed report back, before or after its own approval. It goes to
-- REJECTED like a report the engineer returned — editable by both authors, resubmittable, and
-- then signed again — and `revision` counts how many times that has happened, exactly as
-- `expenses.revision` counts a re-opened bill. `returned_at` and `returned_by` say who sent it
-- back and when; the reason it was sent back is already `rejection_reason`.
--
-- **The signature comes off with it.** verified_at, verified_by, approved_at and approved_by
-- are cleared when a signed report is returned: a report printed while it is back with the
-- site must not draw the engineer's signature under figures he is about to be asked to change,
-- and the office's countersignature has been withdrawn by the office's own act.
--
-- ---------------------------------------------------------------- the measurement book
-- The engineer's signature is what posted the measured quantities. A report sent back after it
-- has to take them out again, or the corrected report would either double-claim the work on
-- its second signature or — worse, and what uq_boq_entry_dpr_item would have done silently —
-- be skipped as "already posted" and never claim the corrected figure at all.
--
-- They are taken out the only way the measurement book allows anything to move: by a row. A
-- withdrawal is a negative entry, dated the same day, carrying the same dpr_id and pointing at
-- the entry it reverses through `reverses_entry_id`. Both rows stay. The line's history then
-- reads "DPR 12: +40 / DPR 12: −40, sent back / DPR 12: +35", which is what happened.
--
-- `dpr_revision` on the entry is which signature of the report posted it. The unique index is
-- rebuilt over (dpr_id, boq_item_id, dpr_revision), so one signature still claims each line
-- exactly once — a double click is still a no-op — and the next signature is allowed to claim
-- it afresh. A second index keeps a withdrawal to one per entry, so sending a report back twice
-- cannot take the same quantity out twice.
--
-- ---------------------------------------------------------------- no new permission
-- Sending a signed report back is `dpr:approve`. The office's approval is the decision that a
-- signed document is accepted; deciding instead that it is not, and needs correcting, is the
-- same question answered the other way by the same person. A separate permission would let an
-- organisation grant the refusal to somebody who cannot give the acceptance, and the engineer
-- is deliberately not given it: he sends back what is still on his desk, and a report he has
-- signed is no longer his to open.

ALTER TABLE daily_progress_reports
    ADD COLUMN revision    integer NOT NULL DEFAULT 0,
    ADD COLUMN returned_at timestamptz,
    ADD COLUMN returned_by uuid REFERENCES users(id);

COMMENT ON COLUMN daily_progress_reports.revision IS
    'How many times the report was sent back after a signature. Each signature posts to the '
    'measurement book under its own revision; the previous revision''s claims are withdrawn '
    'when it is returned.';
COMMENT ON COLUMN daily_progress_reports.returned_at IS
    'When the report was last sent back — by the engineer from SUBMITTED, or by the office '
    'from VERIFIED or APPROVED. Cleared at the next handover, with rejection_reason.';

-- The engineer's return used to record who sent it back in verified_by, the only decider
-- column there was. Those rows are carried onto the column that now says it, so a REJECTED
-- report names who returned it whichever desk it came back from.
UPDATE daily_progress_reports
   SET returned_by = verified_by, returned_at = verified_at
 WHERE workflow_status = 'REJECTED' AND returned_by IS NULL;

-- V9's rule was "a decided report names its decider", written when the only decision was the
-- engineer's and the only column was his. A signed report the office sends back has its
-- signature withdrawn — verified_by is cleared — so the rule is restated on the two columns
-- that now carry the two acts: a VERIFIED report has a verifier, a REJECTED one has a returner.
ALTER TABLE daily_progress_reports DROP CONSTRAINT ck_dpr_decided_by;
ALTER TABLE daily_progress_reports ADD CONSTRAINT ck_dpr_decided_by
    CHECK ((workflow_status <> 'VERIFIED' OR verified_by IS NOT NULL)
       AND (workflow_status <> 'REJECTED' OR returned_by IS NOT NULL));

ALTER TABLE boq_progress_entries
    ADD COLUMN dpr_revision      integer NOT NULL DEFAULT 0,
    ADD COLUMN reverses_entry_id uuid REFERENCES boq_progress_entries(id);

COMMENT ON COLUMN boq_progress_entries.dpr_revision IS
    'Which signature of the report posted this claim. Meaningless when dpr_id is null.';
COMMENT ON COLUMN boq_progress_entries.reverses_entry_id IS
    'Set on a withdrawal: the claim this negative row takes out, because the report it came '
    'from was sent back after signature. Both rows stay.';

-- A withdrawal reverses one entry and takes the opposite quantity out. Refused here for the
-- write that never goes through BoqProgressService.
ALTER TABLE boq_progress_entries ADD CONSTRAINT ck_boq_entry_reversal_negative
    CHECK (reverses_entry_id IS NULL OR quantity < 0);

DROP INDEX uq_boq_entry_dpr_item;
CREATE UNIQUE INDEX uq_boq_entry_dpr_item
    ON boq_progress_entries (dpr_id, boq_item_id, dpr_revision)
    WHERE dpr_id IS NOT NULL AND reverses_entry_id IS NULL;

COMMENT ON INDEX uq_boq_entry_dpr_item IS
    'One claim per work item per signature of a DPR. A second verification of the same '
    'revision is a no-op; a report signed again after being sent back claims afresh.';

CREATE UNIQUE INDEX uq_boq_entry_reversal
    ON boq_progress_entries (reverses_entry_id)
    WHERE reverses_entry_id IS NOT NULL;

COMMENT ON INDEX uq_boq_entry_reversal IS
    'A claim is withdrawn once. Sending the report back twice cannot take it out twice.';
