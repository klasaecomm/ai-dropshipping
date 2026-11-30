package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APINode;
import com.facebook.ads.sdk.APINodeList;
import com.facebook.ads.sdk.APIException;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.util.ArrayList;
import java.util.List;

final class MetaApiPagination {

    private MetaApiPagination() {
    }

    static <T extends APINode> List<T> collect(APINodeList<T> firstPage) throws APIException {
        List<T> results = new ArrayList<>();
        APINodeList<T> page = firstPage;
        while (page != null) {
            results.addAll(page);
            page = page.nextPage();
        }
        return results;
    }

    static <T extends APINode> List<T> collect(APINodeList<T> firstPage, MetaAccountEntity account,
                                               MetaApiRateLimiter rateLimiter, String operation) throws APIException {
        List<T> results = new ArrayList<>();
        APINodeList<T> page = firstPage;
        while (page != null) {
            results.addAll(page);
            if (!mayHaveNextPage(page)) break;
            APINodeList<T> currentPage = page;
            page = rateLimiter.call(account, operation, currentPage::nextPage);
        }
        return results;
    }
    private static boolean mayHaveNextPage(APINodeList<?> page) {
        // The SDK also follows cursors.after without paging.next. Unknown response shapes keep its fallback.
        try {
            var raw = page.getRawResponseAsJsonObject();
            if (raw == null || !raw.has("data")) return true;
            var paging = raw.getAsJsonObject("paging");
            if (paging == null) return false;
            if (paging.has("next") && !paging.get("next").isJsonNull()) return true;
            var cursors = paging.getAsJsonObject("cursors");
            return cursors != null && cursors.has("after") && !cursors.get("after").isJsonNull();
        } catch (RuntimeException unknownShape) {
            return true;
        }
    }

}
