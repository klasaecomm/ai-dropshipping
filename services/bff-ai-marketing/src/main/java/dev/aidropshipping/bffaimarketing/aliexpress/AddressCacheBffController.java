package dev.aidropshipping.bffaimarketing.aliexpress;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequiredArgsConstructor
@RequestMapping("/bff/address-cache")
class AddressCacheBffController {

    private final AddressCacheClient addressCacheClient;

    @GetMapping("/cities")
    List<AddressCacheClient.CitySuggestionResponse> cities(
            @RequestParam(required = false) @Size(max = 120) String query,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int limit
    ) {
        return addressCacheClient.cities(query, limit);
    }

    @GetMapping("/streets")
    List<AddressCacheClient.StreetResponse> streets(
            @RequestParam(required = false) @Size(max = 10) String postalCode,
            @RequestParam(required = false) @Size(max = 120) String locality,
            @RequestParam(required = false) @Size(max = 120) String query,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int limit
    ) {
        return addressCacheClient.streets(postalCode, locality, query, limit);
    }

    @GetMapping("/postal-places")
    List<AddressCacheClient.PostalPlaceResponse> postalPlaces(
            @RequestParam(required = false) @Size(max = 10) String postalCode,
            @RequestParam(required = false) @Size(max = 120) String locality,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int limit
    ) {
        return addressCacheClient.postalPlaces(postalCode, locality, limit);
    }

    @GetMapping("/postal-codes")
    AddressCacheClient.PostalCodeResolutionResponse postalCodes(
            @RequestParam @NotBlank @Size(max = 120) String locality,
            @RequestParam(required = false) @Size(max = 120) String street,
            @RequestParam(required = false) @Size(max = 40) String buildingNumber,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int limit
    ) {
        return addressCacheClient.resolvePostalCode(locality, street, buildingNumber, limit);
    }
}
