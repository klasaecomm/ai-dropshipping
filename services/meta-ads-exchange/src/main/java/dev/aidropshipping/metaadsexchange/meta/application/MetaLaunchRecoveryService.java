package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.meta.web.MetaResponseMapper;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.time.Instant;
import java.util.*;

@Service
@RequiredArgsConstructor
@Transactional(readOnly=true)
public class MetaLaunchRecoveryService {
    private final MetaAccountRepository accounts;
    private final MetaFullLaunchRequestRepository launches;
    private final MetaOperationJournal journal;
    private final MetaResponseMapper mapper;
    private final ObjectMapper json;
    private final MetaLaunchResolutionStore resolutions;
    private final MetaLibraryAssetImportService imports;

    private MetaAccountEntity account(UUID id, String owner) {
        return accounts.findByIdAndOwnerUserId(id,owner).orElseThrow(()->new MetaResourceNotFoundException("Meta account not found"));
    }
    public MetaFullLaunchInspection inspect(UUID accountId, String owner, UUID requestId) {
        var account=account(accountId,owner);
        var row=launches.findById(requestId).filter(r->owner.equals(r.getOwnerUserId())&&accountId.equals(r.getMetaAccountId()))
                .orElseThrow(()->new MetaResourceNotFoundException("Meta full launch request not found"));
        return inspection(account,row);
    }
    public Lookup lookup(UUID accountId, String owner, String key) {
        var account=account(accountId,owner);
        if(key==null||key.isBlank()||key.length()>255)throw new IllegalArgumentException("Invalid launch identity");
        return new Lookup(launches.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(owner,accountId,key.trim())
                .map(row->inspection(account,row)).orElse(null));
    }
    public History history(UUID accountId, String owner, String productId, int page, int size) {
        var account=account(accountId,owner);
        if(page<0||size<1||size>50)throw new IllegalArgumentException("Invalid launch history page");
        var paging=PageRequest.of(page,size);
        var rows=productId==null?launches.findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDescIdDesc(owner,accountId,paging)
                :launches.findAllByOwnerUserIdAndMetaAccountIdAndProductIdOrderByCreatedAtDescIdDesc(owner,accountId,productId,paging);
        return new History(rows.getContent().stream().map(row->inspection(account,row)).toList(),rows.getTotalElements(),page,size);
    }
    private MetaFullLaunchInspection inspection(MetaAccountEntity account, MetaFullLaunchRequestEntity row) {
        var steps=new ArrayList<>(journal.list(row.getMetaAccountId(),row.getOwnerUserId(),"full-launch:"+row.getId()));
        boolean unreadable=false;
        try {
            var request=json.readValue(row.getPayloadJson(),MetaFullLaunchRequest.class);
            if(request.libraryAssets()!=null&&row.getExecutionMetaAccountId()!=null)for(var entry:request.libraryAssets().entrySet()) {
                if(entry.getValue()==null||entry.getValue().checksum()==null){unreadable=true;continue;}
                String key="library:"+entry.getKey()+":"+entry.getValue().checksum()+":"+row.getExecutionMetaAccountId();
                steps.addAll(journal.list(row.getMetaAccountId(),row.getOwnerUserId(),key));
                if(row.getExecutionMetaAccountId().equals(account.getMetaAccountId()))
                    imports.recover(account,row.getOwnerUserId(),new CreativeLibrarySourceClient.Selection(
                            UUID.fromString(request.productId()),entry.getKey(),entry.getValue().renderUrl()),entry.getValue().checksum());
            }
        } catch(Exception e){unreadable=true;}
        steps.sort(Comparator.comparing(MetaOperationJournal.Step::createdAt).thenComparing(MetaOperationJournal.Step::id));
        boolean cancelled=row.isCancelledBeforeDispatch();
        boolean closed=row.isClosedAfterReview();
        boolean complete=row.getStatus()==MetaRequestStatus.COMPLETED;
        var resolution=resolutions.summary(row.getMetaAccountId(),row.getOwnerUserId(),row.getId());
        boolean failed=row.getStatus()==MetaRequestStatus.FAILED;
        boolean stale=row.getUpdatedAt().plusSeconds(900).isBefore(Instant.now());
        boolean unknown=steps.stream().anyMatch(s->!"COMPLETED".equals(s.status()));
        boolean rebound=row.getExecutionMetaAccountId()!=null&&!row.getExecutionMetaAccountId().equals(account.getMetaAccountId());
        boolean legacy=row.getExecutionMetaAccountId()==null||row.getExecutionConfigurationJson()==null;
        boolean configurationChanged=!legacy&&!MetaLaunchConfiguration.matches(row,account);
        boolean created=steps.stream().anyMatch(s->s.operation().startsWith("FULL_LAUNCH_")&&"COMPLETED".equals(s.status()))||row.getMetaCampaignId()!=null||row.getMetaAdSetIdsJson()!=null||row.getMetaCreativeIdsJson()!=null||row.getMetaAdIdsJson()!=null;
        boolean compensation=failed&&created&&row.getCompensationStatus()!=MetaLaunchCompensationStatus.COMPLETED;
        boolean review=!complete&&!cancelled&&!closed&&(legacy||rebound||configurationChanged||unreadable||compensation||(unknown&&(failed||stale)));
        boolean retry=!complete&&!cancelled&&!closed&&!review&&!unknown&&(failed||stale);
        String message=closed?"Częściową próbę zamknięto po sprawdzeniu obiektów. Nie zostanie ponowiona; zapisane obiekty pozostają w Meta.":cancelled?"Próba została anulowana przed wykonaniem. Możesz przygotować nową kampanię.":complete?"Kampania została utworzona. Możesz świadomie rozpocząć nową kampanię."
                :rebound?"Konto Meta zmieniło się od przyjęcia zlecenia. Wynik wymaga sprawdzenia na pierwotnym koncie."
                :configurationChanged?"Konfiguracja strony, konta lub tokena zmieniła się od przyjęcia próby. Sprawdź istniejący wynik przed dalszą decyzją."
                :legacy?"Starsze zlecenie wymaga sprawdzenia dotychczasowych wyników. Nie twórz jego kopii w celu ponowienia."
                :review?"Wynik części operacji wymaga sprawdzenia. Nowa próba może utworzyć drugą kampanię."
                :failed?"Tworzenie przerwano. Zachowano potwierdzone etapy; możesz ponowić to samo zlecenie."
                :"Zlecenie pozostaje zapisane. Sprawdzanie postępu nie tworzy nowej kampanii.";
        if(resolution!=null)message="Zlecenie zakończono decyzją operatora po zaakceptowaniu istniejącego wyniku i zapisanych różnic. Nie wykonano ponownego tworzenia ani zmiany emisji.";
        return new MetaFullLaunchInspection(mapper.toResponse(row),row.getCampaignName(),row.getProductId(),row.getBrandId(),steps,review,retry,complete||cancelled||closed||(failed&&!review&&!unknown&&row.getNextRetryAt()==null),cancelled,closed,message,resolution);
    }
    public record Lookup(MetaFullLaunchInspection launch) {}
    public record History(List<MetaFullLaunchInspection> items,long total,int page,int size) {}
}
