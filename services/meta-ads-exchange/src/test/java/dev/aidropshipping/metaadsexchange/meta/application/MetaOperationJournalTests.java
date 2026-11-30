package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * Wgranie kreacji odrzucone przez lokalny limit (nic nie wyszło do Meta) nie może zapisać się jako UNCERTAIN, bo zamknęłoby
 * kreację dla każdego kolejnego startu. Zwolnienie zapisu dotyczy tylko importu kreacji (jedno żądanie do Meta) i tylko odmowy
 * przed wysyłką; każda inna porażka nadal zostaje UNCERTAIN.
 */
class MetaOperationJournalTests {
    private final List<String> statements = new ArrayList<>();
    private UUID claimed;
    private String hash;
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class, call -> {
        Object[] args = call.getArguments();
        String sql = String.valueOf(args[0]).strip();
        switch (call.getMethod().getName()) {
            case "update" -> {
                statements.add(sql.split("\\s+")[0] + (sql.contains("'UNCERTAIN'") ? " UNCERTAIN" : sql.contains("'COMPLETED'") ? " COMPLETED" : ""));
                if (sql.startsWith("INSERT")) { claimed = (UUID) args[1]; hash = (String) args[9]; }
                if (sql.startsWith("DELETE")) assertThat(args[1]).isEqualTo(claimed);
                return 1;
            }
            case "queryForMap" -> {
                Map<String, Object> row = new HashMap<>();
                row.put("id", claimed); row.put("request_hash", hash); row.put("status", "STARTED"); row.put("target_id", null);
                return row;
            }
            default -> { return null; }
        }
    });
    private final MetaOperationJournal journal = new MetaOperationJournal(jdbc, mock(PlatformTransactionManager.class), new ObjectMapper());
    private final UUID account = UUID.randomUUID();

    private static MetaApiRateLimitException refusedLocally() {
        return MetaApiRateLimitException.refusedLocally(UUID.randomUUID(), "asset.video.upload", Duration.ofSeconds(1),
                "Meta API local rate limit reached for account act_1. Retry after 1 seconds.");
    }

    @Test
    void locallyRefusedLibraryUploadReleasesItsClaim() {
        assertThatThrownBy(() -> journal.performLibraryAssetImport("owner", account, "library:a:b:act_1", Map.of("checksum", "b"),
                () -> { throw refusedLocally(); })).isInstanceOf(MetaApiRateLimitException.class);
        assertThat(statements).containsExactly("INSERT", "DELETE");
    }

    @Test
    void libraryUploadRefusedByMetaStaysUncertain() {
        var byMeta = new MetaApiRateLimitException(UUID.randomUUID(), "asset.video.upload", Duration.ofMinutes(30),
                "Meta API rate limit reached for account act_1. Retry after 1800 seconds.", new IllegalStateException("code 17"));
        assertThatThrownBy(() -> journal.performLibraryAssetImport("owner", account, "library:a:b:act_1", Map.of("checksum", "b"),
                () -> { throw byMeta; })).isSameAs(byMeta);
        assertThat(statements).containsExactly("INSERT", "UPDATE UNCERTAIN");
    }

    @Test
    void libraryUploadWithAnyOtherFailureStaysUncertain() {
        assertThatThrownBy(() -> journal.performLibraryAssetImport("owner", account, "library:a:b:act_1", Map.of("checksum", "b"),
                () -> { throw new IllegalStateException("connection reset"); })).hasMessage("connection reset");
        assertThat(statements).containsExactly("INSERT", "UPDATE UNCERTAIN");
    }

    @Test
    void launchStepWithSeveralRequestsKeepsItsClaimEvenAfterALocalRefusal() {
        assertThatThrownBy(() -> journal.performFullLaunch("owner", account, UUID.randomUUID(), "creative:0", "FULL_LAUNCH_CREATIVE_CREATE",
                Map.of("input", "x"), () -> { throw refusedLocally(); })).isInstanceOf(MetaApiRateLimitException.class);
        assertThat(statements).containsExactly("INSERT", "UPDATE UNCERTAIN");
    }

    @Test
    void completedLibraryUploadRecordsItsReceipt() {
        assertThat(journal.performLibraryAssetImport("owner", account, "library:a:b:act_1", Map.of("checksum", "b"), () -> "asset-1"))
                .isEqualTo("asset-1");
        assertThat(statements).containsExactly("INSERT", "UPDATE COMPLETED");
    }
}
