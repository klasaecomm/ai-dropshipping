package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;
import dev.aidropshipping.metaadsexchange.meta.application.MetaOperationJournal;

public record MetaFullLaunchInspection(MetaFullLaunchResponse request, String campaignName, String productId, String brandId,
                                       List<MetaOperationJournal.Step> steps, boolean requiresReview, boolean retryAllowed,
                                       boolean canStartNew, boolean cancelledBeforeDispatch, boolean closedAfterReview, String recoveryMessage,
                                       dev.aidropshipping.metaadsexchange.meta.application.MetaLaunchResolutionStore.Summary resolution) {}
