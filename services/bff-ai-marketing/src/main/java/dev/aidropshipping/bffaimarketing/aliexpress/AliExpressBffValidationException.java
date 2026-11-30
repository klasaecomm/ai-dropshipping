package dev.aidropshipping.bffaimarketing.aliexpress;

import org.springframework.http.HttpStatus;

class AliExpressBffValidationException extends RuntimeException {

    private final HttpStatus status;
    private final String field;

    AliExpressBffValidationException(HttpStatus status, String field, String message) {
        super(message);
        this.status = status;
        this.field = field;
    }

    HttpStatus status() {
        return status;
    }

    String field() {
        return field;
    }
}
