package com.paqrap.backend.dto;

import com.paqrap.exposicion.EstadoOperacionDTO;
import com.paqrap.exposicion.EventoDTO;
import com.paqrap.exposicion.ServicioPlanificacion.AvisoOperacionDTO;

import java.util.List;

/**
 * Mensaje empujado por {@code /ws/simulation}. {@code LOTE_ACTUALIZADO}: un lote de planificación
 * completo (rutas, paradas, eventos) -- el frontend interpola la posición de cada vehículo entre
 * lotes. {@code RELOJ} / {@code AVERIA}: avisos inmediatos entre lotes ({@code aviso}).
 *
 * @param servidorMs hora del servidor al enviar (epoch ms): el navegador calcula con ella la
 *         diferencia de su reloj y así todos muestran la misma hora del mapa
 */
public record TickUpdateDTO(String event, EstadoOperacionDTO estado, List<EventoDTO> alertas, long servidorMs,
        AvisoOperacionDTO aviso) {
}
