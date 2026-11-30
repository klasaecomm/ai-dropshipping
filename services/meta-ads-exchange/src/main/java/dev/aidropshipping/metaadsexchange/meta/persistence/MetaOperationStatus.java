package dev.aidropshipping.metaadsexchange.meta.persistence;

public enum MetaOperationStatus {
    PENDING,
    PROCESSING,
    SENT,
    PROCESSED,
    SKIPPED,
    FAILED,
    DEAD_LETTER,
    DELETED,
    RECEIVED,
    VERIFIED,
    DUPLICATE,
    INVALID
}
