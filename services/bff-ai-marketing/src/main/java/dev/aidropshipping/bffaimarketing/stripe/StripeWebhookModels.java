package dev.aidropshipping.bffaimarketing.stripe;

record StripeShippingAddress(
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
}
