package in.nirman.modules.worklog.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * The work log's read API for other modules. The daily report asks it what the site said it
 * did today, item by item, to offer as work lines the engineer confirms or corrects.
 *
 * <p>Unguarded: the caller has already passed the check that got it here.</p>
 */
public interface WorkLogLookup {

    /**
     * @param reportedQuantity null when the site recorded work with nothing measurable
     * @param menOnItem        named men plus counted men
     */
    record LoggedItem(UUID boqItemId, BigDecimal reportedQuantity, String workLocation,
                      int menOnItem) {
    }

    /** Contract items only: ad hoc work has no line to suggest against. */
    List<LoggedItem> day(UUID siteId, LocalDate date);
}
