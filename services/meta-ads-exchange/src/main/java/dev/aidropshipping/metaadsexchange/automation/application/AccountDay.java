package dev.aidropshipping.metaadsexchange.automation.application;

import java.time.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

final class AccountDay {
    private AccountDay() {}
    static LocalDate today(MetaAccountEntity account) {
        return at(account == null ? null : account.getTimezone(),Instant.now());
    }
    static LocalDate at(String timezone,Instant instant) {
        // Legacy accounts without metadata remain unverified; their date fallback is stable across hosts.
        ZoneId zone=timezone==null||timezone.isBlank()?ZoneOffset.UTC:ZoneId.of(timezone);
        return instant.atZone(zone).toLocalDate();
    }
}
