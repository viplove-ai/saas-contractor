package in.nirman.modules.worklog.repository;

import in.nirman.modules.worklog.domain.WorkLogLabour;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface WorkLogLabourRepository extends JpaRepository<WorkLogLabour, UUID> {

    List<WorkLogLabour> findByWorkLogIdIn(Collection<UUID> workLogIds);

    void deleteByWorkLogId(UUID workLogId);
}
