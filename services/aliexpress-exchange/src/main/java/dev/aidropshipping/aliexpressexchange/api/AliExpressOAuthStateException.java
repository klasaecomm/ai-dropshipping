package dev.aidropshipping.aliexpressexchange.api;

public class AliExpressOAuthStateException extends RuntimeException {
    public AliExpressOAuthStateException() {
        super("Autoryzacja wygasła lub została już wykorzystana. Rozpocznij połączenie konta z panelu ponownie.");
    }
}
