package dev.aidropshipping.metaadsexchange.meta.application;

public class MetaAdsCommandPayloadException extends RuntimeException {

    public MetaAdsCommandPayloadException(String message) {
        super(message);
    }

    public MetaAdsCommandPayloadException(String message, Throwable cause) {
        super(message, cause);
    }
}
