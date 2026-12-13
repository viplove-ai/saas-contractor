package in.nirman.modules.worklog.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.util.UUID;

/**
 * A named man's share of his day on one work log. Never attendance and never money: the roll
 * says he was there and what he earned, this says which item the day went into.
 */
@Entity
@Table(name = "work_log_labour")
public class WorkLogLabour {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "work_log_id", nullable = false, updatable = false)
    private UUID workLogId;

    @Column(name = "worker_id", nullable = false, updatable = false)
    private UUID workerId;

    /** Of one day: 1 is his whole day, 0.5 half of it. Never more than his mark allows. */
    @Column(name = "day_share", nullable = false, precision = 4, scale = 3)
    private BigDecimal dayShare;

    protected WorkLogLabour() {
    }

    public WorkLogLabour(UUID workLogId, UUID workerId, BigDecimal dayShare) {
        this.id = UUID.randomUUID();
        this.workLogId = workLogId;
        this.workerId = workerId;
        this.dayShare = dayShare;
    }

    public UUID getId() {
        return id;
    }

    public UUID getWorkLogId() {
        return workLogId;
    }

    public UUID getWorkerId() {
        return workerId;
    }

    public BigDecimal getDayShare() {
        return dayShare;
    }
}
