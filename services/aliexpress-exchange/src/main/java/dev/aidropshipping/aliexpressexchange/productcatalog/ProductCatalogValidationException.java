package dev.aidropshipping.aliexpressexchange.productcatalog;

public class ProductCatalogValidationException extends RuntimeException {

    private final String field;

    public ProductCatalogValidationException(String field, String message) {
        super(message);
        this.field = field;
    }

    public String field() {
        return field;
    }
}
