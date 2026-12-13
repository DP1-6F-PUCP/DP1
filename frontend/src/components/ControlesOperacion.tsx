import React, { useEffect, useRef, useState } from 'react';
import { Ban, PackagePlus, Play, Plus, Square } from 'lucide-react';
import type { TipoEscenarioBackend } from '../types/backend';
import { useEscenario } from '../features/escenario/hooks/useEscenario';
import { BOTON_BARRA } from '../utils/estilosBarra';
import { confirmar } from './Confirmacion';

const ESCENARIO: Record<TipoEscenarioBackend, { corto: string; nombre: string; color: string }> = {
  DIA_A_DIA: { corto: 'HOY', nombre: 'Tiempo Real', color: 'text-emerald-300' },
  CINCO_DIAS: { corto: '5D', nombre: 'Simulación 5 Días', color: 'text-sky-300' },
  COLAPSO_LOGISTICO: { corto: 'COL', nombre: 'Colapso Logístico', color: 'text-rose-300' },
};

/**
 * La simulación en curso, en una sola pieza al pie de la barra lateral: qué escenario corre, si está
 * activa o en pausa (punto verde o ámbar) y sus controles: reanudar (en pausa) y detener. Reemplaza a la barra superior, que le quitaba alto al mapa.
 */
export const ControlesOperacion: React.FC = () => {
  const { ejecucion, reanudar, detener, isReanudando, isDeteniendo } = useEscenario();
  const pausada = ejecucion?.estado === 'PAUSADA';
  const puedeControlar = ejecucion?.estado === 'EN_CURSO' || ejecucion?.estado === 'INICIADA' || pausada;

  const stop = async () => {
    if (!ejecucion) return;
    const ok = await confirmar({
      titulo: '¿Detener la simulación?', detalle: 'No se puede reanudar después.', accion: 'Detener', tono: 'peligro',
    });
    if (ok) detener(ejecucion.idEjecucion);
  };

  // Sin ejecución, el hueco conserva las tres zonas de la barra.
  if (!ejecucion) return <span aria-hidden />;
  const { corto, nombre, color } = ESCENARIO[ejecucion.tipoEscenario];
  const estado = pausada ? 'en pausa' : puedeControlar ? 'en curso' : 'terminada';

  return (
    <div role="group" aria-label={`Simulación: ${nombre}, ${estado}`}
      className="flex w-11 flex-col items-center gap-1">
      <span title={`${nombre} · ${estado}`} className={`flex flex-col items-center gap-1 pb-1 text-xs font-bold leading-none ${color}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${pausada ? 'bg-amber-400' : puedeControlar ? 'bg-emerald-400' : 'bg-slate-500'}`} aria-hidden />
        {corto}
      </span>
      {puedeControlar && (
        <>
          {pausada && (
            <button type="button" title="Reanudar" aria-label="Reanudar la simulación" disabled={isReanudando}
              onClick={() => reanudar(ejecucion.idEjecucion)}
              className={`${BOTON_BARRA} text-blue-300 hover:bg-blue-500/15`}>
              <Play className="h-4 w-4 fill-current" aria-hidden />
            </button>
          )}
          <button type="button" title="Detener la simulación" aria-label="Detener la simulación" disabled={isDeteniendo}
            onClick={() => void stop()} className={`${BOTON_BARRA} border border-[var(--color-sidebar-border)] bg-white/[0.03] text-rose-400 hover:bg-rose-500/15`}>
            <Square className="h-4 w-4 fill-current" aria-hidden />
          </button>
        </>
      )}
    </div>
  );
};
/**
 * Registrar pedido o bloqueo (solo en tiempo real y con la operación activa). Va arriba en la
 * barra lateral, debajo de la bitácora; el menú se abre hacia la derecha, alineado por arriba.
 */
export const BotonRegistrar: React.FC<{ onNuevoPedido: () => void; onNuevoBloqueo: () => void }> = ({ onNuevoPedido, onNuevoBloqueo }) => {
  const { ejecucion } = useEscenario();
  const activa = ejecucion?.estado === 'EN_CURSO' || ejecucion?.estado === 'INICIADA' || ejecucion?.estado === 'PAUSADA';
  const [menuAbierto, setMenuAbierto] = useState(false);
  const registrarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuAbierto) return;
    const alClic = (e: MouseEvent) => { if (!registrarRef.current?.contains(e.target as Node)) setMenuAbierto(false); };
    const alTecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuAbierto(false); };
    window.addEventListener('mousedown', alClic);
    window.addEventListener('keydown', alTecla);
    return () => {
      window.removeEventListener('mousedown', alClic);
      window.removeEventListener('keydown', alTecla);
    };
  }, [menuAbierto]);

  if (!activa || ejecucion?.tipoEscenario !== 'DIA_A_DIA') return null;

  const opciones = [
    { Icono: PackagePlus, color: 'text-cyan-400', titulo: 'Nuevo pedido', detalle: 'Cliente, destino y plazo', abrir: onNuevoPedido },
    { Icono: Ban, color: 'text-amber-400', titulo: 'Nuevo bloqueo vial', detalle: 'Tramos cerrados y horario', abrir: onNuevoBloqueo },
  ];

  return (
    <div ref={registrarRef} className="relative">
      <button type="button" id="btn-registrar" aria-haspopup="menu" aria-expanded={menuAbierto}
        aria-label="Registrar pedido o bloqueo" title="Registrar pedido o bloqueo"
        onClick={() => setMenuAbierto((v) => !v)} className={`${BOTON_BARRA} text-cyan-300 hover:bg-cyan-500/15`}>
        <Plus className="h-5 w-5" aria-hidden />
      </button>
      {menuAbierto && (
        <div role="menu" aria-label="Registrar en operación"
          className="tema-panel absolute top-0 left-[calc(100%+12px)] w-56 overflow-hidden rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)] p-1.5 shadow-2xl">
          {opciones.map(({ Icono, color, titulo, detalle, abrir }) => (
            <button key={titulo} type="button" role="menuitem" onClick={() => { setMenuAbierto(false); abrir(); }}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">
              <Icono className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} aria-hidden />
              <span>
                <span className="block text-xs font-semibold text-white">{titulo}</span>
                <span className="block text-[11px] text-slate-400">{detalle}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};