package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

interface JpaAliExpressOrderCommandRepository extends JpaRepository<AliExpressOrderCommandEntity, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select command from AliExpressOrderCommandEntity command where command.externalOrderId = :externalOrderId")
    Optional<AliExpressOrderCommandEntity> findForUpdate(@Param("externalOrderId") String externalOrderId);
}
