package dev.aidropshipping.bffaimarketing.aliexpress;

import java.util.List;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

@Component
class AddressCacheClient {

    private static final ParameterizedTypeReference<List<CitySuggestionResponse>> CITY_SUGGESTIONS =
            new ParameterizedTypeReference<>() {
            };
    private static final ParameterizedTypeReference<List<StreetResponse>> STREETS =
            new ParameterizedTypeReference<>() {
            };
    private static final ParameterizedTypeReference<List<PostalPlaceResponse>> POSTAL_PLACES =
            new ParameterizedTypeReference<>() {
            };

    @Qualifier("addressCacheRestClient")
    private final RestClient restClient;

    AddressCacheClient(@Qualifier("addressCacheRestClient") RestClient restClient) {
        this.restClient = restClient;
    }

    AddressValidationResponse validate(AddressValidationRequest request) {
        try {
            return restClient.post()
                    .uri("/api/v1/address-cache/validations")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(request)
                    .retrieve()
                    .body(AddressValidationResponse.class);
        } catch (RestClientResponseException exception) {
            throw new AddressCacheUnavailableException(exception);
        } catch (RestClientException exception) {
            throw new AddressCacheUnavailableException(exception);
        }
    }

    List<CitySuggestionResponse> cities(String query, int limit) {
        try {
            return restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/api/v1/address-cache/cities")
                            .queryParamIfPresent("query", Optional.ofNullable(blankToNull(query)))
                            .queryParam("limit", limit)
                            .build())
                    .retrieve()
                    .body(CITY_SUGGESTIONS);
        } catch (RestClientResponseException exception) {
            throw new AddressCacheUnavailableException(exception);
        } catch (RestClientException exception) {
            throw new AddressCacheUnavailableException(exception);
        }
    }

    List<StreetResponse> streets(String postalCode, String locality, String query, int limit) {
        try {
            return restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/api/v1/address-cache/streets")
                            .queryParamIfPresent("postalCode", Optional.ofNullable(blankToNull(postalCode)))
                            .queryParamIfPresent("locality", Optional.ofNullable(blankToNull(locality)))
                            .queryParamIfPresent("query", Optional.ofNullable(blankToNull(query)))
                            .queryParam("limit", limit)
                            .build())
                    .retrieve()
                    .body(STREETS);
        } catch (RestClientResponseException exception) {
            throw new AddressCacheUnavailableException(exception);
        } catch (RestClientException exception) {
            throw new AddressCacheUnavailableException(exception);
        }
    }

    List<PostalPlaceResponse> postalPlaces(String postalCode, String locality, int limit) {
        try {
            return restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/api/v1/address-cache/postal-places")
                            .queryParamIfPresent("postalCode", Optional.ofNullable(blankToNull(postalCode)))
                            .queryParamIfPresent("locality", Optional.ofNullable(blankToNull(locality)))
                            .queryParam("limit", limit)
                            .build())
                    .retrieve()
                    .body(POSTAL_PLACES);
        } catch (RestClientResponseException exception) {
            throw new AddressCacheUnavailableException(exception);
        } catch (RestClientException exception) {
            throw new AddressCacheUnavailableException(exception);
        }
    }

    PostalCodeResolutionResponse resolvePostalCode(String locality, String street, String buildingNumber, int limit) {
        try {
            return restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/api/v1/address-cache/postal-codes")
                            .queryParam("locality", locality)
                            .queryParamIfPresent("street", Optional.ofNullable(blankToNull(street)))
                            .queryParamIfPresent("buildingNumber", Optional.ofNullable(blankToNull(buildingNumber)))
                            .queryParam("limit", limit)
                            .build())
                    .retrieve()
                    .body(PostalCodeResolutionResponse.class);
        } catch (RestClientResponseException exception) {
            throw new AddressCacheUnavailableException(exception);
        } catch (RestClientException exception) {
            throw new AddressCacheUnavailableException(exception);
        }
    }

    private String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    record AddressValidationRequest(
            String rawAddress,
            String postalCode,
            String locality,
            String street,
            String buildingNumber,
            String apartmentNumber
    ) {
    }

    record AddressValidationResponse(
            boolean valid,
            double confidence,
            AddressPointResponse matchedAddress,
            List<String> checks,
            List<String> suggestions
    ) {
    }

    record AddressPointResponse(
            String postalCode,
            String locality,
            String simc,
            String street,
            String ulic,
            String buildingNumber,
            String terytGmina,
            String voivodeship,
            String county,
            String commune
    ) {
    }

    record CitySuggestionResponse(
            String locality,
            String simc,
            String terytGmina,
            String voivodeship,
            String county,
            String commune,
            List<String> postalCodes
    ) {
    }

    record StreetResponse(
            String postalCode,
            String locality,
            String simc,
            String street,
            String ulic,
            String terytGmina
    ) {
    }

    record PostalPlaceResponse(
            String postalCode,
            String locality,
            String simc,
            String terytGmina,
            String voivodeship,
            String county,
            String commune
    ) {
    }

    record PostalCodeResolutionResponse(
            String postalCode,
            boolean unique,
            List<PostalCodeSuggestionResponse> candidates
    ) {
    }

    record PostalCodeSuggestionResponse(
            String postalCode,
            String locality,
            String simc,
            String street,
            String ulic,
            String terytGmina
    ) {
    }
}

class AddressCacheUnavailableException extends RuntimeException {

    AddressCacheUnavailableException(Throwable cause) {
        super("Address cache validation service is unavailable", cause);
    }
}
