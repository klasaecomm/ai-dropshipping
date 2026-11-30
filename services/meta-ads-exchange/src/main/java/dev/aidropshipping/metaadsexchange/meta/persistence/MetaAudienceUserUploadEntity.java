package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "meta_audience_user_uploads")
public class MetaAudienceUserUploadEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private String metaAudienceId;

    @Column(nullable = false, length = 1000)
    private String schemaFields;

    @Column(nullable = false)
    private int userCount;

    @Column(length = 20000)
    private String responsePayload;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus status;

    @Column(length = 4000)
    private String lastError;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaAudienceUserUploadEntity(String ownerUserId, UUID metaAccountId, String metaAudienceId,
                                         String schemaFields, int userCount) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = ownerUserId;
        this.metaAccountId = metaAccountId;
        this.metaAudienceId = metaAudienceId;
        this.schemaFields = truncate(schemaFields, 1000);
        this.userCount = Math.max(userCount, 0);
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaAudienceUserUploadEntity pending(String ownerUserId, UUID metaAccountId, String metaAudienceId,
                                                       String schemaFields, int userCount) {
        return new MetaAudienceUserUploadEntity(ownerUserId, metaAccountId, metaAudienceId, schemaFields, userCount);
    }

    public void sent(String responsePayload) {
        this.status = MetaOperationStatus.SENT;
        this.responsePayload = truncate(responsePayload, 20000);
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void failed(String error) {
        this.status = MetaOperationStatus.FAILED;
        this.lastError = truncate(error, 4000);
        this.updatedAt = Instant.now();
    }

    private static String truncate(String value, int length) {
        if (value == null || value.length() <= length) {
            return value;
        }
        return value.substring(0, length);
    }
}
