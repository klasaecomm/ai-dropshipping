package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;

@FunctionalInterface
interface MetaApiCall<T> {

    T execute() throws APIException;
}
