package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.sql.PreparedStatement;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Component;
import dev.aidropshipping.aliexpressexchange.domain.port.ExternalOrderIdGenerator;

@Component
@RequiredArgsConstructor
class DatabaseExternalOrderIdGenerator implements ExternalOrderIdGenerator {

    private final JdbcTemplate jdbcTemplate;

    @Override
    public String nextExternalOrderId() {
        KeyHolder keyHolder = new GeneratedKeyHolder();
        jdbcTemplate.update(connection -> {
            PreparedStatement statement = connection.prepareStatement(
                    "INSERT INTO aliexpress_external_order_ids DEFAULT VALUES",
                    new String[] {"id"}
            );
            return statement;
        }, keyHolder);

        Object id = generatedId(keyHolder);
        if (id == null) {
            throw new IllegalStateException("Database did not return generated AliExpress external order id");
        }
        return id.toString();
    }

    private Object generatedId(KeyHolder keyHolder) {
        List<Map<String, Object>> keyList = keyHolder.getKeyList();
        if (keyList.isEmpty()) {
            return null;
        }
        Map<String, Object> keys = keyList.getFirst();
        for (Map.Entry<String, Object> entry : keys.entrySet()) {
            if ("id".equalsIgnoreCase(entry.getKey())) {
                return entry.getValue();
            }
        }
        return keys.values().stream().findFirst().orElse(null);
    }
}
