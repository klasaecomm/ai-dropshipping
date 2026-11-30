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
@Table(name = "meta_instant_experiences")
public class MetaInstantExperienceEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private String pageId;

    private String metaCanvasId;

    @Column(nullable = false)
    private String name;

    private String backgroundColor;

    private Boolean published;

    private Boolean hidden;

    @Column(length = 4000)
    private String elementIdsJson;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus status;

    @Column(length = 20000)
    private String requestPayload;

    @Column(length = 20000)
    private String responsePayload;

    @Column(length = 4000)
    private String lastError;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaInstantExperienceEntity(MetaInstantExperienceCreation creation) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.ownerUserId();
        this.metaAccountId = creation.metaAccountId();
        this.pageId = creation.pageId();
        this.name = creation.name();
        this.backgroundColor = creation.backgroundColor();
        this.published = creation.published();
        this.hidden = creation.hidden();
        this.requestPayload = truncate(creation.requestPayload(), 20000);
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaInstantExperienceEntity pending(MetaInstantExperienceCreation creation) {
        return new MetaInstantExperienceEntity(creation);
    }

    public void sent(String metaCanvasId, String elementIdsJson, String responsePayload) {
        this.metaCanvasId = metaCanvasId;
        this.elementIdsJson = truncate(elementIdsJson, 4000);
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void failed(String error, String elementIdsJson) {
        this.status = MetaOperationStatus.FAILED;
        this.elementIdsJson = truncate(elementIdsJson, 4000);
        this.lastError = truncate(error, 4000);
        this.updatedAt = Instant.now();
    }

    @lombok.Builder
    public record MetaInstantExperienceCreation(
            String ownerUserId,
            UUID metaAccountId,
            String pageId,
            String name,
            String backgroundColor,
            Boolean published,
            Boolean hidden,
            String requestPayload
    ) {
    }

    private static String truncate(String value, int length) {
        if (value == null || value.length() <= length) {
            return value;
        }
        return value.substring(0, length);
    }
}
