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
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "meta_creatives")
public class MetaCreativeEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column
    private UUID assetId;

    @Column(length = 2000)
    private String assetIdsJson;

    @Column
    private String metaCreativeId;

    @Column(nullable = false)
    private String name;

    @Column
    private String headline;

    @Column(length = 1000)
    private String primaryText;

    @Column(length = 1000)
    private String description;

    @Column
    private String cta;

    @Column(length = 1000)
    private String landingUrl;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaCreativeFormat format;

    @Column(length = 8000)
    private String objectStorySpecJson;

    @Column
    private String instantExperienceId;

    @Column
    private String productCatalogId;

    @Column
    private String productSetId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaCreativeStatus status;

    @Column(length = 4000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaCreativeEntity(MetaCreativeCreation creation, Instant now) {
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.getOwnerUserId();
        this.metaAccountId = creation.getMetaAccountId();
        this.assetId = creation.getAssetId();
        this.assetIdsJson = creation.getAssetIdsJson();
        this.name = creation.getName();
        this.headline = creation.getHeadline();
        this.primaryText = creation.getPrimaryText();
        this.description = creation.getDescription();
        this.cta = creation.getCta();
        this.landingUrl = creation.getLandingUrl();
        this.format = creation.getFormat() != null ? creation.getFormat() : MetaCreativeFormat.SINGLE_IMAGE;
        this.objectStorySpecJson = creation.getObjectStorySpecJson();
        this.instantExperienceId = creation.getInstantExperienceId();
        this.productCatalogId = creation.getProductCatalogId();
        this.productSetId = creation.getProductSetId();
        this.status = MetaCreativeStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaCreativeEntity create(MetaCreativeCreation creation) {
        return new MetaCreativeEntity(creation, Instant.now());
    }

    public void markCreated(String metaCreativeId) {
        this.metaCreativeId = metaCreativeId;
        this.status = MetaCreativeStatus.CREATED;
        this.errorMessage = null;
        this.updatedAt = Instant.now();
    }

    public void markFailed(String errorMessage) {
        this.status = MetaCreativeStatus.FAILED;
        this.errorMessage = errorMessage != null && errorMessage.length() > 4000
                ? errorMessage.substring(0, 4000)
                : errorMessage;
        this.updatedAt = Instant.now();
    }

    @Getter
    @Builder
    public static class MetaCreativeCreation {
        private final String ownerUserId;
        private final UUID metaAccountId;
        private final UUID assetId;
        private final String assetIdsJson;
        private final String name;
        private final String headline;
        private final String primaryText;
        private final String description;
        private final String cta;
        private final String landingUrl;
        private final MetaCreativeFormat format;
        private final String objectStorySpecJson;
        private final String instantExperienceId;
        private final String productCatalogId;
        private final String productSetId;
    }
}
