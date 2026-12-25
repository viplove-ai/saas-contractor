package in.nirman.modules.worklog;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import in.nirman.AbstractIntegrationTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.endsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Work recorded by item (V66, docs/11): the supervisor names the item, reports the quantity
 * and divides the roll's men across the items; the daily report offers it back as work lines.
 *
 * <p>Every test takes on its own men and works in mid-December 2025, where nothing else in
 * the suite records anything at Kausani Main Block.</p>
 */
class WorkLogIntegrationTest extends AbstractIntegrationTest {

    private static final String PASSWORD = "Nirman@123";
    private static final String SITE_A = "31000000-0000-0000-0000-000000000001";
    private static final String COLUMNS = "70000000-0000-0000-0000-000000000001";   // B-001, CUM
    private static final String BEAMS = "70000000-0000-0000-0000-000000000002";     // B-002, CUM
    private static final String PLACEHOLDER = "70000000-0000-0000-0000-000000000099";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbc;

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM work_logs WHERE site_id = ?::uuid AND log_date BETWEEN ? AND ?",
                SITE_A, LocalDate.of(2025, 12, 10), LocalDate.of(2025, 12, 20));
        jdbc.update("DELETE FROM daily_progress_reports WHERE site_id = ?::uuid AND report_date BETWEEN ? AND ?",
                SITE_A, LocalDate.of(2025, 12, 10), LocalDate.of(2025, 12, 20));
        String mine = "full_name LIKE 'WL %'";
        for (String table : List.of("worker_site_allocations", "attendance_records", "wage_rates")) {
            jdbc.update("DELETE FROM " + table + " WHERE worker_id IN (SELECT id FROM workers WHERE " + mine + ")");
        }
        jdbc.update("DELETE FROM workers WHERE " + mine);
    }

    @Test
    @DisplayName("a supervisor records an item with its quantity and the men on it, and reads the day back")
    void supervisorRecordsAnItem() throws Exception {
        String admin = loginToken("viplove");
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 15);
        String ram = takeOn(admin, "WL Ram");
        String shyam = takeOn(admin, "WL Shyam");
        mark(supervisor, day, ram, "PRESENT");
        mark(supervisor, day, shyam, "HALF_DAY");

        UUID id = UUID.randomUUID();
        save(supervisor, id, day, COLUMNS, "4.5", """
                {"workerId":"%s","dayShare":1},{"workerId":"%s","dayShare":0.5}"""
                .formatted(ram, shyam), null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.itemNumber").value("B-001"))
                .andExpect(jsonPath("$.unitCode").value("CUM"))
                .andExpect(jsonPath("$.reportedQuantity").value(4.5))
                .andExpect(jsonPath("$.menOnItem").value(2));

        JsonNode dayRead = day(supervisor, day);
        assertThat(dayRead.get("logs")).hasSize(1);
        assertThat(dayRead.get("signed").asBoolean()).isFalse();
        for (JsonNode man : dayRead.get("roll")) {
            if (man.get("workerId").asText().equals(ram)) {
                assertThat(man.get("allocated").decimalValue()).isEqualByComparingTo("1");
            }
        }
    }

    /** The property the offline queue depends on: the log is the whole log. */
    @Test
    @DisplayName("sending the same log twice leaves one log with the men replaced, not added")
    void resendingIsNotASecondLog() throws Exception {
        String admin = loginToken("viplove");
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 16);
        String ram = takeOn(admin, "WL Ram Do");
        mark(supervisor, day, ram, "PRESENT");

        UUID id = UUID.randomUUID();
        String men = "{\"workerId\":\"%s\",\"dayShare\":1}".formatted(ram);
        save(supervisor, id, day, COLUMNS, "3", men, null).andExpect(status().isOk());
        save(supervisor, id, day, COLUMNS, "3", men, null).andExpect(status().isOk());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_logs WHERE id = ?::uuid",
                Integer.class, id.toString())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM work_log_labour WHERE work_log_id = ?::uuid",
                Integer.class, id.toString())).isEqualTo(1);
    }

    @Test
    @DisplayName("a man's shares across items may not come to more than his mark on the roll")
    void sharesMayNotExceedTheMark() throws Exception {
        String admin = loginToken("viplove");
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 17);
        String ram = takeOn(admin, "WL Ram Teen");
        mark(supervisor, day, ram, "HALF_DAY");

        save(supervisor, UUID.randomUUID(), day, COLUMNS, null,
                "{\"workerId\":\"%s\",\"dayShare\":0.5}".formatted(ram), null)
                .andExpect(status().isOk());
        save(supervisor, UUID.randomUUID(), day, BEAMS, null,
                "{\"workerId\":\"%s\",\"dayShare\":0.25}".formatted(ram), null)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.type").value(endsWith("worklog.day-overallocated")));
    }

    @Test
    @DisplayName("a man not marked present on the roll cannot be put on an item")
    void manMustBeOnTheRoll() throws Exception {
        String admin = loginToken("viplove");
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 18);
        String absent = takeOn(admin, "WL Gairhazir");
        mark(supervisor, day, absent, "ABSENT");

        save(supervisor, UUID.randomUUID(), day, COLUMNS, "1",
                "{\"workerId\":\"%s\",\"dayShare\":1}".formatted(absent), null)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.type").value(endsWith("worklog.worker-not-on-roll")));
    }

    @Test
    @DisplayName("the same item is recorded once a day; a second log for it is refused")
    void oneLogPerItemPerDay() throws Exception {
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 19);
        save(supervisor, UUID.randomUUID(), day, COLUMNS, "2", "", null).andExpect(status().isOk());
        save(supervisor, UUID.randomUUID(), day, COLUMNS, "1", "", null)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value(endsWith("worklog.item-already-logged")));
    }

    @Test
    @DisplayName("a reconciliation placeholder is never offered and cannot be recorded against")
    void placeholderIsNotWork() throws Exception {
        String supervisor = loginToken("vivek");
        MvcResult items = mockMvc.perform(get("/api/v1/work-logs/items").param("siteId", SITE_A)
                        .header("Authorization", "Bearer " + supervisor))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode list = objectMapper.readTree(items.getResponse().getContentAsString());
        assertThat(list).isNotEmpty();
        for (JsonNode item : list) {
            assertThat(item.get("boqItemId").asText()).isNotEqualTo(PLACEHOLDER);
        }

        save(supervisor, UUID.randomUUID(), LocalDate.of(2025, 12, 19), PLACEHOLDER, "1", "", null)
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    @DisplayName("the item worked on today comes first in the picker")
    void recentItemsComeFirst() throws Exception {
        String supervisor = loginToken("vivek");
        LocalDate today = LocalDate.now();
        UUID id = UUID.randomUUID();
        try {
            save(supervisor, id, today, BEAMS, "1", "", null).andExpect(status().isOk());
            mockMvc.perform(get("/api/v1/work-logs/items").param("siteId", SITE_A)
                            .header("Authorization", "Bearer " + supervisor))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$[0].boqItemId").value(BEAMS))
                    .andExpect(jsonPath("$[0].lastWorkedOn").value(today.toString()));
        } finally {
            jdbc.update("DELETE FROM work_logs WHERE id = ?::uuid", id.toString());
        }
    }

    /**
     * The report offers what the site recorded as a work line with the reported quantity on it
     * — a suggestion the engineer confirms, never a claim by itself.
     */
    @Test
    @DisplayName("the daily report suggests recorded items with the reported quantity")
    void reportSuggestsRecordedWork() throws Exception {
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 12);
        save(supervisor, UUID.randomUUID(), day, BEAMS, "6.25", "", "Grid C-D").andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/dprs/prefill").param("siteId", SITE_A).param("date", day.toString())
                        .header("Authorization", "Bearer " + supervisor))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.suggestedWorkItems[0].boqItemId").value(BEAMS))
                .andExpect(jsonPath("$.suggestedWorkItems[0].because").value("work recorded"))
                .andExpect(jsonPath("$.suggestedWorkItems[0].reportedQuantity").value(6.25))
                .andExpect(jsonPath("$.suggestedWorkItems[0].workLocation").value("Grid C-D"));

        // Nothing reached the measurement book: only a signature claims.
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM boq_progress_entries WHERE boq_item_id = ?::uuid AND entry_date = ?",
                Integer.class, BEAMS, day)).isZero();
    }

    @Test
    @DisplayName("a day whose report is signed is closed to work logs")
    void signedDayIsClosed() throws Exception {
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 13);
        UUID id = UUID.randomUUID();
        save(supervisor, id, day, COLUMNS, "1", "", null).andExpect(status().isOk());

        jdbc.update("""
                INSERT INTO daily_progress_reports (id, org_id, project_id, site_id, report_date,
                    dpr_number, workflow_status, submitted_at, prepared_by, verified_at, verified_by, version)
                SELECT gen_random_uuid(), s.org_id, s.project_id, s.id, ?, 'DPR-WL-TEST', 'VERIFIED',
                       now(), '20000000-0000-0000-0000-000000000003', now(), '20000000-0000-0000-0000-000000000002', 0
                FROM sites s WHERE s.id = ?::uuid""", day, SITE_A);

        save(supervisor, id, day, COLUMNS, "2", "", null)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.type").value(endsWith("worklog.day-signed")));
        mockMvc.perform(delete("/api/v1/work-logs/" + id).header("Authorization", "Bearer " + supervisor))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    @DisplayName("ad hoc work is recorded in its own words, once a day, and is never a suggestion")
    void adhocWork() throws Exception {
        String supervisor = loginToken("vivek");
        LocalDate day = LocalDate.of(2025, 12, 14);
        String unit = jdbc.queryForObject("""
                SELECT u.id::text FROM units u JOIN sites s ON s.org_id = u.org_id
                WHERE s.id = ?::uuid ORDER BY u.code LIMIT 1""", String.class, SITE_A);
        UUID id = UUID.randomUUID();
        saveAdhoc(supervisor, id, day, "Site clearance", unit)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.boqItemId").doesNotExist())
                .andExpect(jsonPath("$.description").value("Site clearance"))
                .andExpect(jsonPath("$.unitId").value(unit))
                .andExpect(jsonPath("$.unitCode").isNotEmpty());
        // The offline replay is the same log.
        saveAdhoc(supervisor, id, day, "Site clearance", unit).andExpect(status().isOk());
        assertThat(day(supervisor, day).get("logs")).hasSize(1);

        saveAdhoc(supervisor, UUID.randomUUID(), day, "site clearance", unit)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value(endsWith("worklog.item-already-logged")));
        saveAdhoc(supervisor, UUID.randomUUID(), day, "Drain cleaned", unit).andExpect(status().isOk());
        saveAdhoc(supervisor, UUID.randomUUID(), day, "  ", null)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.type").value(endsWith("worklog.item-or-adhoc")));

        mockMvc.perform(get("/api/v1/dprs/prefill").param("siteId", SITE_A).param("date", day.toString())
                        .header("Authorization", "Bearer " + supervisor))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.suggestedWorkItems").isEmpty());
        mockMvc.perform(get("/api/v1/work-logs/items").param("siteId", SITE_A)
                        .header("Authorization", "Bearer " + supervisor))
                .andExpect(status().isOk());

        mockMvc.perform(delete("/api/v1/work-logs/" + id).header("Authorization", "Bearer " + supervisor))
                .andExpect(status().is2xxSuccessful());
        assertThat(day(supervisor, day).get("logs")).hasSize(1);
    }

    // ------------------------------------------------------------------ helpers

    private ResultActions saveAdhoc(String token, UUID id, LocalDate day, String work, String unit)
            throws Exception {
        return mockMvc.perform(put("/api/v1/work-logs/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"siteId":"%s","date":"%s","adhocDescription":"%s","adhocUnitId":%s,
                         "reportedQuantity":40,"labour":[],"trades":[]}"""
                        .formatted(SITE_A, day, work, unit == null ? "null" : "\"" + unit + "\"")));
    }

    private ResultActions save(String token, UUID id, LocalDate day, String item, String quantity,
                               String men, String location) throws Exception {
        return mockMvc.perform(put("/api/v1/work-logs/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"siteId":"%s","date":"%s","boqItemId":"%s","reportedQuantity":%s,
                         "workLocation":%s,"labour":[%s],"trades":[]}"""
                        .formatted(SITE_A, day, item, quantity == null ? "null" : quantity,
                                location == null ? "null" : "\"" + location + "\"", men)));
    }

    private JsonNode day(String token, LocalDate day) throws Exception {
        MvcResult result = mockMvc.perform(get("/api/v1/work-logs")
                        .param("siteId", SITE_A).param("date", day.toString())
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString());
    }

    private String takeOn(String token, String name) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/v1/workers")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"fullName":"%s","mobile":"+91-9800000551","siteId":"%s",
                                 "joiningDate":"2025-11-01","normalRate":650}"""
                                .formatted(name, SITE_A)))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString()).get("id").asText();
    }

    private void mark(String token, LocalDate day, String worker, String status) throws Exception {
        String hours = status.equals("HALF_DAY") ? "3.5" : status.equals("PRESENT") ? "7" : "0";
        mockMvc.perform(post("/api/v1/attendance/bulk")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"siteId":"%s","date":"%s","entries":[
                                  {"id":"%s","workerId":"%s","status":"%s","breakMinutes":0,"enteredHours":%s}]}"""
                                .formatted(SITE_A, day, UUID.randomUUID(), worker, status, hours)))
                .andExpect(status().isOk());
    }

    private String loginToken(String username) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"%s\",\"password\":\"%s\"}"
                                .formatted(username, PASSWORD)))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString())
                .get("accessToken").asText();
    }
}
