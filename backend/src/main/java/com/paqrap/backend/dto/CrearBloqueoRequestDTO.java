package com.paqrap.backend.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

/**
 * Solicitud para crear un bloqueo vial individual en vivo sobre una ejecución activa (p. ej. {@code DIA_A_DIA}).
 */
public record CrearBloqueoRequestDTO(
        @NotEmpty @Size(min = 2) List<@Valid NodoRequestDTO> nodos,
        Instant fechaInicio,
        @NotNull Instant fechaFin) {

    public record NodoRequestDTO(@Min(0) int x, @Min(0) int y) {
    }
}
