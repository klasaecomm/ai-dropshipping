package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingTarget;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceCandidate;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;

@Mapper(componentModel = "spring")
interface ProductAliExpressSourceMapper {

    @Mapping(target = "sourceId", source = "id")
    @Mapping(target = "type", source = "sourceType")
    AliExpressSourceCandidate toDomain(ProductAliExpressSourceEntity entity);

    @Mapping(target = "id", source = "sourceId")
    @Mapping(target = "sourceType", source = "type")
    ProductAliExpressSourceEntity toEntity(AliExpressSourceCandidate source);

    @Mapping(target = "id", ignore = true)
    @Mapping(target = "sourceType", source = "type")
    void updateEntity(AliExpressSourceCandidate source, @MappingTarget ProductAliExpressSourceEntity entity);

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
