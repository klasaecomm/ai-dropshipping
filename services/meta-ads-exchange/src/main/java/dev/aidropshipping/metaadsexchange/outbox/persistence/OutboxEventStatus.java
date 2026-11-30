package dev.aidropshipping.metaadsexchange.outbox.persistence;

public enum OutboxEventStatus {
    PENDING,
    PROCESSING,
    PUBLISHED,
    FAILED
}
