package dev.aidropshipping.bffaimarketing.stripe;

import org.mapstruct.Mapper;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressFulfillmentService;

@Mapper(componentModel = "spring")
interface StripeFulfillmentMapper {

    AliExpressFulfillmentService.ShippingAddress toAliExpressShippingAddress(StripeShippingAddress source);
}
