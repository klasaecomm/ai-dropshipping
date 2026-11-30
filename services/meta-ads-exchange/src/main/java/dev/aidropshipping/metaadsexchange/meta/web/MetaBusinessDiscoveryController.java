package dev.aidropshipping.metaadsexchange.meta.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.meta.application.MetaBusinessDiscoveryService;
import dev.aidropshipping.metaadsexchange.web.dto.MetaBusinessDiscoveryRequest;

import java.util.Map;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/discovery")
class MetaBusinessDiscoveryController {

    private final MetaBusinessDiscoveryService discoveryService;

    @PostMapping("/workspace")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<Map<String, Object>> workspace(@RequestBody MetaBusinessDiscoveryRequest request) {
        return ResponseEntity.ok(discoveryService.discover(request));
    }
}
