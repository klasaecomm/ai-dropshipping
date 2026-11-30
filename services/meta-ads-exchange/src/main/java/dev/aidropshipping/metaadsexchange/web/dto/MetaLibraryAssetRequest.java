package dev.aidropshipping.metaadsexchange.web.dto;

/** A selected library render. The server pins checksum before accepting a launch. */
public record MetaLibraryAssetRequest(String renderUrl, String checksum) {}
