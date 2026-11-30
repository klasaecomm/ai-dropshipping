package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

public class AliExpressAddressResolutionException extends RuntimeException {

    private final String countryIsoCode;
    private final String province;
    private final String city;

    public AliExpressAddressResolutionException(String countryIsoCode, String province, String city) {
        super("AliExpress delivery address was not found in the address dictionary; choose province and city from AliExpress suggestions");
        this.countryIsoCode = countryIsoCode;
        this.province = province;
        this.city = city;
    }

    public String countryIsoCode() {
        return countryIsoCode;
    }

    public String province() {
        return province;
    }

    public String city() {
        return city;
    }
}
