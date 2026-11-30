package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.UUID;

public interface AlertDeliveryRepository extends JpaRepository<AlertDeliveryEntity, UUID> {
}
