package in.nirman.modules.labour.service;

import in.nirman.modules.labour.domain.AttendanceRecord;
import in.nirman.modules.labour.domain.AttendanceStatus;
import in.nirman.modules.labour.domain.WorkflowStatus;
import in.nirman.modules.labour.domain.SiteLabourCount;
import in.nirman.modules.labour.domain.SiteLabourSupplierDay;
import in.nirman.modules.labour.domain.Worker;
import in.nirman.modules.labour.repository.AttendanceRecordRepository;
import in.nirman.modules.labour.repository.SiteLabourCountRepository;
import in.nirman.modules.labour.repository.SiteLabourSupplierDayRepository;
import in.nirman.modules.labour.repository.WorkerRepository;
import in.nirman.modules.masterdata.domain.Vendor;
import in.nirman.modules.masterdata.domain.SkillCategory;
import in.nirman.modules.masterdata.repository.VendorRepository;
import in.nirman.modules.masterdata.repository.SkillCategoryRepository;
import in.nirman.modules.project.service.SiteLookup;
import in.nirman.security.CurrentUserProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * {@link LabourLookup}, computed from the attendance rows themselves rather than from a
 * stored roll-up.
 *
 * <p>That is the whole point of the class. The DPR's exit criterion is that <b>the prefill
 * matches the underlying records exactly</b>, and the only way to keep that true through a
 * late correction, a rejection or a worker added to the muster at five o'clock is to derive
 * the figures on every call. A cached daily total would be a second version of the truth,
 * and the version people would notice is whichever one was wrong.</p>
 */
@Service
@Transactional(readOnly = true)
public class LabourLookupService implements LabourLookup {

    private static final BigDecimal HALF = new BigDecimal("0.5");

    private final AttendanceRecordRepository records;
    private final WorkerRepository workers;
    private final SiteLabourCountRepository labourCounts;
    private final SiteLabourSupplierDayRepository supplierDays;
    private final SkillCategoryRepository skillCategories;
    private final VendorRepository suppliers;
    private final SiteLookup sites;
    private final CurrentUserProvider currentUser;

    public LabourLookupService(AttendanceRecordRepository records, WorkerRepository workers,
                              SiteLabourCountRepository labourCounts,
                              SiteLabourSupplierDayRepository supplierDays,
                              SkillCategoryRepository skillCategories,
                              VendorRepository suppliers,
                              SiteLookup sites,
                              CurrentUserProvider currentUser) {
        this.records = records;
        this.workers = workers;
        this.labourCounts = labourCounts;
        this.supplierDays = supplierDays;
        this.skillCategories = skillCategories;
        this.suppliers = suppliers;
        this.sites = sites;
        this.currentUser = currentUser;
    }

