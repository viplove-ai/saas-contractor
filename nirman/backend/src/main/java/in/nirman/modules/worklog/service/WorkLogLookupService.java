package in.nirman.modules.worklog.service;

import in.nirman.modules.worklog.domain.WorkLog;
import in.nirman.modules.worklog.domain.WorkLogLabour;
import in.nirman.modules.worklog.domain.WorkLogTradeCount;
import in.nirman.modules.worklog.repository.WorkLogLabourRepository;
import in.nirman.modules.worklog.repository.WorkLogRepository;
import in.nirman.modules.worklog.repository.WorkLogTradeCountRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/** No permission check and no guard: the caller already passed the ones that got it here. */
@Service
@Transactional(readOnly = true)
public class WorkLogLookupService implements WorkLogLookup {

    private final WorkLogRepository logs;
    private final WorkLogLabourRepository labourLines;
    private final WorkLogTradeCountRepository tradeLines;

    public WorkLogLookupService(WorkLogRepository logs, WorkLogLabourRepository labourLines,
                                WorkLogTradeCountRepository tradeLines) {
        this.logs = logs;
        this.labourLines = labourLines;
        this.tradeLines = tradeLines;
    }

    @Override
    public List<LoggedItem> day(UUID siteId, LocalDate date) {
        List<WorkLog> day = logs.findBySiteIdAndLogDateOrderByCreatedAt(siteId, date).stream()
                .filter(log -> log.getBoqItemId() != null)
                .toList();
        if (day.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = day.stream().map(WorkLog::getId).toList();
        Map<UUID, Long> named = labourLines.findByWorkLogIdIn(ids).stream()
                .collect(Collectors.groupingBy(WorkLogLabour::getWorkLogId, Collectors.counting()));
        Map<UUID, Integer> counted = tradeLines.findByWorkLogIdIn(ids).stream()
                .collect(Collectors.groupingBy(WorkLogTradeCount::getWorkLogId,
                        Collectors.summingInt(WorkLogTradeCount::getHeadCount)));
        return day.stream()
                .map(log -> new LoggedItem(log.getBoqItemId(), log.getReportedQuantity(),
                        log.getWorkLocation(),
                        named.getOrDefault(log.getId(), 0L).intValue()
                                + counted.getOrDefault(log.getId(), 0)))
                .toList();
    }
}
