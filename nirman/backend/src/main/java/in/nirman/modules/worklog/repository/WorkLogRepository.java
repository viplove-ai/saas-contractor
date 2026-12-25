package in.nirman.modules.worklog.repository;

import in.nirman.modules.worklog.domain.WorkLog;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface WorkLogRepository extends JpaRepository<WorkLog, UUID> {

    List<WorkLog> findBySiteIdAndLogDateOrderByCreatedAt(UUID siteId, LocalDate logDate);

    Optional<WorkLog> findBySiteIdAndLogDateAndBoqItemId(UUID siteId, LocalDate logDate,
                                                         UUID boqItemId);

    /** The ad hoc logs of a day: the ones with no contract item behind them. */
    List<WorkLog> findBySiteIdAndLogDateAndBoqItemIdIsNull(UUID siteId, LocalDate logDate);

    /** For the item picker's "recently worked here". */
    List<WorkLog> findBySiteIdAndLogDateBetween(UUID siteId, LocalDate from, LocalDate to);

    List<WorkLog> findBySiteIdAndLogDateAndIdNot(UUID siteId, LocalDate logDate, UUID id);

    List<WorkLog> findByIdIn(Collection<UUID> ids);
}
