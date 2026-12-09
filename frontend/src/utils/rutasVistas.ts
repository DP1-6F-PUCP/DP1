import { useMemo, useRef } from 'react';
import type { RutaDTO } from '../types/backend';

/** Ruta del panel: la del lote visible o una que el navegador ya vio y el backend dejó de enviar. */
export interface RutaVista extends RutaDTO {
  /** true si viene en el lote visible; false si sale de la memoria (ya terminó). */
  vigente: boolean;
}

/**
 * Rutas para seguir en el panel. El backend deja de enviar las rutas FINALIZADAS en
 * EstadoOperacionDTO.rutas, así que se guardan en memoria las que este navegador ya vio:
 * - una ruta que desaparece estando EN_EJECUCION o FINALIZADA se recuerda como FINALIZADA;
 * - una REEMPLAZADA que desaparece se recuerda tal cual;
 * - una PLANIFICADA que desaparece se olvida (el planificador la descartó sin salir).
 * La memoria vive mientras la página esté abierta y se vacía al cambiar de ejecución; tras recargar
 * solo vuelven las rutas que el backend sigue enviando.
 */
export function useRutasVistas(rutas: RutaDTO[] | undefined, idEjecucion: string | null | undefined): RutaVista[] {
  const memoria = useRef<{ idEjecucion: string | null | undefined; rutas: Map<string, RutaDTO> }>({
    idEjecucion,
    rutas: new Map(),
  });
  return useMemo(() => {
    const m = memoria.current;
    if (m.idEjecucion !== idEjecucion) {
      m.idEjecucion = idEjecucion;
      m.rutas = new Map();
    }
    if (!rutas) return [...m.rutas.values()].map((r) => ({ ...r, vigente: false }));
    const actuales = new Set(rutas.map((r) => r.idRuta));
    for (const [id, previa] of m.rutas) {
      if (actuales.has(id)) continue;
      if (previa.estado === 'PLANIFICADA') m.rutas.delete(id);
      else if (previa.estado === 'EN_EJECUCION') m.rutas.set(id, { ...previa, estado: 'FINALIZADA' });
    }
    // geometria es el camino que le FALTA a la ruta (se acorta mientras avanza): se conserva el más
    // largo visto, que es el más completo, para poder dibujarla entera al elegirla.
    rutas.forEach((r) => {
      const previa = m.rutas.get(r.idRuta);
      m.rutas.set(r.idRuta, previa && previa.geometria.length > r.geometria.length
        ? { ...r, geometria: previa.geometria }
        : r);
    });
    return [...m.rutas.values()].map((r) => ({ ...r, vigente: actuales.has(r.idRuta) }));
  }, [rutas, idEjecucion]);
}
