package dev.aidropshipping.bffaimarketing.aliexpress;

import org.mapstruct.Mapper;

@Mapper(componentModel = "spring")
interface AliExpressOrderMapper {

    default AliExpressOrderResponse toResponse(AliExpressOrderEntity entity) {
        return new AliExpressOrderResponse(
                entity.getAliExpressOrderId(),
                entity.getExternalOrderId(),
                entity.getLocalProductId(),
                entity.getQuantity(),
                entity.getStatus(),
                entity.getStatusUpdatedAt(),
                tracking(entity),
                shippingAddress(entity),
                entity.getLogisticsServiceName(),
                entity.getCreatedAt(),
                totalAmount(entity)
        );
    }

    private AliExpressTrackingSnapshot tracking(AliExpressOrderEntity entity) {
        if (entity.getTrackingNumber() == null && entity.getTrackingStatusDescription() == null) {
            return null;
        }
        return new AliExpressTrackingSnapshot(
                entity.getTrackingNumber(),
                entity.getTrackingStatusDescription(),
                entity.getTrackingUpdatedAt()
        );
    }

    private AliExpressShippingAddressSnapshot shippingAddress(AliExpressOrderEntity entity) {
        return new AliExpressShippingAddressSnapshot(
                entity.getShippingFullName(),
                entity.getShippingPhoneNumber(),
                entity.getShippingCountryIsoCode(),
                entity.getShippingProvince(),
                entity.getShippingCity(),
                entity.getShippingAddressLine1(),
                entity.getShippingAddressLine2(),
                entity.getShippingZipCode()
        );
    }

    private AliExpressMoneyAmount totalAmount(AliExpressOrderEntity entity) {
        if (entity.getTotalAmountValue() == null && entity.getTotalAmountCurrency() == null) {
            return null;
        }
        return new AliExpressMoneyAmount(entity.getTotalAmountValue(), entity.getTotalAmountCurrency());
    }
}
