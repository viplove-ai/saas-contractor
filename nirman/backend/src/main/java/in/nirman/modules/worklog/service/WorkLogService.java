package in.nirman.modules.worklog.service;

import in.nirman.common.BusinessException;
import in.nirman.common.PeriodLockGuard;
import in.nirman.modules.audit.AuditService;
import in.nirman.modules.dpr.service.DprLookup;
import in.nirman.modules.labour.service.LabourLookup;
import in.nirman.modules.masterdata.domain.SkillCategory;
import in.nirman.modules.masterdata.repository.SkillCategoryRepository;
import in.nirman.modules.masterdata.service.UnitLookup;
import in.nirman.modules.project.service.BoqLookup;
import in.nirman.modules.project.service.SiteLookup;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.LabourLine;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.LabourShare;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.PickItem;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.RollMan;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.SaveWorkLogRequest;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.TradeCount;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.TradeLine;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.WorkDayResponse;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.WorkLogResponse;
import in.nirman.modules.worklog.domain.WorkLog;
import in.nirman.modules.worklog.domain.WorkLogLabour;
import in.nirman.modules.worklog.domain.WorkLogTradeCount;
import in.nirman.modules.worklog.repository.WorkLogLabourRepository;
import in.nirman.modules.worklog.repository.WorkLogRepository;
import in.nirman.modules.worklog.repository.WorkLogTradeCountRepository;
import in.nirman.security.CurrentUserProvider;
import in.nirman.security.SiteAccessGuard;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Work recorded by item: which contract item a site worked on today, how much it reports
 * doing, and whose day went into it (V66, docs/11).
 *
 * <p>Four rules decide everything here.</p>
 *
 * <p><b>The quantity is a report, not a claim.</b> It is offered to the daily report as a work
 * line, and only the engineer's signature on that report reaches the measurement book. So a
 * day whose report is signed is closed to logs: what was claimed was what the signature saw.</p>
 *
 * <p><b>A share is never attendance.</b> A man must already stand on the day's roll at this
 * site as present or half-day before any of his day can be put on an item, and his shares
 * across all the day's logs may not exceed his mark — a whole day for PRESENT, half for
 * HALF_DAY. Nothing here creates, edits or prices a mark.</p>
 *
 * <p><b>The log is the whole log.</b> {@link #save} is create-or-replace on a client-generated
 * id, so a phone that sent it twice leaves one log. The men and trades are replaced to match.
 * </p>
 *
 * <p><b>One log per item per day.</b> Two phones each adding a day's concrete to the same item
 * would double it on the report; the second is refused and told to open the first.</p>
 *
 * <p><b>Ad hoc work is described, not claimed.</b> Work no contract item covers is logged in the
 * site's own words (V67). It takes men and a quantity like any other, and has no line for a
 * signature to claim against.</p>
 *
 * <p>No new permission: writing what the day was is {@code dpr:draft}.</p>
 */
@Service
@Transactional
public class WorkLogService {

    /** How far back "recently worked here" reaches in the item picker. */
    static final int RECENT_DAYS = 14;

    private final WorkLogRepository logs;
    private final WorkLogLabourRepository labourLines;
    private final WorkLogTradeCountRepository tradeLines;
    private final SiteLookup sites;
    private final BoqLookup boqItems;
    private final UnitLookup units;
    private final LabourLookup labour;
    private final DprLookup reports;
    private final SkillCategoryRepository skillCategories;
    private final SiteAccessGuard siteAccessGuard;
    private final PeriodLockGuard periodLockGuard;
    private final CurrentUserProvider currentUser;
    private final AuditService audit;

    public WorkLogService(WorkLogRepository logs, WorkLogLabourRepository labourLines,
                          WorkLogTradeCountRepository tradeLines, SiteLookup sites,
                          BoqLookup boqItems, UnitLookup units, LabourLookup labour,
                          DprLookup reports, SkillCategoryRepository skillCategories,
                          SiteAccessGuard siteAccessGuard, PeriodLockGuard periodLockGuard,
                          CurrentUserProvider currentUser, AuditService audit) {
        this.logs = logs;
        this.labourLines = labourLines;
        this.tradeLines = tradeLines;
        this.sites = sites;
        this.boqItems = boqItems;
        this.units = units;
        this.labour = labour;
        this.reports = reports;
        this.skillCategories = skillCategories;
        this.siteAccessGuard = siteAccessGuard;
        this.periodLockGuard = periodLockGuard;
        this.currentUser = currentUser;
        this.audit = audit;
    }

    // ------------------------------------------------------------------ read

    @Transactional(readOnly = true)
    @PreAuthorize("hasAuthority('dpr:draft')")
    public WorkDayResponse day(UUID siteId, LocalDate date) {
        siteAccessGuard.assertCanAccess(siteId);
        SiteLookup.SiteInfo site = sites.require(siteId);
        List<WorkLog> day = logs.findBySiteIdAndLogDateOrderByCreatedAt(siteId, date);
        List<LabourLookup.WorkerMark> marks = labour.paidMarks(siteId, date);
        List<WorkLogResponse> responses = toResponses(day, marks);

        Map<UUID, BigDecimal> allocated = new HashMap<>();
        for (WorkLogResponse log : responses) {
            for (LabourLine line : log.labour()) {
                allocated.merge(line.workerId(), line.dayShare(), BigDecimal::add);
            }
        }
        List<RollMan> roll = marks.stream()
                .map(mark -> new RollMan(mark.workerId(), mark.workerName(), mark.workerCode(),
                        mark.skillCategoryId(), mark.dayUnits(),
                        allocated.getOrDefault(mark.workerId(), BigDecimal.ZERO)))
                .sorted(Comparator.comparing(man -> man.workerName() == null ? "" : man.workerName()))
                .toList();

        return new WorkDayResponse(siteId, date, site.usesOutsourcedLabour(),
                reports.signedOn(siteId, date), responses, roll);
    }

    /**
     * The items a site can log work against, most recently worked first.
     *
     * <p>A project's lines plus the ones scoped to this site; a line scoped to another site of
     * the same project is somebody else's work. Parser placeholders are never offered — nothing
     * may be charged to one.</p>
     */
    @Transactional(readOnly = true)
    @PreAuthorize("hasAuthority('dpr:draft')")
    public List<PickItem> pickItems(UUID siteId) {
        siteAccessGuard.assertCanAccess(siteId);
        SiteLookup.SiteInfo site = sites.require(siteId);

        List<BoqLookup.BoqItemInfo> items = boqItems.forProject(site.projectId()).stream()
                .filter(item -> !item.synthetic())
                .filter(item -> item.siteId() == null || item.siteId().equals(siteId))
                .toList();
        Map<UUID, BigDecimal> completed = boqItems.progress(site.projectId(), null).items().stream()
                .collect(Collectors.toMap(BoqLookup.ItemProgress::boqItemId,
                        BoqLookup.ItemProgress::completedQuantity, (a, b) -> a));
        Map<UUID, String> unitCodes = units.codesByIds(
                items.stream().map(BoqLookup.BoqItemInfo::unitId).collect(Collectors.toSet()));

        LocalDate today = LocalDate.now();
        Map<UUID, LocalDate> lastWorked = new HashMap<>();
        for (WorkLog log : logs.findBySiteIdAndLogDateBetween(siteId,
                today.minusDays(RECENT_DAYS), today)) {
            if (log.getBoqItemId() == null) {
                continue;   // ad hoc work is not on the list of items
            }
            lastWorked.merge(log.getBoqItemId(), log.getLogDate(),
                    (a, b) -> a.isAfter(b) ? a : b);
        }

        Comparator<PickItem> recentFirst = Comparator
                .comparing((PickItem item) -> item.lastWorkedOn() == null)
                .thenComparing(item -> item.lastWorkedOn() == null ? LocalDate.MIN : item.lastWorkedOn(),
                        Comparator.reverseOrder())
                .thenComparing(item -> item.itemNumber() == null ? "" : item.itemNumber(),
                        WorkLogService::compareItemNumbers);
        return items.stream()
                .map(item -> new PickItem(item.id(), item.itemNumber(), item.description(),
                        item.category(), item.unitId(), unitCodes.get(item.unitId()),
                        item.contractQuantity(),
                        completed.getOrDefault(item.id(), BigDecimal.ZERO),
                        lastWorked.get(item.id())))
                .sorted(recentFirst)
                .toList();
    }

    // ------------------------------------------------------------------ write

    @PreAuthorize("hasAuthority('dpr:draft')")
    public WorkLogResponse save(UUID id, SaveWorkLogRequest request) {
        UUID siteId = request.siteId();
        LocalDate date = request.date();
        siteAccessGuard.assertCanAccess(siteId);
        periodLockGuard.assertOpen(siteId, date, PeriodLockGuard.Module.ATTENDANCE);
        if (date.isAfter(LocalDate.now())) {
            throw new BusinessException("worklog.future-date",
                    "Work can only be recorded for today or an earlier day.");
        }
        assertDayOpen(siteId, date);

        SiteLookup.SiteInfo site = sites.require(siteId);
        String adhoc = adhocDescription(request);
        BoqLookup.BoqItemInfo item = adhoc == null
                ? boqItems.requireChargeable(request.boqItemId()) : null;
        if (item != null && (!item.projectId().equals(site.projectId())
                || (item.siteId() != null && !item.siteId().equals(siteId)))) {
            throw new BusinessException("worklog.item-not-at-site",
                    "Item " + item.itemNumber() + " is not part of the work at " + site.name() + ".");
        }

        WorkLog log = logs.findById(id).orElse(null);
        boolean creating = log == null;
        if (creating) {
            assertNotAlreadyLogged(siteId, date, item, adhoc);
            log = item == null
                    ? WorkLog.adhoc(id, site.orgId(), site.projectId(), siteId, date, adhoc)
                    : new WorkLog(id, site.orgId(), site.projectId(), siteId, date, item.id());
        } else {
            if (!log.getOrgId().equals(currentUser.currentOrgId())) {
                throw BusinessException.notFound("Work log", id);
            }
            if (!log.getSiteId().equals(siteId) || !log.getLogDate().equals(date)
                    || !Objects.equals(log.getBoqItemId(), item == null ? null : item.id())
                    || !Objects.equals(log.getAdhocDescription(), adhoc)) {
                throw new BusinessException("worklog.identity-fixed",
                        "A recorded item cannot be moved to another item, site or day. "
                                + "Delete it and record the right one.");
            }
            if (request.version() != null && !request.version().equals(log.getVersion())) {
                throw BusinessException.conflict("worklog.stale",
                        "Somebody else changed this item since you opened it. "
                                + "Open it again to see their figures.");
            }
        }

        List<LabourShare> shares = request.labour() == null ? List.of() : request.labour();
        List<TradeCount> trades = request.trades() == null ? List.of() : request.trades();
        assertSharesFitTheRoll(siteId, date, id, shares);
        assertKnownTrades(trades);

        if (item == null) {
            assertKnownUnit(request.adhocUnitId());
            log.setAdhocUnitId(request.adhocUnitId());
        }
        log.describe(request.reportedQuantity(), blankToNull(request.workLocation()),
                blankToNull(request.remarks()));
        logs.saveAndFlush(log);

        labourLines.deleteByWorkLogId(id);
        tradeLines.deleteByWorkLogId(id);
        labourLines.flush();
        tradeLines.flush();
        labourLines.saveAll(shares.stream()
                .map(share -> new WorkLogLabour(id, share.workerId(), share.dayShare()))
                .toList());
        tradeLines.saveAll(trades.stream()
                .map(trade -> new WorkLogTradeCount(id, trade.skillCategoryId(), trade.headCount()))
                .toList());

        audit.record("WORK_LOG", id, creating ? "CREATED" : "UPDATED", null,
                auditValues(item == null ? adhoc : item.itemNumber(), request, shares, trades), null);
        return toResponses(List.of(log), labour.paidMarks(siteId, date)).get(0);
    }

    @PreAuthorize("hasAuthority('dpr:draft')")
    public void delete(UUID id) {
        WorkLog log = logs.findById(id)
                .filter(found -> found.getOrgId().equals(currentUser.currentOrgId()))
                .orElseThrow(() -> BusinessException.notFound("Work log", id));
        siteAccessGuard.assertCanAccess(log.getSiteId());
        periodLockGuard.assertOpen(log.getSiteId(), log.getLogDate(), PeriodLockGuard.Module.ATTENDANCE);
        assertDayOpen(log.getSiteId(), log.getLogDate());

        labourLines.deleteByWorkLogId(id);
        tradeLines.deleteByWorkLogId(id);
        logs.delete(log);
        audit.record("WORK_LOG", id, "DELETED",
                Map.of(log.getBoqItemId() == null ? "adhocWork" : "boqItemId",
                        log.getBoqItemId() == null
                                ? log.getAdhocDescription() : log.getBoqItemId().toString(),
                        "date", log.getLogDate().toString()),
                null, null);
    }

    // ------------------------------------------------------------------ rules

    /** The ad hoc work's own words, or null when the log is against a contract item. */
    private static String adhocDescription(SaveWorkLogRequest request) {
        String adhoc = blankToNull(request.adhocDescription());
        if ((request.boqItemId() == null) == (adhoc == null)) {
            throw new BusinessException("worklog.item-or-adhoc",
                    "Choose an item from the list, or describe the ad hoc work. One of the two.");
        }
        if (adhoc == null && request.adhocUnitId() != null) {
            throw new BusinessException("worklog.item-or-adhoc",
                    "A contract item is measured in its own unit.");
        }
        return adhoc;
    }

    private void assertNotAlreadyLogged(UUID siteId, LocalDate date, BoqLookup.BoqItemInfo item,
                                        String adhoc) {
        boolean taken = item == null
                ? logs.findBySiteIdAndLogDateAndBoqItemIdIsNull(siteId, date).stream()
                        .anyMatch(other -> adhoc.equalsIgnoreCase(other.getAdhocDescription()))
                : logs.findBySiteIdAndLogDateAndBoqItemId(siteId, date, item.id()).isPresent();
        if (taken) {
            throw BusinessException.conflict("worklog.item-already-logged",
                    (item == null ? "\"" + adhoc + "\"" : "Item " + item.itemNumber())
                            + " is already recorded for this day. "
                            + "Open it and correct it rather than recording it twice.");
        }
    }

    private void assertKnownUnit(UUID unitId) {
        if (unitId != null && !units.codesByIds(Set.of(unitId)).containsKey(unitId)) {
            throw new BusinessException("worklog.unit-unknown", "That unit does not exist.");
        }
    }

    private void assertDayOpen(UUID siteId, LocalDate date) {
        if (reports.signedOn(siteId, date)) {
            throw new BusinessException("worklog.day-signed",
                    "The daily report for this day is signed, so its work has been claimed. "
                            + "Ask the office to send the report back to change it.");
        }
    }

    /**
     * Every man named must be on today's roll here as present or half-day, named once, and
     * his shares across the day's logs — this one as sent, the others as stored — may not
     * come to more than his mark.
     */
    private void assertSharesFitTheRoll(UUID siteId, LocalDate date, UUID logId,
                                        List<LabourShare> shares) {
        if (shares.isEmpty()) {
            return;
        }
        Set<UUID> seen = new HashSet<>();
        for (LabourShare share : shares) {
            if (!seen.add(share.workerId())) {
                throw new BusinessException("worklog.worker-twice",
                        "The same man is listed twice on this item. List him once with his "
                                + "whole share.");
            }
        }

        Map<UUID, LabourLookup.WorkerMark> roll = labour.paidMarks(siteId, date).stream()
                .collect(Collectors.toMap(LabourLookup.WorkerMark::workerId, mark -> mark,
                        (a, b) -> a, LinkedHashMap::new));
        List<UUID> otherLogs = logs.findBySiteIdAndLogDateAndIdNot(siteId, date, logId).stream()
                .map(WorkLog::getId).toList();
        Map<UUID, BigDecimal> elsewhere = new HashMap<>();
        if (!otherLogs.isEmpty()) {
            for (WorkLogLabour line : labourLines.findByWorkLogIdIn(otherLogs)) {
                elsewhere.merge(line.getWorkerId(), line.getDayShare(), BigDecimal::add);
            }
        }

        for (LabourShare share : shares) {
            LabourLookup.WorkerMark mark = roll.get(share.workerId());
            if (mark == null) {
                throw new BusinessException("worklog.worker-not-on-roll",
                        "One of the men is not marked present on today's roll at this site. "
                                + "Mark him on the muster first.");
            }
            BigDecimal total = share.dayShare()
                    .add(elsewhere.getOrDefault(share.workerId(), BigDecimal.ZERO));
            if (total.compareTo(mark.dayUnits()) > 0) {
                throw new BusinessException("worklog.day-overallocated",
                        nameOf(mark) + " is marked for " + describeUnits(mark.dayUnits())
                                + " but would be on items for " + describeUnits(total)
                                + ". Reduce his share here or on another item.");
            }
        }
    }

    private void assertKnownTrades(List<TradeCount> trades) {
        UUID orgId = currentUser.currentOrgId();
        Set<UUID> seen = new HashSet<>();
        for (TradeCount trade : trades) {
            if (!seen.add(trade.skillCategoryId())) {
                throw new BusinessException("worklog.trade-twice",
                        "The same type of worker is listed twice on this item. Put all the men in one line.");
            }
            skillCategories.findById(trade.skillCategoryId())
                    .filter(category -> category.getOrgId().equals(orgId))
                    .orElseThrow(() -> new BusinessException("worklog.trade-unknown",
                            "That type of worker does not exist."));
        }
    }

    // ------------------------------------------------------------------ responses

    private List<WorkLogResponse> toResponses(List<WorkLog> day,
                                              List<LabourLookup.WorkerMark> marks) {
        if (day.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = day.stream().map(WorkLog::getId).toList();
        Map<UUID, List<WorkLogLabour>> menByLog = labourLines.findByWorkLogIdIn(ids).stream()
                .collect(Collectors.groupingBy(WorkLogLabour::getWorkLogId));
        Map<UUID, List<WorkLogTradeCount>> tradesByLog = tradeLines.findByWorkLogIdIn(ids).stream()
                .collect(Collectors.groupingBy(WorkLogTradeCount::getWorkLogId));
        Set<UUID> itemIds = day.stream().map(WorkLog::getBoqItemId).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<UUID, BoqLookup.BoqItemInfo> items = itemIds.isEmpty() ? Map.of() : boqItems.byIds(itemIds);
        Map<UUID, String> unitCodes = units.codesByIds(Stream.concat(
                        items.values().stream().map(BoqLookup.BoqItemInfo::unitId),
                        day.stream().map(WorkLog::getAdhocUnitId))
                .filter(Objects::nonNull)
                .collect(Collectors.toSet()));
        Map<UUID, LabourLookup.WorkerMark> byWorker = marks.stream()
                .collect(Collectors.toMap(LabourLookup.WorkerMark::workerId, mark -> mark,
                        (a, b) -> a));
        Set<UUID> tradeIds = tradesByLog.values().stream().flatMap(List::stream)
                .map(WorkLogTradeCount::getSkillCategoryId).collect(Collectors.toSet());
        Map<UUID, String> tradeNames = tradeIds.isEmpty() ? Map.of()
                : skillCategories.findAllById(tradeIds).stream()
                .collect(Collectors.toMap(SkillCategory::getId, SkillCategory::getName));

        List<WorkLogResponse> responses = new ArrayList<>();
        for (WorkLog log : day) {
            BoqLookup.BoqItemInfo item = log.getBoqItemId() == null
                    ? null : items.get(log.getBoqItemId());
            UUID unitId = item == null ? log.getAdhocUnitId() : item.unitId();
            List<LabourLine> men = menByLog.getOrDefault(log.getId(), List.of()).stream()
                    .map(line -> {
                        LabourLookup.WorkerMark mark = byWorker.get(line.getWorkerId());
                        return new LabourLine(line.getWorkerId(),
                                mark == null ? null : mark.workerName(),
                                mark == null ? null : mark.workerCode(), line.getDayShare());
                    })
                    .sorted(Comparator.comparing(line -> line.workerName() == null ? "" : line.workerName()))
                    .toList();
            List<TradeLine> trades = tradesByLog.getOrDefault(log.getId(), List.of()).stream()
                    .map(line -> new TradeLine(line.getSkillCategoryId(),
                            tradeNames.get(line.getSkillCategoryId()), line.getHeadCount()))
                    .toList();
            int menOnItem = men.size() + trades.stream().mapToInt(TradeLine::headCount).sum();
            responses.add(new WorkLogResponse(log.getId(), log.getSiteId(), log.getLogDate(),
                    log.getBoqItemId(),
                    item == null ? null : item.itemNumber(),
                    item == null ? log.getAdhocDescription() : item.description(),
                    unitId,
                    unitId == null ? null : unitCodes.get(unitId),
                    log.getReportedQuantity(), log.getWorkLocation(), log.getRemarks(),
                    men, trades, menOnItem, log.getVersion()));
        }
        return responses;
    }

    // ------------------------------------------------------------------ helpers

    /**
     * BOQ numbers are "1.2", "1.10", "13.4.1" — compared part by part as numbers where they
     * are numbers, so 1.10 sorts after 1.9 the way the schedule prints them.
     */
    static int compareItemNumbers(String a, String b) {
        String[] left = a.split("[.\\-/ ]");
        String[] right = b.split("[.\\-/ ]");
        for (int i = 0; i < Math.min(left.length, right.length); i++) {
            int compared;
            if (left[i].matches("\\d+") && right[i].matches("\\d+")) {
                compared = new BigDecimal(left[i]).compareTo(new BigDecimal(right[i]));
            } else {
                compared = left[i].compareToIgnoreCase(right[i]);
            }
            if (compared != 0) {
                return compared;
            }
        }
        return Integer.compare(left.length, right.length);
    }

    private static String describeUnits(BigDecimal units) {
        int compared = units.compareTo(BigDecimal.ONE);
        if (compared == 0) {
            return "a full day";
        }
        if (units.compareTo(new BigDecimal("0.5")) == 0) {
            return "half a day";
        }
        return units.stripTrailingZeros().toPlainString() + " of a day";
    }

    private static String nameOf(LabourLookup.WorkerMark mark) {
        return mark.workerName() == null ? "This man" : mark.workerName();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static Map<String, Object> auditValues(String work,
                                                   SaveWorkLogRequest request,
                                                   List<LabourShare> shares,
                                                   List<TradeCount> trades) {
        Map<String, Object> values = new LinkedHashMap<>();
        values.put("date", request.date().toString());
        values.put("item", work);
        values.put("reportedQuantity", request.reportedQuantity() == null
                ? "none" : request.reportedQuantity().toPlainString());
        values.put("men", shares.size());
        values.put("countedMen", trades.stream().mapToInt(TradeCount::headCount).sum());
        return values;
    }
}
