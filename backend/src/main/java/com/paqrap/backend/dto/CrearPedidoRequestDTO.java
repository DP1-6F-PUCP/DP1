package com.paqrap.backend.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;

/**
 * Solicitud para crear un pedido individual en vivo sobre una ejecución activa (p. ej. {@code DIA_A_DIA}).
 * Ingresa en el instante simulado actual y su plazo debe ser 4, 8, 12, 18 (priorizado) o 36 (regular) horas.
 */
public record CrearPedidoRequestDTO(
        @NotBlank String idCliente,
        @Min(0) int posX,
        @Min(0) int posY,
        @Min(1) int cantidadSolicitada,
        @Min(1) int horasLimite) {
}
