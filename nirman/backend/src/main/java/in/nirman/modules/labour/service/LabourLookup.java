package in.nirman.modules.labour.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * The labour module's read API for the DPR and the dashboards, in the shape they roll up.
 *
 * <p>The same boundary {@link in.nirman.modules.project.service.SiteLookup} draws for sites:
 * a daily progress report needs a handful of facts about one site's attendance on one day,
 * and it gets them here rather than reaching into {@code AttendanceRecordRepository}.</p>
 *
 * <h2>Why the cost comes back split by whether it is verified</h2>
 *
 * <p>Hours are recomputed on every save, but the <b>wage is frozen at verification</b>
 * (docs/09, and {@code AttendanceRecord.freezeWage}). So the money on an unverified row is
 * provisional: it was computed against whatever rate happened to be in force when the
 * supervisor typed the day, and verification may resolve a different one. A DPR prepared the
 * same evening therefore quotes a labour cost that is honest only if it says which part of
 * it nobody has signed for yet — and a dashboard that folded the two together would report a
 * project cost that moves by itself overnight.</p>
 */
public interface LabourLookup {

    /**
     * One site's attendance on one day.
     *
     * @param presentCount   men who worked, half-days included — the head count a DPR reports
     * @param cost           wage plus overtime over every live row, verified or not
     * @param unverifiedCost the part of {@code cost} still waiting on an engineer, so a
     *                       reader can tell a signed figure from a provisional one
     * @param groups         the same total broken down the way a DPR's labour table prints it
     * @param boqItemIds     work items men were booked against that day. A DPR prefills its
     *                       work-item rows from these, because a line somebody's time was
     *                       charged to is a line somebody worked on.
     */
    record LabourDay(
            LocalDate date,
            int presentCount,
            int absentCount,
            BigDecimal regularHours,
            BigDecimal overtimeHours,
            BigDecimal cost,
            BigDecimal unverifiedCost,
            int recordCount,
            int unverifiedCount,
            List<LabourGroup> groups,
            List<UUID> boqItemIds) {
    }

    /**
     * A row of the DPR's labour table: how many of one trade, under one contractor, for how
     * long. Skill and contractor together because that is how the muster is read on site —
     * "six masons under Karam Singh" is one line, and splitting it by either alone loses the
     * other.
     */
    record LabourGroup(
            UUID skillCategoryId,
            String skillCategoryName,
            UUID labourSupplierId,
            String labourSupplierName,
            int headCount,
            BigDecimal regularHours,
            BigDecimal overtimeHours,
            BigDecimal cost) {
    }

    /**
     * The same figures over a period, for the dashboards.
     *
     * @param manDays        present days plus half a day for each half-day, which is what a
     *                       productivity figure has to divide by
     * @param pendingVerification rows a supervisor has submitted and nobody has signed —
     *                            the number a site dashboard exists to make visible
     */
    record LabourPeriod(
            LocalDate from,
            LocalDate to,
            BigDecimal manDays,
            BigDecimal regularHours,
            BigDecimal overtimeHours,
            BigDecimal cost,
            BigDecimal verifiedCost,
            int pendingVerification,
            int daysWithAttendance) {
    }

    /** One day's labour cost, for a dashboard trend line. */
    record DailyCost(LocalDate date, BigDecimal cost) {
    }

    /**
     * Men on site under a labour contractor, counted rather than marked.
     *
     * <p>Separate from {@link LabourDay} on purpose, and it carries <b>no cost</b>. These men
     * have no worker record and no wage rate — the contractor bills for the work — so any
     * money attached here would be invented. A DPR prints the counts beside the muster-roll
     * labour and adds nothing of theirs to the day's cost.</p>
     *
     * <p>Hours it does carry, and they are unpriced for the same reason. They are recorded
     * where the site knows them and left out where it does not, which is why they are
     * nullable rather than zero.</p>
     *
     * @param manHours the day's man-hours over the trades that recorded hours, or zero if
     *                 none did
     */
    record OutsourcedDay(
            LocalDate date,
            boolean enabled,
            int headCount,
            BigDecimal manHours,
            List<OutsourcedGroup> groups) {
    }

    /**
     * @param hours    hours each man of the trade worked, or null if nobody recorded them
     * @param manHours {@code hours} times {@code headCount}, or null for the same reason
     */
    record OutsourcedGroup(
            UUID skillCategoryId,
            String skillCategoryName,
            UUID labourSupplierId,
            String labourSupplierName,
            int headCount,
            BigDecimal hours,
            BigDecimal manHours) {
    }

