package dev.aidropshipping.bffaimarketing.productcatalog;

import java.util.UUID;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequiredArgsConstructor
@RequestMapping("/bff/products")
class CentralProductReadinessController {

    private final CentralProductReadinessService readinessService;

    @GetMapping("/{productId}/readiness")
    ProductReadinessResponse readiness(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String productId,
            @RequestParam(required = false) UUID accountId,
            @RequestParam(required = false) UUID catalogId
    ) {
        return readinessService.readiness(authorization, productId, accountId, catalogId);
    }
}
