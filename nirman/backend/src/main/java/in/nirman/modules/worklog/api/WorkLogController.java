package in.nirman.modules.worklog.api;

import in.nirman.modules.worklog.api.dto.WorkLogDtos.PickItem;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.SaveWorkLogRequest;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.WorkDayResponse;
import in.nirman.modules.worklog.api.dto.WorkLogDtos.WorkLogResponse;
import in.nirman.modules.worklog.service.WorkLogService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/work-logs")
@Tag(name = "Work logs", description = "Work recorded by contract item: quantity reported and whose day went into it")
public class WorkLogController {

    private final WorkLogService service;

    public WorkLogController(WorkLogService service) {
        this.service = service;
    }

    @GetMapping
    @Operation(summary = "One site's recorded work for one day, with the roll and what of each man's day is on an item")
    public WorkDayResponse day(@RequestParam UUID siteId,
                               @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return service.day(siteId, date);
    }

    @GetMapping("/items")
    @Operation(summary = "The contract items a site can record work against, most recently worked first")
    public List<PickItem> items(@RequestParam UUID siteId) {
        return service.pickItems(siteId);
    }

    /** PUT on a client id: creating and correcting are one call, and re-sending is not a second log. */
    @PutMapping("/{id}")
    @Operation(summary = "Record or correct the work on one item for one day")
    public WorkLogResponse save(@PathVariable UUID id, @Valid @RequestBody SaveWorkLogRequest request) {
        return service.save(id, request);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Remove an item recorded by mistake")
    public void delete(@PathVariable UUID id) {
        service.delete(id);
    }
}
