package dev.aidropshipping.aliexpressexchange.config.observability;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class HttpRequestLoggingFilterTests {

    private final HttpRequestLoggingFilter filter = new HttpRequestLoggingFilter();

    @Test
    void preservesSafeRequestIdAndReturnsItToCaller() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/aliexpress/orders");
        request.addHeader(HttpRequestLoggingFilter.REQUEST_ID_HEADER, "checkout-123");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, (req, res) -> ((HttpServletResponse) res).setStatus(201));

        assertThat(response.getHeader(HttpRequestLoggingFilter.REQUEST_ID_HEADER)).isEqualTo("checkout-123");
        assertThat(response.getStatus()).isEqualTo(201);
    }

    @Test
    void replacesUnsafeRequestId() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/aliexpress/orders/1/status");
        request.addHeader(HttpRequestLoggingFilter.REQUEST_ID_HEADER, "bad\nforged-log");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, (req, res) -> { });

        assertThat(response.getHeader(HttpRequestLoggingFilter.REQUEST_ID_HEADER))
                .matches("[0-9a-f-]{36}")
                .doesNotContain("forged-log");
    }
}
