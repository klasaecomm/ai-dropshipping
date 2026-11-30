package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.util.*;

/** Explicit acceptance of an observed, existing result; no provider mutation or automatic equivalence claim. */
@Service
@RequiredArgsConstructor
@Transactional(propagation=Propagation.NOT_SUPPORTED)
public class MetaLaunchResolutionService {
    private final MetaFullLaunchRequestRepository launches;
    private final MetaAccountRepository accounts;
    private final MetaLaunchVerificationService verification;
    private final MetaOperationJournal journal;
    private final MetaLaunchResolutionStore store;
    private final MetaLaunchTransactions transactions;
    private final ObjectMapper json;
    private final Clock clock;

    public PreparedReview prepare(UUID accountId,String owner,UUID requestId) throws APIException {
        account(accountId,owner,false);
        var before=launch(accountId,owner,requestId,false);
        requireEligible(before);
        String original=write(before), fingerprint=fingerprint(before);
        var report=verification.verify(accountId,owner,requestId);
        requireAcceptable(before,report);
        return transactions.commit(()->{
            var current=launch(accountId,owner,requestId,true);
            requireEligible(current);
            requireUnchanged(accountId,owner,current,fingerprint,report);
            Instant now=clock.instant();
            var review=new MetaLaunchResolutionStore.Review(UUID.randomUUID(),requestId,owner,accountId,fingerprint,reportFingerprint(report),original,write(report),now,now.plusSeconds(300));
            store.saveReview(review);
            return new PreparedReview(review.id(),review.requestId(),current.getCampaignName(),review.expiresAt(),report,store.failure(original));
        });
    }

    public MetaLaunchResolutionStore.Summary accept(UUID accountId,String owner,UUID requestId,Acceptance input) throws APIException {
        account(accountId,owner,false);
        if(input==null||input.reviewId()==null||!Boolean.TRUE.equals(input.acceptCurrentState()))
            throw new IllegalArgumentException("Potwierdź zaakceptowanie bieżącego wyniku zlecenia.");
        String reason=input.reason()==null?"":input.reason().trim();
        if(reason.length()<10||reason.length()>1000)throw new IllegalArgumentException("Podaj uzasadnienie decyzji (10–1000 znaków).");
        String decisionFingerprint=sha(reason+"\nACCEPT_EXISTING_RESULT");
        var review=store.review(accountId,owner,requestId,input.reviewId()).orElseThrow(()->new MetaResourceNotFoundException("Nie znaleziono przeglądu tego zlecenia."));
        var prior=store.decision(accountId,owner,requestId);
        if(prior.isPresent())return replay(prior.get(),input.reviewId(),decisionFingerprint);
        try {
            requireFresh(review);
            var before=launch(accountId,owner,requestId,false);
            requireEligible(before);
            if(!review.launchFingerprint().equals(fingerprint(before)))throw changed();
            var freshReport=verification.verify(accountId,owner,requestId);
            requireAcceptable(before,freshReport);
            if(!review.reportFingerprint().equals(reportFingerprint(freshReport)))
                throw new IllegalStateException("Dane w Meta zmieniły się od przygotowania decyzji. Odczytaj i przejrzyj nowy wynik.");
            return transactions.commit(()->{
                // Same lock as retry and worker: completion prevents a delayed delivery from creating again.
                var current=launch(accountId,owner,requestId,true);
                var decided=store.decision(accountId,owner,requestId);
                if(decided.isPresent())return replay(decided.get(),input.reviewId(),decisionFingerprint);
                requireFresh(review);
                requireEligible(current);
                requireUnchanged(accountId,owner,current,review.launchFingerprint(),freshReport);
                Instant now=clock.instant();
                store.decide(review,owner,reason,decisionFingerprint,write(freshReport),now);
                // Original payload, IDs, account pin and failure are retained in the review audit.
                // Do not backfill a legacy execution account or rewrite the original creative mappings.
                current.markCompleted(freshReport.objects().stream().filter(object->"CAMPAIGN".equals(object.type())).findFirst().orElseThrow().id());
                launches.save(current);
                return store.summary(accountId,owner,requestId);
            });
        } catch (APIException | RuntimeException failure) {
            // A concurrent identical decision may commit during our provider reads or checks.
            // Its durable receipt is authoritative even when this caller observed stale state.
            var decided = store.decision(accountId, owner, requestId);
            if (decided.isPresent()) return replay(decided.get(), input.reviewId(), decisionFingerprint);
            throw failure;
        }
    }

