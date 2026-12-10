import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';

/** Paneles flotantes del mapa, en el orden en que se apilan al abrir la pantalla. */
const PILA = ['relojes', 'flota', 'filtros', 'indicadores'] as const;
export type PanelMapa = (typeof PILA)[number];

/** Distancia (px) al borde izquierdo y al superior del mapa. */
interface Posicion {
  x: number;
  y: number;
}

const MARGEN = 4;
/** La pila arranca a la izquierda, justo debajo de los controles de zoom (ControlesMapa). */
const INICIO_PILA: Posicion = { x: 12, y: 152 };
const SEPARACION = 8;
/** Ancho de los paneles abiertos más anchos: si la pila no cabe a lo alto, sigue en otra columna. */
const ANCHO_COLUMNA = 276;

interface EstadoPaneles {
  /** Abiertos por el usuario; al cargar la página, todos empiezan colapsados. */
  abiertos: Partial<Record<PanelMapa, boolean>>;
  /** Solo los que el usuario arrastró: salen de la pila y quedan donde se soltaron. */
  movidos: Partial<Record<PanelMapa, Posicion>>;
  /** Alto actual de los paneles montados (para apilarlos). */
  altos: Partial<Record<PanelMapa, number>>;
  altoMapa: number;
}

/**
 * Vive en memoria: se conserva al pasar de una sección a otra, pero al recargar la página o iniciar
 * otra simulación los paneles vuelven a empezar colapsados y apilados a la izquierda.
 */
const usePaneles = create<EstadoPaneles>(() => ({ abiertos: {}, movidos: {}, altos: {}, altoMapa: Infinity }));

/** Todos colapsados y de vuelta en la pila (al iniciar una simulación). */
export const reiniciarPaneles = () => usePaneles.setState({ abiertos: {}, movidos: {} });

/**
 * Lugar de un panel en la pila: debajo de los anteriores que sigan en ella o, si ahí no cabe, al
 * comienzo de la columna siguiente.
 */
function lugarEnPila(id: PanelMapa, { movidos, altos, altoMapa }: EstadoPaneles): Posicion {
  let { x, y } = INICIO_PILA;
  for (const otro of PILA) {
    const alto = altos[otro] ?? 0;
    if (otro !== id && (movidos[otro] || !alto)) continue;
    if (y + alto > altoMapa - MARGEN && y > INICIO_PILA.y) {
      x += ANCHO_COLUMNA + SEPARACION;
      y = INICIO_PILA.x;
    }
    if (otro === id) break;
    y += alto + SEPARACION;
  }
  return { x, y };
}
/**
 * Panel flotante sobre el mapa que se puede arrastrar (desde su encabezado) y colapsar. Empieza
 * colapsado en la pila de la izquierda; al abrirse empuja a los de abajo en vez de taparlos. Nunca
 * se sale del contenedor (también al cambiar el tamaño de la ventana).
 */
export function usePanelFlotante(id: PanelMapa) {
  const abierto = usePaneles((s) => s.abiertos[id] ?? false);
  const movido = usePaneles((s) => s.movidos[id]);
  const xPila = usePaneles((s) => lugarEnPila(id, s).x);
  const yPila = usePaneles((s) => lugarEnPila(id, s).y);
  const ref = useRef<HTMLElement>(null);
  const arrastre = useRef<{ x: number; y: number; inicio: Posicion } | null>(null);
  const [, reacomodar] = useState(0);

  const acotar = useCallback((p: Posicion): Posicion => {
    const panel = ref.current;
    const padre = panel?.offsetParent as HTMLElement | null;
    if (!panel || !padre) return p;
    return {
      x: Math.max(MARGEN, Math.min(p.x, padre.clientWidth - panel.offsetWidth - MARGEN)),
      y: Math.max(MARGEN, Math.min(p.y, padre.clientHeight - panel.offsetHeight - MARGEN)),
    };
  }, []);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const medir = () => {
      const alto = panel.offsetHeight;
      if (usePaneles.getState().altos[id] !== alto) usePaneles.setState((s) => ({ altos: { ...s.altos, [id]: alto } }));
      const altoMapa = (panel.offsetParent as HTMLElement | null)?.clientHeight;
      if (altoMapa && usePaneles.getState().altoMapa !== altoMapa) usePaneles.setState({ altoMapa });
      reacomodar((n) => n + 1); // el alto propio también cambia el tope inferior
    };
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(panel);
    if (panel.offsetParent) observador.observe(panel.offsetParent);
    return () => {
      observador.disconnect();
      usePaneles.setState((s) => ({ altos: { ...s.altos, [id]: undefined } }));
    };
  }, [id]);

  useEffect(() => {
    const alCambiarVentana = () => reacomodar((n) => n + 1);
    window.addEventListener('resize', alCambiarVentana);
    return () => window.removeEventListener('resize', alCambiarVentana);
  }, []);

  const posicion = acotar(movido ?? { x: xPila, y: yPila });

  const soltar = (e: React.PointerEvent<HTMLElement>) => {
    if (!arrastre.current) return;
    arrastre.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const manejadoresArrastre = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest('button')) return; // los botones no arrastran
      arrastre.current = { x: e.clientX, y: e.clientY, inicio: posicion };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const a = arrastre.current;
      if (!a) return;
      const dx = e.clientX - a.x;
      const dy = e.clientY - a.y;
      // Un clic con un temblor de 1-2 px no saca al panel de la pila.
      if (!usePaneles.getState().movidos[id] && Math.abs(dx) + Math.abs(dy) < 4) return;
      const nueva = acotar({ x: a.inicio.x + dx, y: a.inicio.y + dy });
      usePaneles.setState((s) => ({ movidos: { ...s.movidos, [id]: nueva } }));
    },
    onPointerUp: soltar,
    onPointerCancel: soltar,
  };

  const alternar = () => usePaneles.setState((s) => ({ abiertos: { ...s.abiertos, [id]: !s.abiertos[id] } }));

  return {
    ref,
    style: { left: posicion.x, top: posicion.y } as React.CSSProperties,
    colapsado: !abierto,
    alternar,
    manejadoresArrastre,
  };
}
