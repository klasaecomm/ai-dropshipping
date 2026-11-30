package dev.aidropshipping.bffaimarketing.stripe;

import jakarta.validation.constraints.NotBlank;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequiredArgsConstructor
@RequestMapping("/bff/stripe")
class StripeWebhookController {

    private final StripeWebhookService webhookService;

    @PostMapping("/webhook")
    Map<String, Object> webhook(
            @RequestHeader(name = "Stripe-Signature") @NotBlank String stripeSignature,
            @RequestBody String payload
    ) {
        return webhookService.handle(payload, stripeSignature);
    }

    @GetMapping("/fulfillments/{storeOrderId}")
    StripeFulfillmentResponse fulfillment(
            @PathVariable @NotBlank String storeOrderId,
            @RequestParam(defaultValue = "false") boolean refresh
    ) {
        return webhookService.fulfillment(storeOrderId, refresh);
    }

    @PostMapping("/fulfillments/{storeOrderId}/refresh")
    StripeFulfillmentResponse refreshFulfillment(@PathVariable @NotBlank String storeOrderId) {
        return webhookService.fulfillment(storeOrderId, true);
    }
}
