package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.util.List;
import java.util.Optional;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.data.jpa.repository.JpaRepository;

interface JpaProductAliExpressSourceRepository extends JpaRepository<ProductAliExpressSourceEntity, Long> {

    List<ProductAliExpressSourceEntity> findAllByOrderByLocalProductIdAscPriorityAsc();

    List<ProductAliExpressSourceEntity> findByLocalProductIdOrderByPriorityAsc(String localProductId);

    Optional<ProductAliExpressSourceEntity> findByIdAndLocalProductId(Long id, String localProductId);

    void deleteByLocalProductId(String localProductId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from ProductAliExpressSourceEntity s where s.localProductId = :product order by s.priority")
    List<ProductAliExpressSourceEntity> lockSources(@Param("product") String localProductId);
}
