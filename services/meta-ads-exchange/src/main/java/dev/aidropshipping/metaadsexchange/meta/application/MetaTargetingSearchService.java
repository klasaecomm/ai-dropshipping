package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APINodeList;
import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.AdAccountTargetingUnified;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaTargetingSearchResponse;

import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaTargetingSearchService {

    private final MetaAccountService accountService;
    private final MetaApiContextFactory contextFactory;
    private final MetaApiRateLimiter rateLimiter;

    @Transactional(readOnly = true)
    public List<MetaTargetingSearchResponse> search(UUID accountId, String ownerUserId, String type, String query)
            throws APIException {
        if (!"adinterest".equalsIgnoreCase(type)) {
            throw new IllegalArgumentException("Only targeting search type 'adinterest' is supported");
        }

        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        APINodeList<AdAccountTargetingUnified> results = rateLimiter.call(account, "targeting.search", () ->
                contextFactory.adAccountFor(account)
                        .getTargetingSearch()
                        .setQ(query)
                        .setWhitelistedTypes(List.of(AdAccountTargetingUnified.EnumWhitelistedTypes.VALUE_INTERESTS))
                        .requestIdField()
                        .requestNameField()
                        .requestTypeField()
                        .requestPathField()
                        .requestAudienceSizeLowerBoundField()
                        .requestAudienceSizeUpperBoundField()
                        .execute());

        return MetaApiPagination.collect(results, account, rateLimiter, "targeting.search.page").stream()
                .map(result -> new MetaTargetingSearchResponse(
                        result.getFieldId(),
                        result.getFieldName(),
                        result.getFieldType(),
                        result.getFieldPath(),
                        result.getFieldAudienceSizeLowerBound(),
                        result.getFieldAudienceSizeUpperBound()
                ))
                .toList();
    }
}
