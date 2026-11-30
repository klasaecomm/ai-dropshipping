package dev.aidropshipping.metaadsexchange.automation.application;
import java.time.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;
class AccountDayTests {
    @Test void defaultQualityOverviewAndEvaluationUseTheAccountDayAtUtcMidnightBoundary() {
        var now=Instant.parse("2026-09-08T22:30:00Z");
        assertThat(AccountDay.at("Europe/Warsaw",now)).isEqualTo(LocalDate.of(2026,9,9));
        assertThat(AccountDay.at("America/Los_Angeles",now)).isEqualTo(LocalDate.of(2026,9,8));
    }
    @Test void dstAndLegacyFallbackDoNotDependOnTheJvmDefaultZone() {
        assertThat(AccountDay.at("Europe/Warsaw",Instant.parse("2026-10-25T23:30:00Z"))).isEqualTo(LocalDate.of(2026,10,26));
        assertThat(AccountDay.at(null,Instant.parse("2026-09-08T22:30:00Z"))).isEqualTo(LocalDate.of(2026,9,8));
    }
}