    /**
     * {@inheritDoc}
     *
     * <p>{@code enabled} is answered from the site rather than from whether any rows exist,
     * so the DPR can tell "this site does not work that way" from "this site does, and
     * nobody was counted today" — the second is worth printing as a zero, the first is a
     * section that should not appear at all.</p>
     */
    @Override
    public OutsourcedDay outsourced(UUID siteId, LocalDate date) {
        boolean enabled = sites.require(siteId).usesOutsourcedLabour();
        List<SiteLabourCount> rows = labourCounts.findBySiteIdAndCountDate(siteId, date);
        if (rows.isEmpty()) {
            return new OutsourcedDay(date, enabled, 0, BigDecimal.ZERO, List.of());
        }
        UUID orgId = currentUser.currentOrgId();
        Map<UUID, String> skillNames = skillCategories.findByOrgIdOrderByCode(orgId).stream()
                .collect(Collectors.toMap(SkillCategory::getId, SkillCategory::getName));
        Map<UUID, String> supplierNames = suppliers
                .findByOrgIdAndDeletedAtIsNullOrderByCode(orgId).stream()
                .collect(Collectors.toMap(Vendor::getId, Vendor::getName));

        List<OutsourcedGroup> groups = rows.stream()
                .map(row -> new OutsourcedGroup(row.getSkillCategoryId(),
                        skillNames.get(row.getSkillCategoryId()),
                        row.getLabourSupplierId(),
                        row.getLabourSupplierId() == null
                                ? null : supplierNames.get(row.getLabourSupplierId()),
                        row.getHeadCount(), row.getHours(), row.manHours()))
                .sorted(Comparator.comparing((OutsourcedGroup g) ->
                                g.skillCategoryName() == null ? "" : g.skillCategoryName())
                        .thenComparing(g -> g.labourSupplierName() == null
                                ? "" : g.labourSupplierName()))
                .toList();

        // Summed over the trades that recorded hours; a trade that recorded none contributes
        // nothing rather than dragging the total down as a zero.
        BigDecimal manHours = groups.stream()
                .map(OutsourcedGroup::manHours)
                .filter(java.util.Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        return new OutsourcedDay(date, enabled,
                groups.stream().mapToInt(OutsourcedGroup::headCount).sum(), manHours, groups);
    }

    /**
     * {@inheritDoc}
     *
     * <p>One pass over the period's rows rather than one call per day, for the reason
     * {@link #dailyCost} takes one: a site report reads a month, and a month of round trips is
     * a month of round trips.</p>
     *
     * <p>{@code enabled} is answered from the site, exactly as {@link #outsourced} answers it,
     * so a report can tell "this site does not work that way" from "it does, and nobody wrote
     * anything down". The second is a gap worth naming; the first is a card that should not
     * appear.</p>
     */
    @Override
    public OutsourcedPeriod outsourcedPeriod(UUID siteId, LocalDate from, LocalDate to) {
        boolean enabled = sites.require(siteId).usesOutsourcedLabour();
        List<SiteLabourCount> rows = labourCounts.findBySiteIdAndCountDateBetween(siteId, from, to);

        long rangeDays = Math.max(ChronoUnit.DAYS.between(from, to) + 1, 0);
        if (rows.isEmpty()) {
            return new OutsourcedPeriod(from, to, enabled, 0, 0, BigDecimal.ZERO, 0,
                    (int) rangeDays, 0, List.of());
        }

        // Per day, so the peak is a real day's head count and the sum is head-days. Adding
        // thirty days of head counts into one number and calling it a head count is the one
        // thing this roll-up must not do.
        Map<LocalDate, Integer> headByDay = new LinkedHashMap<>();
        Map<GroupKey, TradeAccumulator> byTrade = new LinkedHashMap<>();
        BigDecimal manHours = BigDecimal.ZERO;
        Set<LocalDate> daysWithHours = new HashSet<>();

        for (SiteLabourCount row : rows) {
            headByDay.merge(row.getCountDate(), row.getHeadCount(), Integer::sum);
            TradeAccumulator trade = byTrade.computeIfAbsent(
                    new GroupKey(row.getSkillCategoryId(), row.getLabourSupplierId()),
                    unused -> new TradeAccumulator());
            trade.headDays += row.getHeadCount();
            trade.days.add(row.getCountDate());
            BigDecimal rowManHours = row.manHours();
            if (rowManHours != null) {
                trade.manHours = trade.manHours == null
                        ? rowManHours : trade.manHours.add(rowManHours);
                manHours = manHours.add(rowManHours);
                daysWithHours.add(row.getCountDate());
            }
        }

        UUID orgId = currentUser.currentOrgId();
        Map<UUID, String> skillNames = skillCategories.findByOrgIdOrderByCode(orgId).stream()
                .collect(Collectors.toMap(SkillCategory::getId, SkillCategory::getName));
        Map<UUID, String> supplierNames = suppliers
                .findByOrgIdAndDeletedAtIsNullOrderByCode(orgId).stream()
                .collect(Collectors.toMap(Vendor::getId, Vendor::getName));

        List<OutsourcedTrade> trades = byTrade.entrySet().stream()
                .map(entry -> new OutsourcedTrade(entry.getKey().skillCategoryId(),
                        skillNames.get(entry.getKey().skillCategoryId()),
                        entry.getKey().labourSupplierId(),
                        entry.getKey().labourSupplierId() == null
                                ? null : supplierNames.get(entry.getKey().labourSupplierId()),
                        entry.getValue().headDays, entry.getValue().manHours,
                        entry.getValue().days.size()))
                .sorted(Comparator.comparing((OutsourcedTrade trade) -> -trade.headDays())
                        .thenComparing(trade -> trade.skillCategoryName() == null
                                ? "\uffff" : trade.skillCategoryName()))
                .toList();

        int daysCounted = headByDay.size();
        return new OutsourcedPeriod(from, to, enabled,
                headByDay.values().stream().mapToInt(Integer::intValue).sum(),
                headByDay.values().stream().mapToInt(Integer::intValue).max().orElse(0),
                manHours, daysCounted, (int) Math.max(rangeDays - daysCounted, 0),
                daysCounted - daysWithHours.size(), trades);
    }

    @Override
    public List<WorkerMark> paidMarks(UUID siteId, LocalDate date) {
        List<AttendanceRecord> live = records.findLiveForDay(siteId, date);
        Map<UUID, Worker> byWorker = workerIndex(live);
        List<WorkerMark> marks = new ArrayList<>();
        for (AttendanceRecord record : live) {
            if (!record.getStatus().isPaid()) {
                continue;
            }
            Worker worker = byWorker.get(record.getWorkerId());
            BigDecimal units = record.getStatus() == AttendanceStatus.HALF_DAY
                    ? new BigDecimal("0.5") : BigDecimal.ONE;
            marks.add(new WorkerMark(record.getWorkerId(),
                    worker == null ? null : worker.getFullName(),
                    worker == null ? null : worker.getWorkerCode(),
                    worker == null ? null : worker.getSkillCategoryId(),
                    units));
        }
        return marks;
    }

    @Override
    public LabourDay day(UUID siteId, LocalDate date) {
        List<AttendanceRecord> live = records.findLiveForDay(siteId, date);
        Map<UUID, Worker> byWorker = workerIndex(live);

        int present = 0;
        int absent = 0;
        BigDecimal regular = BigDecimal.ZERO;
        BigDecimal overtime = BigDecimal.ZERO;
        BigDecimal cost = BigDecimal.ZERO;
        BigDecimal unverifiedCost = BigDecimal.ZERO;
        int unverified = 0;

        // Keyed on the pair, and insertion-ordered, so the DPR's labour table comes out in a
        // stable order whatever order the roster was saved in.
        Map<GroupKey, Accumulator> groups = new LinkedHashMap<>();
        List<UUID> boqItemIds = new ArrayList<>();

        for (AttendanceRecord record : live) {
            if (record.getStatus().isPaid()) {
                present++;
            } else {
                absent++;
                // An absent row still exists and is still evidence, but it contributes no
                // hours, no money and no line to the labour table.
                continue;
            }
            regular = regular.add(record.getRegularHours());
            overtime = overtime.add(record.getOvertimeHours());
            cost = cost.add(record.getTotalAmount());
            if (record.getWorkflowStatus() != WorkflowStatus.VERIFIED
                    && record.getWorkflowStatus() != WorkflowStatus.LOCKED) {
                unverifiedCost = unverifiedCost.add(record.getTotalAmount());
                unverified++;
            }

            if (record.getBoqItemId() != null && !boqItemIds.contains(record.getBoqItemId())) {
                boqItemIds.add(record.getBoqItemId());
            }

            Worker worker = byWorker.get(record.getWorkerId());
            GroupKey key = new GroupKey(
                    worker == null ? null : worker.getSkillCategoryId(),
                    worker == null ? null : worker.getLabourSupplierId());
            groups.computeIfAbsent(key, unused -> new Accumulator()).add(record);
        }

        return new LabourDay(date, present, absent, regular, overtime, cost, unverifiedCost,
                live.size(), unverified, namedGroups(groups), List.copyOf(boqItemIds));
    }

    @Override
    public LabourPeriod period(UUID siteId, LocalDate from, LocalDate to) {
        List<AttendanceRecord> live =
                records.findLiveForOrgPeriod(currentUser.currentOrgId(), siteId, from, to);

        BigDecimal manDays = BigDecimal.ZERO;
        BigDecimal regular = BigDecimal.ZERO;
        BigDecimal overtime = BigDecimal.ZERO;
        BigDecimal cost = BigDecimal.ZERO;
        BigDecimal verifiedCost = BigDecimal.ZERO;
        int pending = 0;

        for (AttendanceRecord record : live) {
            if (record.getWorkflowStatus() == WorkflowStatus.SUBMITTED) {
                pending++;
            }
            if (!record.getStatus().isPaid()) {
                continue;
            }
            manDays = manDays.add(record.getStatus() == AttendanceStatus.HALF_DAY
                    ? HALF : BigDecimal.ONE);
            regular = regular.add(record.getRegularHours());
            overtime = overtime.add(record.getOvertimeHours());
            cost = cost.add(record.getTotalAmount());
            if (record.getWorkflowStatus() == WorkflowStatus.VERIFIED
                    || record.getWorkflowStatus() == WorkflowStatus.LOCKED) {
                verifiedCost = verifiedCost.add(record.getTotalAmount());
            }
        }

        long distinctDays = live.stream().map(AttendanceRecord::getAttendanceDate).distinct().count();
        return new LabourPeriod(from, to, manDays, regular, overtime, cost, verifiedCost,
                pending, (int) distinctDays);
    }

    @Override
    public List<DailyCost> dailyCost(UUID siteId, LocalDate from, LocalDate to) {
        Map<LocalDate, BigDecimal> byDay = new LinkedHashMap<>();
        // Every day in the range gets a bucket, including the empty ones: a trend line with a
        // gap where Sunday was reads as missing data rather than as a day nobody worked.
        for (LocalDate day = from; !day.isAfter(to); day = day.plusDays(1)) {
            byDay.put(day, BigDecimal.ZERO);
        }
        for (AttendanceRecord record
                : records.findLiveForOrgPeriod(currentUser.currentOrgId(), siteId, from, to)) {
            if (!record.getStatus().isPaid()) {
                continue;
            }
            byDay.merge(record.getAttendanceDate(), record.getTotalAmount(), BigDecimal::add);
        }
        return byDay.entrySet().stream()
                .map(entry -> new DailyCost(entry.getKey(), entry.getValue()))
                .toList();
    }

    /**
     * The gap list, not a count. "Eleven days unmarked" sends somebody scrolling a month of
     * calendar; the dates themselves are the thing they can act on.
     */
    @Override
    public List<LocalDate> daysWithoutAttendance(UUID siteId, LocalDate from, LocalDate to) {
        Set<LocalDate> marked = records
                .findLiveForOrgPeriod(currentUser.currentOrgId(), siteId, from, to).stream()
                .map(AttendanceRecord::getAttendanceDate)
                .collect(Collectors.toSet());
        List<LocalDate> gaps = new ArrayList<>();
        for (LocalDate day = from; !day.isAfter(to); day = day.plusDays(1)) {
            if (!marked.contains(day)) {
                gaps.add(day);
            }
        }
        return gaps;
    }

    // ------------------------------------------------------------------ internals

    private Map<UUID, Worker> workerIndex(List<AttendanceRecord> live) {
        Set<UUID> ids = live.stream().map(AttendanceRecord::getWorkerId)
                .collect(Collectors.toSet());
        if (ids.isEmpty()) {
            return Map.of();
        }
        return workers.findByIdInAndOrgIdAndDeletedAtIsNull(ids, currentUser.currentOrgId())
                .stream().collect(Collectors.toMap(Worker::getId, Function.identity()));
    }

    /**
     * Puts names on the groups in one pass over each master table, rather than a lookup per
     * row: a busy site has forty rows and six trades.
     */
    private List<LabourGroup> namedGroups(Map<GroupKey, Accumulator> groups) {
        if (groups.isEmpty()) {
            return List.of();
        }
        UUID orgId = currentUser.currentOrgId();
        Map<UUID, String> skillNames = skillCategories.findByOrgIdOrderByCode(orgId).stream()
                .collect(Collectors.toMap(SkillCategory::getId, SkillCategory::getName));
        Map<UUID, String> supplierNames = suppliers
                .findByOrgIdAndDeletedAtIsNullOrderByCode(orgId).stream()
                .collect(Collectors.toMap(Vendor::getId, Vendor::getName));

        return groups.entrySet().stream()
                .map(entry -> {
                    GroupKey key = entry.getKey();
                    Accumulator sum = entry.getValue();
                    return new LabourGroup(key.skillCategoryId(),
                            key.skillCategoryId() == null
                                    ? null : skillNames.get(key.skillCategoryId()),
                            key.labourSupplierId(),
                            key.labourSupplierId() == null
                                    ? null : supplierNames.get(key.labourSupplierId()),
                            sum.headCount, sum.regularHours, sum.overtimeHours, sum.cost);
                })
                .sorted(Comparator.comparing(group -> group.skillCategoryName() == null
                        ? "￿" : group.skillCategoryName()))
                .toList();
    }

    /** A trade's running total over the period. Mutable and private, like {@code Accumulator}. */
    private static final class TradeAccumulator {
        private int headDays;
        /** Null until some day of this trade's recorded hours. Null is not zero. */
        private BigDecimal manHours;
        private final Set<LocalDate> days = new HashSet<>();
    }

    private record GroupKey(UUID skillCategoryId, UUID labourSupplierId) {
        @Override
        public boolean equals(Object other) {
            return other instanceof GroupKey that
                    && Objects.equals(skillCategoryId, that.skillCategoryId)
                    && Objects.equals(labourSupplierId, that.labourSupplierId);
        }

        @Override
        public int hashCode() {
            return Objects.hash(skillCategoryId, labourSupplierId);
        }
    }

    private static final class Accumulator {
        private int headCount;
        private BigDecimal regularHours = BigDecimal.ZERO;
        private BigDecimal overtimeHours = BigDecimal.ZERO;
        private BigDecimal cost = BigDecimal.ZERO;

        private void add(AttendanceRecord record) {
            headCount++;
            regularHours = regularHours.add(record.getRegularHours());
            overtimeHours = overtimeHours.add(record.getOvertimeHours());
            cost = cost.add(record.getTotalAmount());
        }
    }

    /**
     * {@inheritDoc}
     *
     * <p>Assembled from the counts, which are where the fact lives, with the presence rows
     * joined on. A supplier's engagement is not stored anywhere on the supplier: it is made
     * by the supervisor writing down his day, and reading it back the other way round is the
     * whole of it.</p>
     */
    @Override
    public List<SupplierEngagement> supplierEngagements(UUID labourSupplierId) {
        List<SiteLabourCount> rows =
                labourCounts.findByLabourSupplierIdOrderByCountDateDesc(labourSupplierId);
        if (rows.isEmpty()) {
            return List.of();
        }
        // Presence is per supplier per site per day; the counts are per trade. Group the
        // counts down to a day before either can be put beside the other.
        Map<UUID, SiteLabourSupplierDay> presence = supplierDays
                .findByLabourSupplierIdOrderByCountDateDesc(labourSupplierId).stream()
                .collect(Collectors.toMap(
                        row -> UUID.nameUUIDFromBytes(
                                (row.getSiteId() + "|" + row.getCountDate()).getBytes()),
                        row -> row, (a, b) -> a));

        Map<UUID, int[]> menByDay = new LinkedHashMap<>();
        Map<UUID, BigDecimal> manHoursByDay = new LinkedHashMap<>();
        Map<UUID, SiteLabourCount> anyRow = new LinkedHashMap<>();
        for (SiteLabourCount row : rows) {
            UUID key = UUID.nameUUIDFromBytes(
                    (row.getSiteId() + "|" + row.getCountDate()).getBytes());
            menByDay.computeIfAbsent(key, unused -> new int[1])[0] += row.getHeadCount();
            if (row.manHours() != null) {
                manHoursByDay.merge(key, row.manHours(), BigDecimal::add);
            }
            anyRow.putIfAbsent(key, row);
        }

        return anyRow.entrySet().stream()
                .map(entry -> {
                    SiteLabourCount row = entry.getValue();
                    SiteLookup.SiteInfo site = sites.require(row.getSiteId());
                    SiteLabourSupplierDay day = presence.get(entry.getKey());
                    return new SupplierEngagement(row.getSiteId(), site.code(), site.name(),
                            row.getCountDate(), menByDay.get(entry.getKey())[0],
                            manHoursByDay.get(entry.getKey()),
                            day != null && day.isSupplierPresent(),
                            day == null ? null : day.getRepresentativeName());
                })
                .toList();
    }

}
