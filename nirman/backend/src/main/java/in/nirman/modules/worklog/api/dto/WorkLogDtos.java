package in.nirman.modules.worklog.api.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** Request and response shapes for work recorded by item (docs/11). */
public final class WorkLogDtos {

    private WorkLogDtos() {
    }

    // ---------------------------------------------------------------- write

    /**
     * The whole log, sent to {@code PUT /work-logs/{id}} with a client-generated id. Creating
     * and correcting are one call, so a phone that lost signal and sends it twice leaves one
     * log: the men and trades are replaced to match, never appended to.
     *
     * @param boqItemId        the contract item, or null for ad hoc work
     * @param adhocDescription what the ad hoc work was; given exactly when there is no item
     * @param adhocUnitId      the unit an ad hoc quantity counts in
     * @param version null when creating; the version read when correcting (a stale one is 409)
     */
    public record SaveWorkLogRequest(
            @NotNull UUID siteId,
            @NotNull LocalDate date,
            UUID boqItemId,
            @Size(max = 500) String adhocDescription,
            UUID adhocUnitId,
            @DecimalMin("0") BigDecimal reportedQuantity,
            @Size(max = 150) String workLocation,
            @Size(max = 2000) String remarks,
            @Valid List<LabourShare> labour,
            @Valid List<TradeCount> trades,
            Long version) {
    }

    public record LabourShare(
            @NotNull UUID workerId,
            @NotNull @DecimalMin(value = "0", inclusive = false) @DecimalMax("1") BigDecimal dayShare) {
    }

    public record TradeCount(
            @NotNull UUID skillCategoryId,
            @Min(1) int headCount) {
    }

    // ---------------------------------------------------------------- read

    public record LabourLine(UUID workerId, String workerName, String workerCode,
                             BigDecimal dayShare) {
    }

    public record TradeLine(UUID skillCategoryId, String skillCategoryName, int headCount) {
    }

    /** On ad hoc work {@code boqItemId} and {@code itemNumber} are null. */
    public record WorkLogResponse(
            UUID id,
            UUID siteId,
            LocalDate date,
            UUID boqItemId,
            String itemNumber,
            String description,
            UUID unitId,
            String unitCode,
            BigDecimal reportedQuantity,
            String workLocation,
            String remarks,
            List<LabourLine> labour,
            List<TradeLine> trades,
            /** Named men plus counted men — the head count on the item, never a wage figure. */
            int menOnItem,
            Long version) {
    }

    /**
     * A man on the day's roll and how much of his day is not on any item yet.
     *
     * @param dayUnits    1 for a full day, 0.5 for a half day
     * @param allocated   summed over every log of the day
     */
    public record RollMan(UUID workerId, String workerName, String workerCode,
                          UUID skillCategoryId, BigDecimal dayUnits, BigDecimal allocated) {
    }

    /**
     * @param signed the day's report carries the engineer's signature; logs are read-only
     * @param roll   the paid marks on the roll, each with what is already allocated
     */
    public record WorkDayResponse(
            UUID siteId,
            LocalDate date,
            boolean usesOutsourcedLabour,
            boolean signed,
            List<WorkLogResponse> logs,
            List<RollMan> roll) {
    }

    /**
     * An item offered by the picker.
     *
     * @param lastWorkedOn the latest day a log at this site names it, within the recent window;
     *                     null when it has not been worked here lately
     */
    public record PickItem(
            UUID boqItemId,
            String itemNumber,
            String description,
            String category,
            UUID unitId,
            String unitCode,
            BigDecimal contractQuantity,
            BigDecimal completedQuantity,
            LocalDate lastWorkedOn) {
    }
}
