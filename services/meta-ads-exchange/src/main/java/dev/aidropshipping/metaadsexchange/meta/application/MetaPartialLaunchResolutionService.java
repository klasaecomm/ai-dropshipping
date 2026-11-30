package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;

/** Explicit operator resolution of a stopped partial launch. Never dispatches a Meta write. */
@Service
@RequiredArgsConstructor
public class MetaPartialLaunchResolutionService {
    private final MetaFullLaunchRequestRepository launches;
    private final MetaAccountRepository accounts;
    private final MetaPartialLaunchStore store;
    private final MetaPartialLaunchVerifier verifier;
    private final MetaOperationJournal journal;
    private final MetaFullLaunchService launchService;
    private final ObjectMapper json;
    private final Clock clock;
    private final jakarta.persistence.EntityManager entities;

    @Transactional(timeout=30)
    public Prepared prepare(UUID account,String owner,UUID request,Selection input) {
        var launch=launch(account,owner,request);var configured=account(account,owner,launch);eligible(launch);
        if(input==null || input.kind()==null || !Set.of("BIND_EXISTING_OBJECT","CLOSE_PARTIAL").contains(input.kind()))throw new IllegalArgumentException("Wybierz sposób rozstrzygnięcia próby.");
        String original=write(launch);
        launchService.restoreCreationReceipts(launch,read(launch.getPayloadJson(),dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest.class));
        launches.saveAndFlush(launch);
        // Fingerprint the durable row, including PostgreSQL's timestamp precision.
        // A JVM nanosecond timestamp otherwise differs on the next HTTP request.
        entities.refresh(launch);
        MetaPartialLaunchStore.StepProof step=null;
        MetaPartialLaunchVerifier.Report report;
        if(input.kind().equals("BIND_EXISTING_OBJECT")) {
            if(input.stepId()==null)throw new IllegalArgumentException("Wybierz nierozstrzygnięty krok.");
            step=store.step(account,owner,request,input.stepId());
            report=verifier.binding(configured,launch,step,input.targetId());
        } else report=verifier.closing(configured,launch);
        Instant now=clock.instant();
        var review=new Review(UUID.randomUUID(),request,owner,account,input,fingerprint(launch),original,step,report,now,now.plusSeconds(300));
        store.review(review);
        return new Prepared(review.id(),request,launch.getCampaignName(),review.expiresAt(),report);
    }

    @Transactional(timeout=30)
    public Decision accept(UUID account,String owner,UUID request,Acceptance input) {
        if(input==null || input.reviewId()==null || !Boolean.TRUE.equals(input.confirmIdentity()))throw new IllegalArgumentException("Potwierdź przejrzaną decyzję i tożsamość obiektów.");
        String reason=input.reason()==null?"":input.reason().trim();
        if(reason.length()<20 || reason.length()>1000)throw new IllegalArgumentException("Podaj uzasadnienie decyzji (20–1000 znaków).");
        var launch=launch(account,owner,request);var configured=account(account,owner,launch);
        var prior=store.decision(account,owner,request,input.reviewId());
        if(prior.isPresent()) {
            if(!prior.get().reason().equals(reason))throw new IllegalStateException("Ten przegląd zakończono już inną decyzją.");
            return prior.get();
        }
        var review=store.review(account,owner,request,input.reviewId());eligible(launch);
        if(!review.expiresAt().isAfter(clock.instant()) || !review.launchFingerprint().equals(fingerprint(launch)))
            throw new IllegalStateException("Przegląd wygasł lub próba zmieniła się. Przygotuj aktualną decyzję.");
        MetaPartialLaunchVerifier.Report fresh;
        if(review.selection().kind().equals("BIND_EXISTING_OBJECT")) {
            var step=store.step(account,owner,request,review.selection().stepId());
            if(!step.equals(review.originalStep()))throw new IllegalStateException("Zapis kroku zmienił się. Przygotuj decyzję ponownie.");
            fresh=verifier.binding(configured,launch,step,review.selection().targetId());
        } else fresh=verifier.closing(configured,launch);
        if(!write(review.report()).equals(write(fresh)))throw new IllegalStateException("Stan obiektów Meta zmienił się od przeglądu. Odczytaj go ponownie.");
        var decision=new Decision(review.id(),request,review.selection().kind(),owner,reason,fresh,clock.instant());
        store.decide(review,decision);
        if(review.selection().kind().equals("BIND_EXISTING_OBJECT")) {
            store.bind(account,owner,request,review.originalStep(),review.selection().targetId());
            launchService.restoreCreationReceipts(launch,read(launch.getPayloadJson(),dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest.class));
            try {
                verifier.closing(configured,launch);
                launch.markCompensationCompleted("Bieżący odczyt potwierdził pauzę rozliczonych obiektów po decyzji operatora.");
            } catch (RuntimeException incomplete) { /* Other unconfirmed steps stay visible and block retry. */ }
        } else launch.closeAfterReview();
        launches.save(launch);
        return decision;
    }

