package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Account and source identity must be confirmed from Meta before recording this relationship. */
@Service
@RequiredArgsConstructor
public class MetaCampaignCopyLineage {
    private final JdbcTemplate jdbc;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordVerifiedCopy(MetaAdsCommand command, String copied, String source) {
        if (copied == null || source == null || copied.equals(source))
            throw new IllegalArgumentException("Campaign copy must have a distinct verified source");
        jdbc.update("""
                INSERT INTO meta_campaign_copy_origins
                    (meta_account_id,owner_user_id,copied_campaign_id,source_campaign_id,verified_at)
                VALUES (?,?,?,?,CURRENT_TIMESTAMP)
                ON CONFLICT (meta_account_id,copied_campaign_id) DO NOTHING
                """,command.metaAccountId(),command.ownerUserId(),copied,source);
        var existing = jdbc.queryForMap("""
                SELECT owner_user_id,source_campaign_id FROM meta_campaign_copy_origins
                WHERE meta_account_id=? AND copied_campaign_id=?
                """,command.metaAccountId(),copied);
        if (!command.ownerUserId().equals(existing.get("owner_user_id")) || !source.equals(existing.get("source_campaign_id")))
            throw new IllegalStateException("Campaign copy has conflicting verified origin");
    }

    public Map<String,String> parents(UUID accountId, String owner, Collection<String> copiedIds) {
        if (copiedIds.isEmpty()) return Map.of();
        var args = new ArrayList<Object>(); args.add(accountId); args.add(owner); args.addAll(copiedIds);
        String placeholders = String.join(",", Collections.nCopies(copiedIds.size(),"?"));
        Map<String,String> result = new LinkedHashMap<>();
        jdbc.query("SELECT copied_campaign_id,source_campaign_id FROM meta_campaign_copy_origins "
                        + "WHERE meta_account_id=? AND owner_user_id=? AND copied_campaign_id IN (" + placeholders + ")",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> result.put(rs.getString(1),rs.getString(2)),args.toArray());
        return Map.copyOf(result);
    }
}
