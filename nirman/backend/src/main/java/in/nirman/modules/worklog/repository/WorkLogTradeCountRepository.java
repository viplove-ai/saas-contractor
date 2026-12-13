package in.nirman.modules.worklog.repository;

import in.nirman.modules.worklog.domain.WorkLogTradeCount;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface WorkLogTradeCountRepository extends JpaRepository<WorkLogTradeCount, UUID> {

    List<WorkLogTradeCount> findByWorkLogIdIn(Collection<UUID> workLogIds);

    void deleteByWorkLogId(UUID workLogId);
}
