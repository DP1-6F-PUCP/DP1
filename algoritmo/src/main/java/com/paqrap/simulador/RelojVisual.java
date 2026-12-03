package com.paqrap.simulador;

import java.time.LocalDateTime;

/**
 * Hora que muestra el mapa, común a todos los navegadores. Mientras {@code corriendo}, la hora
 * visible es {@code anclaSimulada + (ahora - anclaRealMs) * k}; detenido, es {@code anclaSimulada}.
 * El backend va adelante de esa hora por los lotes ya calculados (colchón), así cada navegador la
 * calcula con el reloj del servidor y todos muestran el mismo instante.
 *
 * <p>{@code version} sube con cada cambio de ancla (arranque, pausa, reanudación, atraso): un
 * navegador se queda siempre con la más alta que conoce.
 */
public record RelojVisual(long anclaRealMs, LocalDateTime anclaSimulada, float k, boolean corriendo, long version) {

    /** Hora visible en el instante real {@code ahoraMs} (epoch ms del servidor). */
    public LocalDateTime instanteEn(long ahoraMs) {
        if (!corriendo) {
            return anclaSimulada;
        }
        long avanceMs = Math.round(Math.max(0, ahoraMs - anclaRealMs) * (double) k);
        return anclaSimulada.plusNanos(avanceMs * 1_000_000L);
    }
}
