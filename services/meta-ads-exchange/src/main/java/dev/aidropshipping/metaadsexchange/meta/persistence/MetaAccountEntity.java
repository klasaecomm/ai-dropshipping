package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "meta_accounts")
public class MetaAccountEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private String name;

    @Column(nullable = false)
    private String metaAccountId;

    @Column
    private String metaAccountName;

    @Column
    private String businessId;

    @Column
    private String currency;

    @Column
    private String timezone;

    @Column
    private String pixelId;

    @Column
    private String pageId;

    @Column(nullable = false, length = 4000)
    private String encryptedAccessToken;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaAccountStatus status;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaAccountTokenStatus tokenStatus;

    @Column
    private Instant lastHealthCheckedAt;

    @Column(length = 4000)
    private String lastError;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaAccountEntity(MetaAccountCreation creation, Instant now) {
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.getOwnerUserId();
        this.name = creation.getName();
        this.metaAccountId = normalizeMetaAccountId(creation.getMetaAccountId());
        this.businessId = normalize(creation.getBusinessId());
        this.currency = normalize(creation.getCurrency());
        this.timezone = normalize(creation.getTimezone());
        this.pixelId = normalize(creation.getPixelId());
        this.pageId = normalize(creation.getPageId());
        this.encryptedAccessToken = creation.getEncryptedAccessToken();
        this.status = MetaAccountStatus.ACTIVE;
        this.tokenStatus = MetaAccountTokenStatus.UNKNOWN;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaAccountEntity create(MetaAccountCreation creation) {
        return new MetaAccountEntity(creation, Instant.now());
    }

    public void updateCredentials(MetaAccountCreation creation) {
        this.name = normalize(creation.getName()) != null ? creation.getName().trim() : this.name;
        this.metaAccountId = normalizeMetaAccountId(creation.getMetaAccountId());
        this.businessId = normalize(creation.getBusinessId());
        this.currency = normalize(creation.getCurrency());
        this.timezone = normalize(creation.getTimezone());
        this.pixelId = normalize(creation.getPixelId());
        this.pageId = normalize(creation.getPageId());
        this.encryptedAccessToken = creation.getEncryptedAccessToken();
        this.status = MetaAccountStatus.ACTIVE;
        this.tokenStatus = MetaAccountTokenStatus.UNKNOWN;
        this.lastHealthCheckedAt = null;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void markHealthValid(String metaAccountName, String currency, String timezone) {
        this.metaAccountName = normalize(metaAccountName) != null ? metaAccountName : this.metaAccountName;
        this.currency = normalize(currency) != null ? currency : this.currency;
        this.timezone = normalize(timezone) != null ? timezone : this.timezone;
        this.status = MetaAccountStatus.ACTIVE;
        this.tokenStatus = MetaAccountTokenStatus.VALID;
        this.lastHealthCheckedAt = Instant.now();
        this.lastError = null;
        this.updatedAt = this.lastHealthCheckedAt;
    }

    public void markHealthFailed(MetaAccountTokenStatus tokenStatus, String error) {
        this.status = MetaAccountStatus.ERROR;
        this.tokenStatus = tokenStatus;
        this.lastHealthCheckedAt = Instant.now();
        this.lastError = truncate(error);
        this.updatedAt = this.lastHealthCheckedAt;
    }

    public void deactivate() {
        this.status = MetaAccountStatus.INACTIVE;
        this.updatedAt = Instant.now();
    }

    private static String normalize(String value) {
        return value != null && !value.isBlank() ? value : null;
    }

    private static String normalizeMetaAccountId(String value) {
        String normalized = normalize(value);
        if (normalized == null) {
            return null;
        }
        normalized = normalized.replaceAll("\\s+", "");
        return normalized.startsWith("act_") ? normalized : "act_" + normalized;
    }

    private static String truncate(String value) {
        if (value == null || value.length() <= 4000) {
            return value;
        }
        return value.substring(0, 4000);
    }

    @Getter
    @Builder
    public static class MetaAccountCreation {
        private final String ownerUserId;
        private final String name;
        private final String metaAccountId;
        private final String businessId;
        private final String currency;
        private final String timezone;
        private final String pixelId;
        private final String pageId;
        private final String encryptedAccessToken;
    }
}
