package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.time.Duration;
import java.time.Instant;
import java.util.*;

/** Idempotent access setup for the account's own ADMIN identity and business-owned Pages. */
@Service
@RequiredArgsConstructor
public class MetaPageAccessService {
    private static final Set<String> REQUIRED = Set.of("MANAGE", "CREATE_CONTENT", "ADVERTISE", "ANALYZE");
    private static final Object[] LOCKS = java.util.stream.IntStream.range(0, 64).mapToObj(i -> new Object()).toArray();
    private final MetaGraphApiClient graph;
    private final MetaTokenEncryptionService encryption;
    private final MetaApiRateLimiter limiter;
    private final MetaBusinessSdkProperties properties;
    private final ObjectMapper mapper;
    private final MetaPagePromotionService promotion;

    public MetaPagePromotionService.Result ensure(MetaAccountEntity account, String requestedPageId) {
        String pageId = MetaCreativeRequestValidator.pageId(requestedPageId, "pageId");
        if (pageId == null) throw new IllegalArgumentException("pageId is required");
        synchronized (LOCKS[Math.floorMod(Objects.hash(account.getMetaAccountId(), pageId), LOCKS.length)]) {
            try {
                Instant blocked = limiter.blockedUntil(account);
                if (blocked != null) return MetaPagePromotionService.rateLimited(account, pageId, blocked);
                String business = account.getBusinessId();
                if (business == null || !business.matches("[0-9]+"))
                    return failure(account, pageId, "META_BUSINESS_REQUIRED", "Konto nie ma przypisanego portfolio Meta.");
                String token = encryption.decrypt(account.getEncryptedAccessToken());
                long deadline = System.nanoTime() + Duration.ofSeconds(40).toNanos();
                JsonNode me = read(account, "/me", token, Map.of("fields", "id"), deadline);
                String userId = me.path("id").asText();
                if (!userId.matches("[0-9]+")) throw new IllegalStateException("Invalid identity");
                var users = list(account, "/" + business + "/system_users", token, "id,role", deadline);
                if (users.stream().noneMatch(u -> userId.equals(u.path("id").asText()) && "ADMIN".equals(u.path("role").asText())))
                    return failure(account, pageId, "META_ADMIN_REQUIRED", "Token integracji nie ma roli administratora portfolio Meta.");
                // A caller cannot use this endpoint to grant access to arbitrary external Pages.
                var owned = list(account, "/" + business + "/owned_pages", token, "id", deadline);
                if (owned.stream().noneMatch(p -> pageId.equals(p.path("id").asText())))
                    return failure(account, pageId, "PAGE_NOT_IN_BUSINESS", "Strona nie należy do portfolio przypisanego do tego konta.");
                Set<String> existing = assignedTasks(account, pageId, token, deadline);
                if (!existing.containsAll(REQUIRED)) {
                    if (!properties.writeEnabled())
                        return failure(account, pageId, "META_WRITES_DISABLED", "Nadawanie dostępu w Meta jest wyłączone na serwerze.");
                    var tasks = new TreeSet<>(existing);
                    tasks.addAll(REQUIRED); // Preserve tasks which were granted before this operation.
                    String payload = limiter.callUnchecked(account, "page.access.assign", () ->
                            graph.post("/" + pageId + "/assigned_users", token, Map.of("user", userId, "tasks", tasks)));
                    if (!mapper.readTree(payload).path("success").asBoolean(false)) throw new IllegalStateException("Assignment not confirmed");
                    if (!assignedTasks(account, pageId, token, deadline).containsAll(REQUIRED))
                        return failure(account, pageId, "PAGE_ACCESS_PENDING", "Meta przyjęła nadanie dostępu, ale jeszcze go nie potwierdziła. System sprawdzi ponownie.");
                }
                return promotion.check(account, pageId);
            } catch (MetaApiRateLimitException throttled) {
                return MetaPagePromotionService.rateLimited(account, pageId, limiter, throttled);
            } catch (Exception ignored) {
                // Provider exceptions can contain tokens and raw URLs. Never expose or log them.
                return failure(account, pageId, "PAGE_ACCESS_SETUP_FAILED", "Nie udało się potwierdzić przygotowania dostępu do Strony w Meta. System ponowi sprawdzenie.");
            }
        }
    }

    private Set<String> assignedTasks(MetaAccountEntity account, String pageId, String token, long deadline) throws Exception {
        for (var page : list(account, "/me/accounts", token, "id,tasks", deadline)) {
            if (!pageId.equals(page.path("id").asText())) continue;
            if (!page.path("tasks").isArray()) throw new IllegalStateException("Missing tasks");
            Set<String> tasks = new HashSet<>();
            for (var task : page.path("tasks")) {
                if (!task.isTextual() || task.asText().isBlank()) throw new IllegalStateException("Invalid task");
                tasks.add(task.asText());
            }
            return tasks;
        }
        return Set.of();
    }

    private List<JsonNode> list(MetaAccountEntity account, String path, String token, String fields, long deadline) throws Exception {
        List<JsonNode> rows = new ArrayList<>();
        Set<String> cursors = new HashSet<>();
        String after = null;
        for (int i = 0; i < 20; i++) {
            var query = new LinkedHashMap<String, Object>();
            query.put("fields", fields); query.put("limit", 100);
            if (after != null) query.put("after", after);
            JsonNode root = read(account, path, token, query, deadline);
            if (!root.path("data").isArray()) throw new IllegalStateException("Invalid list");
            for (var row : root.path("data")) {
                if (!row.path("id").isTextual() || !row.path("id").asText().matches("[0-9]+"))
                    throw new IllegalStateException("Invalid object identity");
                rows.add(row);
            }
            var paging = root.path("paging");
            var next = paging.path("next");
            var cursor = paging.path("cursors").path("after");
            if ((!paging.isMissingNode() && !paging.isNull() && !paging.isObject())
                    || (!next.isMissingNode() && !next.isNull() && !next.isTextual())) throw new IllegalStateException("Invalid pagination");
            boolean hasNext = next.isTextual() && !next.asText().isBlank();
            if (!hasNext && (root.path("data").isEmpty() || cursor.isMissingNode() || cursor.isNull())) return rows;
            if (!cursor.isTextual() || cursor.asText().isBlank() || cursor.asText().length() > 2048 || !cursors.add(cursor.asText()))
                throw new IllegalStateException("Incomplete pagination");
            after = cursor.asText(); // Rebuild the original endpoint; never follow provider URLs.
        }
        throw new IllegalStateException("Incomplete pagination");
    }

    private JsonNode read(MetaAccountEntity account, String path, String token, Map<String, Object> query, long deadline) throws Exception {
        long remaining = deadline - System.nanoTime();
        if (remaining <= 0) throw new IllegalStateException("Read budget exhausted");
        String payload = limiter.callUnchecked(account, "page.access.read", () -> graph.get(path, token, query, Duration.ofNanos(remaining)));
        if (System.nanoTime() > deadline) throw new IllegalStateException("Read budget exhausted");
        JsonNode root = mapper.readTree(payload);
        if (root == null || !root.isObject() || root.has("error")) throw new IllegalStateException("Invalid response");
        return root;
    }

    private static MetaPagePromotionService.Result failure(MetaAccountEntity account, String pageId, String code, String message) {
        return new MetaPagePromotionService.Result(MetaPagePromotionService.Status.UNVERIFIED,
                account.getMetaAccountId(), pageId, code, message, Instant.now());
    }
}
