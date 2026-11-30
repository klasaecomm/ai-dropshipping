package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MetaManagementWriteValidatorTests {

    @Test
    void normalizesSupportedMetaWriteStatuses() {
        assertThat(MetaManagementWriteValidator.status(" paused ", "status")).isEqualTo("PAUSED");
        assertThat(MetaManagementWriteValidator.status("ACTIVE", "status")).isEqualTo("ACTIVE");
        // Archiwizacja zamiast usuwania: reklama znika z panelu, ale Meta zachowuje jej historię.
        assertThat(MetaManagementWriteValidator.status("archived", "status")).isEqualTo("ARCHIVED");
    }

    @Test
    void rejectsUnsupportedMetaWriteStatuses() {
        assertThatThrownBy(() -> MetaManagementWriteValidator.status("RUNNING", "status"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("status must be one of");
        assertThatThrownBy(() -> MetaManagementWriteValidator.status("DELETED", "status"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("status must be one of");
    }

    @Test
    void validatesPositiveBudgetValues() {
        assertThat(MetaManagementWriteValidator.positiveBudget(100L, "dailyBudget")).isEqualTo(100L);
        assertThat(MetaManagementWriteValidator.positiveBudget(null, "dailyBudget")).isNull();
        assertThatThrownBy(() -> MetaManagementWriteValidator.positiveBudget(0L, "dailyBudget"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("dailyBudget must be greater than zero");
    }

    @Test
    void rejectsNoOpWriteUpdatesBeforeCallingMeta() {
        MetaManagementWriteValidator.requireAtLeastOneField(true, "campaign update");

        assertThatThrownBy(() -> MetaManagementWriteValidator.requireAtLeastOneField(false, "campaign update"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("campaign update requires at least one field to update");
    }

    @Test
    void validatesCountryCodesBeforeMetaWrites() {
        assertThat(MetaManagementWriteValidator.countryCode(" de ")).isEqualTo("DE");
        assertThatThrownBy(() -> MetaManagementWriteValidator.countryCode("Germany"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("countryCode must be an ISO 3166-1 alpha-2 code");
    }
}
