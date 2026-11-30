package dev.aidropshipping.metaadsexchange.productcatalog;

public class ProductCatalogNotFoundException extends RuntimeException {

    public ProductCatalogNotFoundException(String productId) {
        super("Supabase product not found: " + productId);
    }
}
