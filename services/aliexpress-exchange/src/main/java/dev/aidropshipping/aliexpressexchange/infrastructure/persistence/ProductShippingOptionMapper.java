package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;

@Mapper(componentModel = "spring")
interface ProductShippingOptionMapper {

    AliExpressShippingOption toDomain(ProductShippingOptionEntity entity);

    @Mapping(target = "id", ignore = true)
    @Mapping(target = "sourceId", ignore = true)
    @Mapping(target = "localProductId", ignore = true)
    @Mapping(target = "aliExpressProductId", ignore = true)
    @Mapping(target = "aliExpressSkuId", ignore = true)
    @Mapping(target = "countryIsoCode", ignore = true)
    @Mapping(target = "quantity", ignore = true)
    @Mapping(target = "optionOrder", ignore = true)
    @Mapping(target = "refreshedAt", ignore = true)
    ProductShippingOptionEntity toEntity(AliExpressShippingOption option);

    default LocalProductId mapLocalProductId(String value) {
        return new LocalProductId(value);
    }

    default AliExpressProductId mapAliExpressProductId(String value) {
        return new AliExpressProductId(value);
    }

    default AliExpressSkuId mapAliExpressSkuId(String value) {
        return new AliExpressSkuId(value);
    }

    default String map(LocalProductId value) {
        return value.value();
    }

    default String map(AliExpressProductId value) {
        return value.value();
    }

    default String map(AliExpressSkuId value) {
        return value.value();
    }
}
