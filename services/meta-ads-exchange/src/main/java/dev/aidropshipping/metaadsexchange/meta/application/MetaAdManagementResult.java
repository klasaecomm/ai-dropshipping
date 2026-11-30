package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaAdManagementResult(
        Status status,
        String message,
        String targetId
) {

    public enum Status {
        COMPLETED,
        DUPLICATE,
        NOT_CONFIGURED,
        WRITE_DISABLED,
        FAILED,
        REJECTED
    }

    public static MetaAdManagementResult completed(String message, String targetId) {
        return new MetaAdManagementResult(Status.COMPLETED, message, targetId);
    }

    public static MetaAdManagementResult duplicate(String message, String targetId) {
        return new MetaAdManagementResult(Status.DUPLICATE, message, targetId);
    }

    public static MetaAdManagementResult notConfigured(String message) {
        return new MetaAdManagementResult(Status.NOT_CONFIGURED, message, null);
    }

    public static MetaAdManagementResult writeDisabled() {
        return new MetaAdManagementResult(
                Status.WRITE_DISABLED,
                "Meta write operations are disabled. Set app.meta.write-enabled=true for sandbox/test.",
                null
        );
    }

    public static MetaAdManagementResult rejected(String message) {
        return new MetaAdManagementResult(Status.REJECTED, message, null);
    }

    public static MetaAdManagementResult failed(String message, String knownTargetIds) {
        return new MetaAdManagementResult(Status.FAILED, message, knownTargetIds);
    }

    public static MetaAdManagementResult failed(String message) {
        return new MetaAdManagementResult(Status.FAILED, message, null);
    }
}