    /** No permission check: the caller has already passed the one that got it here. */
    OutsourcedDay outsourced(UUID siteId, LocalDate date);

    /**
     * The same counts over a period, for a site report.
     *
     * <p>Carries <b>no cost</b>, for the reason {@link OutsourcedDay} carries none: these men
     * have no wage rate behind them and the supplier bills for the work. What a month of them
     * adds up to is head-days and man-hours, and neither of those multiplies by anything
     * here.</p>
     *
     * <p>{@code headDays} rather than a head count, because a head count is a fact about one
     * day and there is no honest way to add thirty of them into one. Eleven masons every day
     * for a fortnight is 154 head-days and eleven men, and the report says both — the peak
     * beside the sum, so that the sum is never mistaken for how many people were there.</p>
     *
     * @param manHours       man-hours over the days that recorded hours. Days that recorded
     *                       none contribute nothing rather than dragging it down as zeros,
     *                       which is why {@code daysWithoutHours} is beside it.
     * @param daysCounted    days in the range carrying counts at all
     * @param daysWithoutCount days in the range with nothing written down — the same gap
     *                       {@link #daysWithoutAttendance} reports for a muster-roll site
     */
    record OutsourcedPeriod(
            LocalDate from,
            LocalDate to,
            boolean enabled,
            int headDays,
            int peakHeadCount,
            BigDecimal manHours,
            int daysCounted,
            int daysWithoutCount,
            int daysWithoutHours,
            List<OutsourcedTrade> trades) {
    }

    /**
     * One trade under one supplier, summed over the period.
     *
     * <p>Its own record rather than {@link OutsourcedGroup} because the hours mean a different
     * thing: a group's {@code hours} is what each man worked that day, and a fortnight of those
     * added together is not a number anybody can read. Only the man-hours survive the sum.</p>
     */
    record OutsourcedTrade(
            UUID skillCategoryId,
            String skillCategoryName,
            UUID labourSupplierId,
            String labourSupplierName,
            int headDays,
            /** Null when no day of this trade's had hours written against it. Not zero. */
            BigDecimal manHours,
            int daysCounted) {
    }

    /** No permission check: the caller has already passed the one that got it here. */
    OutsourcedPeriod outsourcedPeriod(UUID siteId, LocalDate from, LocalDate to);


    /** No permission check: the caller has already passed the one that got it here. */
    LabourDay day(UUID siteId, LocalDate date);

    /**
     * One man's paid mark at a site on a day, as the work log needs it: who he is and how
     * much of a day he can be divided across items.
     *
     * @param dayUnits 1 for PRESENT, 0.5 for HALF_DAY. Absent and leave rows are left out —
     *                 a man who did not work has no day to divide.
     */
    record WorkerMark(
            UUID workerId,
            String workerName,
            String workerCode,
            UUID skillCategoryId,
            BigDecimal dayUnits) {
    }

    /**
     * The paid marks on one site's roll for one day. No permission check: the caller has
     * already passed the one that got it here.
     */
    List<WorkerMark> paidMarks(UUID siteId, LocalDate date);

    LabourPeriod period(UUID siteId, LocalDate from, LocalDate to);

    /**
     * The period's cost bucketed by day, in one pass over the rows rather than one call per
     * day — a month-long trend must not cost a month's worth of round trips.
     *
     * <p>{@code siteId} null means every site in the organisation.</p>
     */
    List<DailyCost> dailyCost(UUID siteId, LocalDate from, LocalDate to);

    /** Dates in the range with no live attendance row at all — a data-quality question. */
    List<LocalDate> daysWithoutAttendance(UUID siteId, LocalDate from, LocalDate to);

    /**
     * One day a labour supplier had men on one site.
     *
     * <p>The answer to "where have I used him", which is the question the supplier register
     * cannot answer on its own — the record of use is made by the supervisor's day, not by
     * anything on the supplier.</p>
     *
     * @param manHours head count times hours each, or null on a day nobody noted hours.
     *                 Null is not zero, and no money follows from it either way: the
     *                 supplier bills for the work.
     */
    record SupplierEngagement(
            UUID siteId,
            String siteCode,
            String siteName,
            LocalDate date,
            int headCount,
            BigDecimal manHours,
            boolean supplierPresent,
            String representativeName) {
    }

    /**
     * Every day this supplier's men were on any site, newest first.
     *
     * <p>Unnarrowed by site assignment on purpose: this is a question about a supplier's
     * engagement rather than about a site's work, and the permission that reaches it
     * ({@code vendor:balance:manage}) belongs to roles that see the whole company anyway.</p>
     */
    List<SupplierEngagement> supplierEngagements(UUID labourSupplierId);
}