    @Transactional(readOnly=true)
    public List<Decision> history(UUID account,String owner,UUID request) {
        launches.findById(request).filter(row->account.equals(row.getMetaAccountId())&&owner.equals(row.getOwnerUserId()))
                .orElseThrow(()->new MetaResourceNotFoundException("Meta full launch request not found"));
        return store.decisions(account,owner,request);
    }
    private MetaFullLaunchRequestEntity launch(UUID account,String owner,UUID request) {
        return launches.findByIdForExecution(request).filter(row->account.equals(row.getMetaAccountId())&&owner.equals(row.getOwnerUserId()))
                .orElseThrow(()->new MetaResourceNotFoundException("Meta full launch request not found"));
    }
    private MetaAccountEntity account(UUID account,String owner,MetaFullLaunchRequestEntity launch) {
        var configured=accounts.findForLaunchResolution(account,owner).orElseThrow(()->new MetaResourceNotFoundException("Meta account not found"));
        if(launch.getExecutionMetaAccountId()==null || !launch.getExecutionMetaAccountId().equals(configured.getMetaAccountId()))
            throw new IllegalStateException("Brakuje potwierdzenia pierwotnego konta. Nie można rozstrzygnąć tej próby na innym koncie.");
        return configured;
    }
    private static void eligible(MetaFullLaunchRequestEntity launch) {
        if(launch.getStatus()!=MetaRequestStatus.FAILED || launch.isCancelledBeforeDispatch() || launch.isClosedAfterReview() || launch.getNextRetryAt()!=null)
            throw new IllegalStateException("Rozstrzygnięcie wymaga zatrzymanej próby bez zaplanowanego ponowienia.");
    }
    private String fingerprint(MetaFullLaunchRequestEntity launch) {
        try {return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest((write(launch)+"\n"+write(journal.list(launch.getMetaAccountId(),launch.getOwnerUserId(),"full-launch:"+launch.getId())))
                .getBytes(StandardCharsets.UTF_8)));}catch(Exception e){throw new IllegalStateException("Cannot fingerprint stopped launch");}
    }
    private String write(Object value){try{return json.writer().with(com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).writeValueAsString(value);}catch(Exception e){throw new IllegalStateException("Cannot record partial launch review");}}
    private <T>T read(String value,Class<T> type){try{return json.readValue(value,type);}catch(Exception e){throw new IllegalStateException("Cannot read stopped launch payload");}}
    public record Selection(String kind,UUID stepId,String targetId) {}
    public record Acceptance(UUID reviewId,String reason,Boolean confirmIdentity) {}
    public record Review(UUID id,UUID requestId,String owner,UUID accountId,Selection selection,String launchFingerprint,String originalState,
                         MetaPartialLaunchStore.StepProof originalStep,MetaPartialLaunchVerifier.Report report,Instant createdAt,Instant expiresAt) {}
    public record Prepared(UUID reviewId,UUID requestId,String campaignName,Instant expiresAt,MetaPartialLaunchVerifier.Report report) {}
    public record Decision(UUID reviewId,UUID requestId,String kind,String actor,String reason,MetaPartialLaunchVerifier.Report report,Instant decidedAt) {}
}
