package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaFullLaunchAdSetRequest(
        String name,
        Long dailyBudget,
        String billingEvent,
        String optimizationGoal,
        String targetingJson,
        String promotedObjectJson,
        MetaPlacementRequest placement
) {
    public MetaFullLaunchAdSetRequest(
            String name,
            Long dailyBudget,
            String billingEvent,
            String optimizationGoal,
            String targetingJson,
            String promotedObjectJson
    ) {
        this(name, dailyBudget, billingEvent, optimizationGoal, targetingJson, promotedObjectJson, null);
    }
}
