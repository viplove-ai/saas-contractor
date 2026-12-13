-- Nirman — work recorded by item (docs/11).
--
-- The site's day has been entered register by register: the muster, the store, the bill book,
-- and the engineer's work lines on the evening report. The work and the men who did it were
-- never tied together, although attendance_records.boq_item_id has waited for it since V1.
--
-- work_logs is that tie: one contract item worked at one site on one day. It carries the
-- supervisor's REPORTED quantity — a report and never a claim. The claim is still the work
-- line on the daily report, which is prefilled from these rows and is the engineer's to
-- correct before he signs; only his signature posts to the measurement book (docs/11,
-- decision 2). One row per site, day and item, so the report has one figure per line to
-- offer and two phones cannot each add half a day's concrete to the same item.
--
-- work_log_labour divides a man's day across the items he worked on. It never creates,
-- edits or prices attendance: the morning roll is still the only attendance, and a man's
-- shares on a day may not exceed his mark there (PRESENT 1, HALF_DAY 0.5) — checked in
-- WorkLogService, because the rule spans three tables. Labour cost per item is derived on
-- read from the frozen wage on the roll times the share; nothing here stores money.
--
-- work_log_trade_counts is the same division for a site whose labour is a contractor's gang
-- counted at the gate: men per trade on the item, with no wage behind them.
--
-- No new permission: writing what the day was is dpr:draft.

CREATE TABLE work_logs (
    id                 uuid PRIMARY KEY,            -- client-generated, offline-safe
    org_id             uuid NOT NULL REFERENCES organisations(id),
    project_id         uuid NOT NULL REFERENCES projects(id),
    site_id            uuid NOT NULL REFERENCES sites(id),
    log_date           date NOT NULL,
    boq_item_id        uuid NOT NULL REFERENCES boq_items(id),
    -- Null is not zero: a day spent shuttering or curing is work on the item with nothing
    -- measurable to show for it.
    reported_quantity  numeric(18,4),
    work_location      varchar(150),
    remarks            text,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    created_by         uuid,
    updated_by         uuid,
    version            bigint NOT NULL DEFAULT 0,
    CONSTRAINT uq_work_log_item_day UNIQUE (site_id, log_date, boq_item_id),
    CONSTRAINT ck_work_log_quantity CHECK (reported_quantity IS NULL OR reported_quantity >= 0),
    CONSTRAINT fk_work_log_site_project FOREIGN KEY (site_id, project_id) REFERENCES sites (id, project_id)
);
CREATE INDEX ix_work_logs_site_day ON work_logs (site_id, log_date);
CREATE INDEX ix_work_logs_item     ON work_logs (boq_item_id, log_date);

CREATE TABLE work_log_labour (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    work_log_id  uuid NOT NULL REFERENCES work_logs(id) ON DELETE CASCADE,
    worker_id    uuid NOT NULL REFERENCES workers(id),
    day_share    numeric(4,3) NOT NULL,
    CONSTRAINT uq_work_log_labour_worker UNIQUE (work_log_id, worker_id),
    CONSTRAINT ck_work_log_labour_share CHECK (day_share > 0 AND day_share <= 1)
);
CREATE INDEX ix_work_log_labour_worker ON work_log_labour (worker_id);

CREATE TABLE work_log_trade_counts (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    work_log_id        uuid NOT NULL REFERENCES work_logs(id) ON DELETE CASCADE,
    skill_category_id  uuid NOT NULL REFERENCES skill_categories(id),
    head_count         int NOT NULL,
    CONSTRAINT uq_work_log_trade UNIQUE (work_log_id, skill_category_id),
    CONSTRAINT ck_work_log_trade_count CHECK (head_count > 0)
);

COMMENT ON TABLE work_logs IS
    'One contract item worked at one site on one day, with the supervisor''s reported quantity. Prefills the daily report''s work lines; never claims. See V66 header and docs/11.';
COMMENT ON TABLE work_log_labour IS
    'A named worker''s share of his day on one work log. Never attendance and never money. See V66 header.';
COMMENT ON TABLE work_log_trade_counts IS
    'Men per trade on one work log, for a site whose labour is counted rather than mustered. See V66 header.';
