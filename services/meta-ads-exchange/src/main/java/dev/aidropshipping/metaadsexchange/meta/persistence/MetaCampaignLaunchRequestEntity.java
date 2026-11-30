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
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "meta_campaign_launch_requests")
public class MetaCampaignLaunchRequestEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String campaignName;

    @Column(nullable = false)
    private String ownerUserId;

    @Column
    private String brandId;

    @Column
    private String productId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaCampaignType campaignType;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private CampaignPreset preset;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaRequestStatus status;

    @Column
    private String metaCampaignId;

    @Column(length = 4000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaCampaignLaunchRequestEntity(MetaCampaignLaunchCreation creation, Instant now) {
        this.id = UUID.randomUUID();
        this.campaignName = creation.getCampaignName();
        this.ownerUserId = creation.getOwnerUserId();
        this.brandId = normalize(creation.getBrandId());
        this.productId = normalize(creation.getProductId());
        this.campaignType = creation.getCampaignType() != null ? creation.getCampaignType() : MetaCampaignType.TEST;
        this.preset = creation.getPreset();
        this.status = MetaRequestStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaCampaignLaunchRequestEntity create(MetaCampaignLaunchCreation creation) {
        return new MetaCampaignLaunchRequestEntity(creation, Instant.now());
    }

    public void markProcessing() {
        this.status = MetaRequestStatus.PROCESSING;
        this.updatedAt = Instant.now();
    }

    public void markCompleted(String metaCampaignId) {
        this.status = MetaRequestStatus.COMPLETED;
        this.metaCampaignId = metaCampaignId;
        this.errorMessage = null;
        this.updatedAt = Instant.now();
    }

    public void markFailed(String errorMessage) {
        this.status = MetaRequestStatus.FAILED;
        this.errorMessage = errorMessage;
        this.updatedAt = Instant.now();
    }

    private static String normalize(String value) {
        return value != null && !value.isBlank() ? value : null;
    }

    @Getter
    @Builder
    public static class MetaCampaignLaunchCreation {
        private final String campaignName;
        private final String ownerUserId;
        private final String brandId;
        private final String productId;
        private final MetaCampaignType campaignType;
        private final CampaignPreset preset;
    }
}
