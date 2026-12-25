-- Nirman — the daily report asks less, and answers two things it could not (2026-12-25).
--
-- 1. "No material received today" is an answer. An empty list of deliveries read the same
--    whether the gate was quiet or nobody had looked, so the supervisor now says which. Null
--    is "not answered", which is what every report written before the question means. The
--    store stays the authority: a delivery booked for the day clears the answer (DprService).
--
-- 2. Work with no contract line behind it. work_logs held contract items only, so a site
--    clearance or a repair the department asked for had nowhere to be recorded. An ad hoc log
--    carries its own words and unit in place of the item. It can never claim: the measurement
--    book takes a line only through boq_item_id, and an ad hoc log has none.
--
-- 3. The expense heads named from the site are retired from the picker. They were typed one
--    bill at a time and had become a hundred phrases nobody could choose from. Retired and not
--    deleted: bills are booked under them, and those bills keep the name they were booked with.
--
-- No new permission.

ALTER TABLE daily_progress_reports ADD COLUMN no_material_received boolean;

COMMENT ON COLUMN daily_progress_reports.no_material_received IS
    'True when the site said nothing was delivered that day, false when it said something was, null when nobody answered. Cleared when the store holds a delivery for the day. See V67 header.';

ALTER TABLE work_logs ALTER COLUMN boq_item_id DROP NOT NULL;
ALTER TABLE work_logs ADD COLUMN adhoc_description varchar(500);
ALTER TABLE work_logs ADD COLUMN adhoc_unit_id uuid REFERENCES units(id);

-- A contract item or a description of its own, exactly one; the unit belongs to the second.
ALTER TABLE work_logs ADD CONSTRAINT ck_work_log_item_or_adhoc CHECK (
    (boq_item_id IS NOT NULL AND adhoc_description IS NULL AND adhoc_unit_id IS NULL)
    OR (boq_item_id IS NULL AND length(trim(adhoc_description)) > 0));

-- uq_work_log_item_day does not bind rows with no item, so the same work described twice in a
-- day is refused here instead.
CREATE UNIQUE INDEX uq_work_log_adhoc_day
    ON work_logs (site_id, log_date, lower(adhoc_description))
    WHERE boq_item_id IS NULL;

UPDATE expense_categories
   SET is_active = false, version = version + 1
 WHERE provisional AND is_active;