    public MetaLaunchResolutionStore.Summary inspect(UUID accountId,String owner,UUID requestId) {
        account(accountId,owner,false);launch(accountId,owner,requestId,false);
        return store.summary(accountId,owner,requestId);
    }
    private MetaLaunchResolutionStore.Summary replay(MetaLaunchResolutionStore.Decision existing,UUID reviewId,String fingerprint) {
        if(!existing.reviewId().equals(reviewId)||!existing.fingerprint().equals(fingerprint))
            throw new IllegalStateException("Zlecenie zakończono już inną decyzją. Odśwież jego wynik.");
        return existing.summary();
    }
    private void requireUnchanged(UUID accountId,String owner,MetaFullLaunchRequestEntity row,String expected,MetaLaunchVerificationService.Report report) {
        var account=account(accountId,owner,true);
        if(!expected.equals(fingerprint(row))||!report.physicalAccountId().equals(account.getMetaAccountId()))throw changed();
    }
    private void requireFresh(MetaLaunchResolutionStore.Review review) {
        if(!review.expiresAt().isAfter(clock.instant()))throw new IllegalStateException("Przegląd wygasł. Przygotuj decyzję ponownie na aktualnych danych.");
    }
    private static void requireEligible(MetaFullLaunchRequestEntity row) {
        if(row.isCancelledBeforeDispatch()||row.isClosedAfterReview()||row.getStatus()!=MetaRequestStatus.FAILED||row.getCurrentStep()!=MetaLaunchStep.READBACK||row.getNextRetryAt()!=null)
            throw new IllegalStateException("Ta decyzja wymaga przerwanego odczytu końcowego i braku zaplanowanego ponowienia. Najpierw sprawdź aktualny stan zlecenia.");
    }
    private static void requireAcceptable(MetaFullLaunchRequestEntity row,MetaLaunchVerificationService.Report report) {
        Set<String> accepted=Set.of("CREATIVE_LINK","STATUS","LEGACY_ACCOUNT");
        if(!row.getId().equals(report.requestId())||report.objects().isEmpty()
                ||report.differences().stream().anyMatch(d->!accepted.contains(d.code()))
                ||report.objects().stream().filter(o->"CAMPAIGN".equals(o.type())).count()!=1
                ||report.objects().stream().anyMatch(o->o.id()==null||o.id().isBlank()||o.status()==null||o.status().isBlank()
                    ||("AD".equals(o.type())&&(o.creativeId()==null||o.creativeId().isBlank()||o.parentId()==null)))
                ||report.objects().stream().map(o->o.type()+":"+o.id()).distinct().count()!=report.objects().size())
            throw new IllegalStateException("Brakuje pewnego powiązania wszystkich obiektów z tym zleceniem. Nie można zaakceptować niepełnego lub niepewnego wyniku.");
    }
    private MetaAccountEntity account(UUID id,String owner,boolean lock) {
        return (lock?accounts.findForLaunchResolution(id,owner):accounts.findByIdAndOwnerUserId(id,owner))
                .orElseThrow(()->new MetaResourceNotFoundException("Meta account not found"));
    }
    private MetaFullLaunchRequestEntity launch(UUID account,String owner,UUID id,boolean lock) {
        return (lock?launches.findByIdForExecution(id):launches.findById(id))
                .filter(row->owner.equals(row.getOwnerUserId())&&account.equals(row.getMetaAccountId()))
                .orElseThrow(()->new MetaResourceNotFoundException("Meta full launch request not found"));
    }
    private String fingerprint(MetaFullLaunchRequestEntity row) {
        var steps=journal.list(row.getMetaAccountId(),row.getOwnerUserId(),"full-launch:"+row.getId()).stream().sorted(Comparator.comparing(MetaOperationJournal.Step::id)).toList();
        return sha(write(row)+"\n"+write(steps));
    }
    private String reportFingerprint(MetaLaunchVerificationService.Report report) {
        ObjectNode value=json.valueToTree(report);value.remove(List.of("startedAt","observedAt"));
        value.set("objects",json.valueToTree(report.objects().stream().sorted(Comparator.comparing(MetaLaunchVerificationService.ObservedObject::type).thenComparing(MetaLaunchVerificationService.ObservedObject::id)).toList()));
        value.set("differences",json.valueToTree(report.differences().stream().sorted(Comparator.comparing(this::write)).toList()));
        return sha(write(value));
    }
    private String write(Object value) {
        try { return json.writeValueAsString(value); }
        catch(Exception e) { throw new IllegalStateException("Nie można zapisać dowodu weryfikacji.",e); }
    }
    private static String sha(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch(Exception impossible) { throw new IllegalStateException(impossible); }
    }
    private static IllegalStateException changed() { return new IllegalStateException("Zlecenie, konto lub potwierdzenia operacji zmieniły się. Przygotuj decyzję ponownie."); }
    public record Acceptance(UUID reviewId,String reason,Boolean acceptCurrentState) {}
    public record PreparedReview(UUID reviewId,UUID requestId,String campaignName,Instant expiresAt,MetaLaunchVerificationService.Report report,MetaLaunchResolutionStore.Failure originalFailure) {}
}
