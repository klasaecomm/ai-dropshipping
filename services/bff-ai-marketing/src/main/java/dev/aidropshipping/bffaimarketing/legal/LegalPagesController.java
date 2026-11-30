package dev.aidropshipping.bffaimarketing.legal;

import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;

@RestController
class LegalPagesController {

    private static final String SERVICE_NAME = "AI Marketing BFF";
    private static final String CONTACT_EMAIL = "privacy@example.com";
    private static final LocalDate UPDATED_AT = LocalDate.of(2026, 6, 24);

    @GetMapping(value = "/privacy", produces = MediaType.TEXT_HTML_VALUE)
    String privacy() {
        return page(
                "Privacy Policy",
                """
                        <p>%s is a backend-for-frontend service used to connect a user's authorized Meta Ads account with an internal marketing dashboard.</p>
                        <h2>Data we process</h2>
                        <p>We may process Meta user identifiers, business identifiers, page identifiers, ad account identifiers, campaign identifiers, ad set identifiers, ad identifiers, campaign performance metrics, creative metadata, account health status, and technical logs required to operate, secure, and debug the integration.</p>
                        <h2>Access tokens</h2>
                        <p>Meta access tokens are sent only to the backend. Tokens are forwarded to the Meta Ads Exchange service where they are stored encrypted and used only to call Meta APIs requested by an authorized user. Tokens are not returned by the API response.</p>
                        <h2>Purpose</h2>
                        <p>Data is used to display Meta Ads account information, validate campaign readiness, create and manage campaigns, synchronize campaign state, generate operational diagnostics, and support user-requested advertising workflows.</p>
                        <h2>Sharing</h2>
                        <p>Data may be exchanged with Meta Platforms APIs and internal services needed to provide the dashboard. We do not sell personal data and we do not share Meta data with unrelated third parties for their independent marketing purposes.</p>
                        <h2>Retention</h2>
                        <p>Integration data is retained only as long as needed for testing, debugging, security, service operation, auditability, and user-requested campaign management.</p>
                        <h2>Security</h2>
                        <p>Access to the service is protected by authentication and role checks. Sensitive tokens are encrypted at rest in the backend integration service.</p>
                        <h2>User choices</h2>
                        <p>Users can request removal of stored integration data and tokens by contacting %s.</p>
                        """.formatted(SERVICE_NAME, CONTACT_EMAIL)
        );
    }

    @GetMapping(value = "/terms", produces = MediaType.TEXT_HTML_VALUE)
    String terms() {
        return page(
                "Terms of Service",
                """
                        <p>%s is provided as an integration for managing Meta Ads data and campaign launch workflows.</p>
                        <h2>Use of the service</h2>
                        <p>Users must only connect Meta accounts, pages, ad accounts, catalogs, creatives, and tokens they are authorized to use.</p>
                        <h2>Campaign actions</h2>
                        <p>The service may validate, create, edit, pause, archive, or synchronize Meta Ads objects when explicitly requested by an authorized user. Users are responsible for reviewing campaign settings, budgets, targeting, creatives, and publishing state before activating advertising delivery.</p>
                        <h2>Account responsibility</h2>
                        <p>Users are responsible for compliance with Meta policies, applicable advertising laws, product claims, billing configuration, and any costs incurred through their connected Meta ad accounts.</p>
                        <h2>Availability</h2>
                        <p>The service depends on Meta APIs and connected infrastructure. Functionality may be limited by permissions, token status, Meta review state, rate limits, or third-party outages.</p>
                        <h2>Limitations</h2>
                        <p>The service is provided without a guarantee of uninterrupted operation, advertising performance, or campaign results.</p>
                        <h2>Contact</h2>
                        <p>Questions can be sent to %s.</p>
                        """.formatted(SERVICE_NAME, CONTACT_EMAIL)
        );
    }

    @GetMapping(value = "/data-deletion", produces = MediaType.TEXT_HTML_VALUE)
    String dataDeletion() {
        return page(
                "Data Deletion Instructions",
                """
                        <p>To request deletion of data stored by %s, send an email to %s with the Meta user ID, connected ad account ID, and a short deletion request.</p>
                        <p>After verification, we will delete or deactivate stored Meta account configuration, encrypted access tokens, cached campaign data, creative metadata, and related technical records where deletion is technically and legally possible.</p>
                        <p>Deletion requests are normally processed within a reasonable operational period after identity and account ownership verification. Some records may be retained when required for security, fraud prevention, legal compliance, or audit logs.</p>
                        <p>Users can also remove the app from their Meta account settings to revoke future API access. Revoking access stops future API calls but does not automatically delete data already stored by the service; use the email request above for deletion.</p>
                        """.formatted(SERVICE_NAME, CONTACT_EMAIL)
        );
    }

    private static String page(String title, String body) {
        return """
                <!doctype html>
                <html lang="en">
                <head>
                  <meta charset="utf-8">
                  <meta name="viewport" content="width=device-width, initial-scale=1">
                  <title>%s - %s</title>
                  <style>
                    body { margin: 0; font-family: Arial, sans-serif; line-height: 1.6; color: #17202a; background: #f6f8fb; }
                    main { max-width: 860px; margin: 40px auto; padding: 32px; background: #fff; border: 1px solid #d9e2ec; border-radius: 8px; }
                    h1 { margin-top: 0; font-size: 32px; }
                    h2 { margin-top: 28px; font-size: 20px; }
                    p { margin: 12px 0; }
                    .meta { color: #5f6f82; font-size: 14px; }
                  </style>
                </head>
                <body>
                  <main>
                    <h1>%s</h1>
                    <p class="meta">Last updated: %s</p>
                    %s
                  </main>
                </body>
                </html>
                """.formatted(title, SERVICE_NAME, title, UPDATED_AT, body);
    }
}
