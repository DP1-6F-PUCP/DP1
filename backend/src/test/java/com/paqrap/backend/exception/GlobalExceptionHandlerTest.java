package com.paqrap.backend.exception;

import org.apache.catalina.connector.ClientAbortException;
import org.junit.jupiter.api.Test;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

import java.io.IOException;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;

class GlobalExceptionHandlerTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    @Test
    void manejaDesconexionClienteSinLanzarNiResponderError() {
        assertDoesNotThrow(() -> handler.manejarDesconexionCliente(
                new AsyncRequestNotUsableException("ServletOutputStream failed to write: java.io.IOException: Broken pipe")));
        assertDoesNotThrow(() -> handler.manejarDesconexionCliente(
                new ClientAbortException(new IOException("Broken pipe"))));
    }
}
