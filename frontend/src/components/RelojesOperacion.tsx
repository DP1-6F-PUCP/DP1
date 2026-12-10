import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Clock, GripVertical, Timer } from 'lucide-react';
import { simulationEngine } from '../engine/simulationEngine';
import { useScenarioStore } from '../store/scenarioStore';
import { formatBackendSimulatedTime24 } from '../utils/backendTime';
import { usePanelFlotante } from '../hooks/usePanelFlotante';

const horaReal24 = (ms: number) =>
  new Date(ms).toLocaleString('es-PE', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).replace(',', '');

/** Duración sin segundos: "02d 14h 12m", o "14h 12m" si no se piden días y no los hay. */
const duracion = (ms: number | null, siempreDias = false): string => {
  if (ms == null || !Number.isFinite(ms)) return '--';
  const minutosTotales = Math.max(0, Math.floor(ms / 60000));
  const dias = Math.floor(minutosTotales / 1440);
  const horas = Math.floor((minutosTotales % 1440) / 60);
  const minutos = minutosTotales % 60;
  const hm = `${String(horas).padStart(2, '0')}h ${String(minutos).padStart(2, '0')}m`;
  return siempreDias || dias > 0 ? `${String(dias).padStart(2, '0')}d ${hm}` : hm;
};

/** Un reloj por fila: qué reloj es, su fecha y hora, y cuánto va transcurrido. */
const Fila: React.FC<{ etiqueta: string; nombre: string; hora: string; transcurrido: string; color: string }> = ({ etiqueta, nombre, hora, transcurrido, color }) => (
  <div className="flex items-center justify-between gap-2 whitespace-nowrap">
    <span className="w-6 text-[10px] font-medium text-slate-300" title={nombre}>{etiqueta}</span>
    <span className={`font-mono-code text-[11px] font-semibold ${color}`} title={`Hora ${nombre}`}>{hora}</span>
    <span className={`flex items-center gap-1 font-mono-code text-[11px] font-semibold ${color}`} title={`Transcurrido ${nombre}`}>
      <Timer className="h-3 w-3 shrink-0 text-slate-400" aria-label="Transcurrido" />
      {transcurrido}
    </span>
  </div>
);
/**
 * Los relojes de la operación, uno por fila, en un cuadro flotante sobre el mapa (antes iban en fila
 * en la barra superior y no se leían bien). Empieza colapsado (una píldora con la
 * hora) en la pila de paneles de la izquierda y se puede arrastrar a cualquier parte del mapa (ver
 * usePanelFlotante).
 */
export const RelojesOperacion: React.FC = () => {
  const ejecucion = useScenarioStore((s) => s.ejecucion);
  const playbackStartedAtMs = useScenarioStore((s) => s.playbackStartedAtMs);
  const scenarioStartMs = useScenarioStore((s) => s.scenarioStartMs());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const panel = usePanelFlotante('relojes');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Inicio real de la reproducción (mismo criterio que tenía la barra superior).
  const fechaInicioRealMs = (() => {
    if (playbackStartedAtMs != null) return playbackStartedAtMs;
    if (!ejecucion?.fechaInicio) return null;
    const raw = ejecucion.fechaInicio;
    const msUtc = Date.parse(raw);
    const msLocal = Date.parse(raw.endsWith('Z') ? raw.slice(0, -1) : raw);
    // Si la diferencia en UTC está inflada por la zona del servidor (UTC vs UTC-5), usar la local.
    if (Number.isFinite(msLocal) && Number.isFinite(msUtc)) {
      const diffUtc = nowMs - msUtc;
      const diffLocal = nowMs - msLocal;
      if (diffUtc > 3600_000 && diffLocal >= 0 && diffLocal < diffUtc) return msLocal;
    }
    return Number.isFinite(msUtc) ? msUtc : null;
  })();

  const simulado = ejecucion?.tipoEscenario !== 'DIA_A_DIA';
  const nowSimMs = simulationEngine.getSnapshotNow().nowSimMs;
  const horaSim = nowSimMs != null && Number.isFinite(nowSimMs) ? formatBackendSimulatedTime24(nowSimMs) : '--/--/---- --:--';
  const horaSimCorta = nowSimMs != null && Number.isFinite(nowSimMs) ? formatBackendSimulatedTime24(nowSimMs, false) : '--:--';
  const transcurridoSim = duracion(nowSimMs != null && scenarioStartMs != null ? nowSimMs - scenarioStartMs : null, true);
  // Siempre con días: en el colapso logístico la ejecución real puede durar más de un día.
  const transcurridoReal = duracion(fechaInicioRealMs != null ? nowMs - fechaInicioRealMs : null, true);

  return (
    <section
      ref={panel.ref}
      aria-label="Relojes de la operación"
      style={panel.style}
      data-panel-mapa
      className={`tema-panel absolute z-[1100] ${panel.colapsado ? '' : 'w-[276px]'} rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)]/95 text-slate-100 shadow-xl backdrop-blur-sm select-none`}
    >
      <div
        {...panel.manejadoresArrastre}
        title="Arrastra para mover"
        className="flex cursor-grab touch-none items-center gap-1.5 px-2 py-1.5 active:cursor-grabbing"
      >
        <GripVertical className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
        <Clock className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />
        {panel.colapsado ? (
          <span className={`font-mono-code text-[11px] font-semibold ${simulado ? 'text-cyan-300' : 'text-amber-300'}`}>
            {simulado ? horaSimCorta : horaReal24(nowMs).slice(-5)}
          </span>
        ) : (
          <span className="text-xs font-semibold text-slate-200">Relojes</span>
        )}
        <button
          type="button"
          onClick={panel.alternar}
          aria-expanded={!panel.colapsado}
          aria-label={panel.colapsado ? 'Mostrar relojes' : 'Colapsar relojes'}
          className="ml-auto rounded p-0.5 text-slate-400 hover:text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
        >
          {panel.colapsado ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>
      </div>

      {!panel.colapsado && (
        <div className="space-y-1 px-2.5 pb-2">
          {simulado && <Fila etiqueta="Sim." nombre="de la simulación" hora={horaSim} transcurrido={transcurridoSim} color="text-cyan-300" />}
          <Fila etiqueta="Real" nombre="real" hora={horaReal24(nowMs)} transcurrido={transcurridoReal} color="text-amber-300" />
        </div>
      )}
    </section>
  );
};
