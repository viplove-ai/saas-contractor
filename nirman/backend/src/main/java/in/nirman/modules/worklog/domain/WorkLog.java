package in.nirman.modules.worklog.domain;

import in.nirman.common.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

/**
 * One contract item worked at one site on one day (V66, docs/11), or one piece of ad hoc work
 * no contract item covers (V67).
 *
 * <p>{@code reportedQuantity} is what the site says it did, and it is a <b>report, never a
 * claim</b>. The claim is the work line on the daily report, which is prefilled from this row
 * and is the engineer's to correct; only his signature reaches the measurement book. Null is
 * not zero — curing and shuttering are work on an item with nothing measurable to show.</p>
 *
 * <p>The site, the day and the item are the row's identity and never move: logging the wrong
 * item is corrected by deleting the log, because a log moved to another item would carry its
 * men's shares onto work they never touched.</p>
 */
@Entity
@Table(name = "work_logs")
public class WorkLog extends BaseEntity {

    @Column(name = "org_id", nullable = false, updatable = false)
    private UUID orgId;

    @Column(name = "project_id", nullable = false, updatable = false)
    private UUID projectId;

    @Column(name = "site_id", nullable = false, updatable = false)
    private UUID siteId;

    @Column(name = "log_date", nullable = false, updatable = false)
    private LocalDate logDate;

    /** Null on an ad hoc log, which is work no contract line covers (V67). */
    @Column(name = "boq_item_id", updatable = false)
    private UUID boqItemId;

    /** What the work was, in the site's words. Set exactly when there is no contract item. */
    @Column(name = "adhoc_description", length = 500, updatable = false)
    private String adhocDescription;

    @Column(name = "adhoc_unit_id")
    private UUID adhocUnitId;

    @Column(name = "reported_quantity", precision = 18, scale = 4)
    private BigDecimal reportedQuantity;

    @Column(name = "work_location", length = 150)
    private String workLocation;

    @Column(name = "remarks")
    private String remarks;

    protected WorkLog() {
    }

    public WorkLog(UUID id, UUID orgId, UUID projectId, UUID siteId, LocalDate logDate,
                   UUID boqItemId) {
        setId(id);
        this.orgId = orgId;
        this.projectId = projectId;
        this.siteId = siteId;
        this.logDate = logDate;
        this.boqItemId = boqItemId;
    }

    /** Work with no contract line behind it. It is reported and never claimed. */
    public static WorkLog adhoc(UUID id, UUID orgId, UUID projectId, UUID siteId,
                                LocalDate logDate, String description) {
        WorkLog log = new WorkLog(id, orgId, projectId, siteId, logDate, null);
        log.adhocDescription = description;
        return log;
    }

    public void setAdhocUnitId(UUID adhocUnitId) {
        this.adhocUnitId = adhocUnitId;
    }

    public void describe(BigDecimal reportedQuantity, String workLocation, String remarks) {
        this.reportedQuantity = reportedQuantity;
        this.workLocation = workLocation;
        this.remarks = remarks;
    }

    public UUID getOrgId() {
        return orgId;
    }

    public UUID getProjectId() {
        return projectId;
    }

    public UUID getSiteId() {
        return siteId;
    }

    public LocalDate getLogDate() {
        return logDate;
    }

    public UUID getBoqItemId() {
        return boqItemId;
    }

    public String getAdhocDescription() {
        return adhocDescription;
    }

    public UUID getAdhocUnitId() {
        return adhocUnitId;
    }

    public BigDecimal getReportedQuantity() {
        return reportedQuantity;
    }

    public String getWorkLocation() {
        return workLocation;
    }

    public String getRemarks() {
        return remarks;
    }
}
