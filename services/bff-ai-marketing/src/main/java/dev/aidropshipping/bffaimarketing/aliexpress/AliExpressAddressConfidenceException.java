package dev.aidropshipping.bffaimarketing.aliexpress;

import java.util.List;

final class AliExpressAddressConfidenceException extends RuntimeException {

    private final double confidence;
    private final double requiredConfidence;
    private final List<String> checks;
    private final List<String> suggestions;

    AliExpressAddressConfidenceException(
            double confidence,
            double requiredConfidence,
            List<String> checks,
            List<String> suggestions
    ) {
        super("Shipping address confidence %.1f%% is below required %.1f%%"
                .formatted(confidence * 100.0, requiredConfidence * 100.0));
        this.confidence = confidence;
        this.requiredConfidence = requiredConfidence;
        this.checks = checks == null ? List.of() : List.copyOf(checks);
        this.suggestions = suggestions == null ? List.of() : List.copyOf(suggestions);
    }

    double confidence() {
        return confidence;
    }

    double requiredConfidence() {
        return requiredConfidence;
    }

    List<String> checks() {
        return checks;
    }

    List<String> suggestions() {
        return suggestions;
    }
}
