package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestEntity;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;

/** The accepted account configuration is immutable; tokens never enter launch payloads or responses. */
public final class MetaLaunchConfiguration {
    private static final ObjectMapper JSON = new ObjectMapper();
    private MetaLaunchConfiguration() {}

    public static String describe(MetaAccountEntity account) {
        Map<String, String> values = new TreeMap<>();
        values.put("metaAccountId", text(account.getMetaAccountId()));
        values.put("pageId", text(account.getPageId()));
        values.put("pixelId", text(account.getPixelId()));
        values.put("businessId", text(account.getBusinessId()));
        values.put("currency", text(account.getCurrency()));
        values.put("timezone", text(account.getTimezone()));
        try { return JSON.writeValueAsString(values); }
        catch (Exception impossible) { throw new IllegalStateException("Cannot pin launch configuration"); }
    }

    public static String credentialFingerprint(MetaAccountEntity account) {
        if (account.getEncryptedAccessToken() == null || account.getEncryptedAccessToken().isBlank())
            throw new IllegalStateException("Brakuje poświadczenia konta Meta.");
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(account.getEncryptedAccessToken().getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    public static boolean matches(MetaFullLaunchRequestEntity launch, MetaAccountEntity account) {
        return describe(account).equals(launch.getExecutionConfigurationJson())
                && credentialFingerprint(account).equals(launch.getExecutionCredentialFingerprint());
    }

    public static void requireMatches(MetaFullLaunchRequestEntity launch, MetaAccountEntity account) {
        if (launch.getExecutionConfigurationJson() == null || launch.getExecutionCredentialFingerprint() == null)
            throw new IllegalStateException("Starsza próba nie ma utrwalonej strony i poświadczenia. Sprawdź jej wynik przed wznowieniem.");
        if (!matches(launch, account))
            throw new IllegalStateException("Konfiguracja konta, strony lub tokena zmieniła się od przyjęcia próby. Nie można wykonać jej z inną konfiguracją.");
    }

    private static String text(String value) { return value == null ? "" : value.trim(); }
}
