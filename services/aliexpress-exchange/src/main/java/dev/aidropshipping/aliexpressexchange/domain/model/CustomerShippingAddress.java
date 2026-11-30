package dev.aidropshipping.aliexpressexchange.domain.model;

public record CustomerShippingAddress(
        String fullName,
        String phoneNumber,
        String email,
        String countryIsoCode,
        String province,
        String city,
        String addressLine1,
        String addressLine2,
        String zipCode
) {

    public CustomerShippingAddress {
        requireText(fullName, "Customer full name is required");
        requireText(phoneNumber, "Customer phone number is required");
        requireText(countryIsoCode, "Country ISO code is required");
        requireText(city, "City is required");
        requireText(addressLine1, "Address line 1 is required");
        requireText(zipCode, "Zip code is required");
    }

    private static void requireText(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(message);
        }
    }
}
