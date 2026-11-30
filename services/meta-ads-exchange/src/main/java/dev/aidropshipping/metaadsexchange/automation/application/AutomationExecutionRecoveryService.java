package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.persistence.*;
import dev.aidropshipping.metaadsexchange.meta.application.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/** Resolves the observed result of an accepted command. It has no path to a Meta write. */
@Service
@RequiredArgsConstructor
public class AutomationExecutionRecoveryService {
    private final AutomationRecommendationRepository recommendations;
    private final AutomationActionExecutionRepository executions;
    private final MetaAccountRepository accounts;
    private final MetaAccountCampaignManagementService provider;
    private final MetaCountryCopyService copies;
    private final MetaOperationJournal journal;
    private final ObjectMapper json;
    private final Clock clock;

    @Transactional(timeout = 30)
    public Result recover(UUID accountId, String owner, UUID recommendationId, Closure closure) {
        var recommendation = recommendations.findForApproval(recommendationId, owner, accountId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Automation recommendation not found"));
        var execution = executions.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendationId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Automation execution not found"));
        if (!owner.equals(execution.getOwnerUserId()) || !accountId.equals(execution.getMetaAccountId()))
            throw new IllegalStateException("Execution scope does not match recommendation");
        if (execution.getStatus() == AutomationActionExecutionStatus.COMPLETED || execution.getStatus() == AutomationActionExecutionStatus.FAILED) {
            var saved = evidence(execution);
            if (closure != null && (saved == null || !Objects.equals(saved.fingerprint(), closure.fingerprint())
                    || !Objects.equals(saved.closureReason(), closure.reason() == null ? "" : closure.reason().trim())
                    || !Boolean.TRUE.equals(closure.acceptCurrentState())))
                throw new IllegalStateException("Próbę zakończono już inną decyzją. Odśwież jej wynik.");
            return new Result(execution.getStatus().name(), saved, execution.getUpdatedAt());
        }
        if (execution.getStatus() == AutomationActionExecutionStatus.EXECUTING
                && execution.getUpdatedAt().plus(Duration.ofMinutes(15)).isAfter(clock.instant()))
            throw new IllegalStateException("Próba może nadal być wykonywana. Sprawdź jej wynik po zakończeniu lub po 15 minutach.");
        var account = accounts.findForLaunchResolution(accountId, owner)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta account not found"));
        Observation observed = observe(account, execution);
        String fingerprint = fingerprint(observed);
        String reason = null;
        if (closure != null) {
            reason = closure.reason() == null ? "" : closure.reason().trim();
            if (!Boolean.TRUE.equals(closure.acceptCurrentState()) || reason.length() < 10 || reason.length() > 1000)
                throw new IllegalArgumentException("Potwierdź zamknięcie próby i podaj uzasadnienie (10–1000 znaków).");
            if (!observed.verified() || !observed.closureAllowed() || !fingerprint.equals(closure.fingerprint()))
                throw new IllegalStateException("Bieżący wynik zmienił się lub nie pozwala bezpiecznie zamknąć próby. Odczytaj go ponownie.");
        }
        var evidence = new Evidence(clock.instant(), owner, observed, fingerprint, reason);
        execution.recordRecoveryEvidence(write(evidence));
        if (observed.matched()) {
            execution.complete(observed.targetId()); recommendation.markCompleted();
        } else if (closure != null) {
            String message = "Operator zaakceptował odczytany stan i zamknął próbę bez ponownej zmiany w Meta. Nie potwierdzono pierwotnego wyniku.";
            execution.fail(message); recommendation.markFailed(message);
        } else {
            execution.markUncertain(observed.message()); recommendation.markUncertain(observed.message());
        }
        executions.save(execution); recommendations.save(recommendation);
        return new Result(execution.getStatus().name(), evidence, execution.getUpdatedAt());
    }

    private Observation observe(MetaAccountEntity account, AutomationActionExecutionEntity execution) {
        if (execution.getExecutionMetaAccountId() == null || !execution.getExecutionMetaAccountId().equals(account.getMetaAccountId()))
            return unavailable("Brakuje utrwalonego konta wykonania albo jego konfiguracja wskazuje inne konto. Wynik wymaga sprawdzenia na pierwotnym koncie.");
        try {
            MetaAdsCommand command = json.readValue(execution.getCommandPayload(), MetaAdsCommand.class);
            if (command == null || command.type() == null || !execution.getOwnerUserId().equals(command.ownerUserId())
                    || !execution.getMetaAccountId().equals(command.metaAccountId())
                    || !execution.getIdempotencyKey().equals(command.idempotencyKey()))
                return unavailable("Zapis polecenia nie odpowiada tej próbie.");
            Map<String, String> values = new TreeMap<>();
            values.put("accountId", account.getMetaAccountId());
            values.put("operation", command.type().name());
            boolean matched;
            String target;
            switch (command.type()) {
                case PAUSE_ADSET, SET_ADSET_DAILY_BUDGET, INCREASE_ADSET_DAILY_BUDGET, CUT_ADSET_DAILY_BUDGET -> {
                    var set = provider.getAdSet(account.getId(), account.getOwnerUserId(), command.adSetId());
                    if (set == null || !Objects.equals(command.adSetId(), set.id())
                            || (hasText(command.sourceCampaignId()) && !command.sourceCampaignId().equals(set.campaignId())))
                        return unavailable("Odczytany zestaw nie odpowiada zapisanemu celowi rekomendacji.");
                    target = set.id();values.put("targetId", target);values.put("campaignId", text(set.campaignId()));
                    values.put("status", text(set.status()));values.put("dailyBudget", text(set.dailyBudget()));
                    if (command.type() == MetaAdsCommandType.PAUSE_ADSET) matched = "PAUSED".equals(set.status());
                    else {
                        values.put("expectedDailyBudget", text(command.dailyBudget()));
                        matched = command.dailyBudget() != null && command.dailyBudget() > 0
                                && command.dailyBudget().toString().equals(set.dailyBudget());
                    }
                }
                case PAUSE_AD, ROTATE_CREATIVE -> {
                    var ad = provider.getAd(account.getId(), account.getOwnerUserId(), command.adId());
                    if (ad == null || !Objects.equals(command.adId(), ad.id())
                            || (hasText(command.sourceCampaignId()) && !command.sourceCampaignId().equals(ad.campaignId()))
                            || (hasText(command.adSetId()) && !command.adSetId().equals(ad.adSetId())))
                        return unavailable("Odczytana reklama nie odpowiada zapisanemu celowi rekomendacji.");
                    target = ad.id(); values.put("targetId", target);values.put("campaignId", text(ad.campaignId()));
                    values.put("adSetId", text(ad.adSetId())); values.put("status", text(ad.status()));values.put("creativeId", text(ad.creativeId()));
                    if (command.type() == MetaAdsCommandType.PAUSE_AD) matched = "PAUSED".equals(ad.status());
                    else {
                        values.put("expectedCreativeId", text(command.creativeId()));
                        matched = hasText(command.creativeId()) && command.creativeId().equals(ad.creativeId());
                    }
                }
                case CLONE_WINNER_TO_COUNTRY -> {
                    var steps = journal.list(account.getId(), account.getOwnerUserId(), execution.getIdempotencyKey());
                    var ids = copies.verifyRecordedCopies(command, account, steps);
                    target = String.join(",", ids);values.put("targetId",target);
                    values.put("journal", fingerprint(steps));
                    return new Observation(true,true,false,target,Map.copyOf(values),"Potwierdzono zapisane kopie, powiązania, kraje i pauzę. Nie powtórzono operacji.");
                }
                default -> { return unavailable("Ten zapis nie zawiera obsługiwanej rekomendacji."); }
            }
            return new Observation(true,matched,true,target,Map.copyOf(values),matched
                    ? "Bieżący stan obiektu odpowiada zapisanemu poleceniu. Nie wykonano ponownej zmiany."
                    : "Bieżący stan obiektu różni się od polecenia. Możesz zaakceptować ten stan i zamknąć próbę bez ponawiania zmiany.");
        } catch (Exception failure) {
            return unavailable("Nie udało się potwierdzić pełnego wyniku w Meta. " + MetaApiErrorClassifier.writeFailureDescription(failure));
        }
    }

    public Evidence evidence(AutomationActionExecutionEntity execution) {
        if (execution == null || execution.getRecoveryEvidenceJson() == null) return null;
        try { return json.readValue(execution.getRecoveryEvidenceJson(), Evidence.class); }
        catch (Exception malformed) { throw new IllegalStateException("Nie można odczytać zapisanego dowodu odzyskania wyniku."); }
    }
    private static Observation unavailable(String message) { return new Observation(false,false,false,null,Map.of(),message); }
    private static boolean hasText(String value) { return value != null && !value.isBlank(); }
    private static String text(Object value) { return value == null ? "" : value.toString(); }
    private String write(Object value) {
        try { return json.writer().with(com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).writeValueAsString(value); }
        catch (Exception impossible) { throw new IllegalStateException("Cannot record execution recovery"); }
    }
    private String fingerprint(Object value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(write(value).getBytes(StandardCharsets.UTF_8))); }
        catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }
    public record Observation(boolean verified, boolean matched, boolean closureAllowed, String targetId, Map<String,String> values, String message) {}
    public record Evidence(Instant observedAt, String decidedBy, Observation observation, String fingerprint, String closureReason) {}
    public record Result(String status, Evidence evidence, Instant updatedAt) {}
    public record Closure(String fingerprint, String reason, Boolean acceptCurrentState) {}
}
