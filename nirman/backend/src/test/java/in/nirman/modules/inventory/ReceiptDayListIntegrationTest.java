package in.nirman.modules.inventory;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.nirman.AbstractIntegrationTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * The daily report's first step lists one site's deliveries for one day, the first caller ever
 * to pass the date bounds. Written as {@code :from IS NULL OR …} they reached Postgres as a
 * parameter it could not type, and the list failed with a 500 whatever the dates were.
 */
class ReceiptDayListIntegrationTest extends AbstractIntegrationTest {

    private static final String PASSWORD = "Nirman@123";
    private static final String STORE_A = "32000000-0000-0000-0000-000000000001";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    @DisplayName("lists one site's deliveries for one day")
    void listsOneSitesDeliveriesForOneDay() throws Exception {
        String siteId = jdbc.queryForObject(
                "SELECT site_id::text FROM stores WHERE id = ?::uuid", String.class, STORE_A);

        mockMvc.perform(get("/api/v1/inventory/goods-receipts")
                        .header("Authorization", "Bearer " + login("vivek"))
                        .param("siteId", siteId)
                        .param("from", "2026-12-10")
                        .param("to", "2026-12-10")
                        .param("size", "100"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").isArray());
    }

    @Test
    @DisplayName("lists deliveries with only one bound, or none")
    void listsWithOneBoundOrNone() throws Exception {
        String token = login("vivek");
        mockMvc.perform(get("/api/v1/inventory/goods-receipts")
                        .header("Authorization", "Bearer " + token)
                        .param("from", "2026-12-01"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/inventory/goods-receipts")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk());
    }

    private String login(String username) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString())
                .get("accessToken").asText();
    }
}
