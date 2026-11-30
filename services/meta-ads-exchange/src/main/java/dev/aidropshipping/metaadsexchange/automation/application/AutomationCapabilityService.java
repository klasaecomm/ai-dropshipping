package dev.aidropshipping.metaadsexchange.automation.application;

import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.automation.domain.ModuleCapability;

import java.util.List;

@Service
public class AutomationCapabilityService {

    public List<ModuleCapability> listCapabilities() {
        return List.of(
                new ModuleCapability("Campaign launcher", "Creates account-scoped Meta campaigns from presets and supports full launch", ModuleCapability.Status.AVAILABLE, "Endpoint: POST /api/meta/accounts/{accountId}/launch/full"),
                new ModuleCapability("Creative uploader", "Uploads image and video assets from MinIO storage to Meta ad accounts", ModuleCapability.Status.AVAILABLE, "Endpoints: POST /api/meta/accounts/{accountId}/assets/images/upload-from-storage and /videos/upload-from-storage"),
                new ModuleCapability("Budget rules", "Persists recommendations for budget increases or cuts", ModuleCapability.Status.AVAILABLE, "Endpoint: POST /api/meta/accounts/{accountId}/automation/evaluate"),
                new ModuleCapability("Kill rules", "Persists recommendations for pausing weak ad sets", ModuleCapability.Status.AVAILABLE, "Approve endpoint executes PAUSE_ADSET"),
                new ModuleCapability("Scaling rules", "Finds winners and recommends scaling only when order quality is healthy", ModuleCapability.Status.AVAILABLE, "Uses ROAS, contribution margin, refund, chargeback, support, delivery and cash cycle checks"),
                new ModuleCapability("Country expansion", "Clones winning setup to other countries after approval", ModuleCapability.Status.AVAILABLE, "Approve EXPAND_COUNTRIES recommendation with countryCodes and creativeId"),
                new ModuleCapability("Creative fatigue detector", "Detects CTR or ROAS decline and supports approved creative rotation", ModuleCapability.Status.AVAILABLE, "Approve ROTATE_CREATIVE recommendation with creativeId"),
                new ModuleCapability("Alert system", "Stores Slack/Telegram alert delivery attempts", ModuleCapability.Status.AVAILABLE, "Disabled webhooks are recorded as SKIPPED"),
                new ModuleCapability("Spend guard", "Daily limits and emergency stop-losses", ModuleCapability.Status.AVAILABLE, "Rule engine emits STOP_LOSS/PAUSE_AD_SET recommendations"),
                new ModuleCapability("Attribution dashboard", "MER, ROAS, CPA, AOV, CVR and contribution metrics", ModuleCapability.Status.AVAILABLE, "Endpoint: GET /api/meta/accounts/{accountId}/command-center/overview"),
                new ModuleCapability("Cohort tracking", "Tracks sales quality over time from HTTP ingest", ModuleCapability.Status.AVAILABLE, "Endpoint: POST /api/meta/accounts/{accountId}/quality/cohorts"),
                new ModuleCapability("Refund-adjusted ROAS", "Adjusts ROAS for refunds and chargebacks", ModuleCapability.Status.AVAILABLE, "Computed from ingested quality snapshots")
        );
    }
}
