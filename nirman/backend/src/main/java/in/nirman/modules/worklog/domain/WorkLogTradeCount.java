package in.nirman.modules.worklog.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.util.UUID;

/** Men of one trade on one work log, on a site whose labour is counted rather than mustered. */
@Entity
@Table(name = "work_log_trade_counts")
public class WorkLogTradeCount {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "work_log_id", nullable = false, updatable = false)
    private UUID workLogId;

    @Column(name = "skill_category_id", nullable = false, updatable = false)
    private UUID skillCategoryId;

    @Column(name = "head_count", nullable = false)
    private int headCount;

    protected WorkLogTradeCount() {
    }

    public WorkLogTradeCount(UUID workLogId, UUID skillCategoryId, int headCount) {
        this.id = UUID.randomUUID();
        this.workLogId = workLogId;
        this.skillCategoryId = skillCategoryId;
        this.headCount = headCount;
    }

    public UUID getId() {
        return id;
    }

    public UUID getWorkLogId() {
        return workLogId;
    }

    public UUID getSkillCategoryId() {
        return skillCategoryId;
    }

    public int getHeadCount() {
        return headCount;
    }
}
