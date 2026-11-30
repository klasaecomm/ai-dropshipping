package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingTarget;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductAliExpressMapping;

@Mapper(componentModel = "spring")
interface ProductAliExpressMappingMapper {

    ProductAliExpressMapping toDomain(ProductAliExpressMappingEntity entity);

    @Mapping(target = "id", ignore = true)
    ProductAliExpressMappingEntity toEntity(ProductAliExpressMapping mapping);

    @Mapping(target = "id", ignore = true)
    void updateEntity(ProductAliExpressMapping mapping, @MappingTarget ProductAliExpressMappingEntity entity);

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
