import React, { useEffect, useRef, useState } from 'react';
import { Ban, ChevronDown, Menu, PackagePlus, Play, Plus, Square } from 'lucide-react';
import { useEscenario } from '../features/escenario/hooks/useEscenario';
import { EventLogButton } from '../features/eventos/components/EventLogButton';
import { CrearPedidoModal } from '../features/pedidos/components/CrearPedidoModal';
import { CrearBloqueoModal } from '../features/bloqueos/components/CrearBloqueoModal';
import { useLocation } from 'react-router-dom';
import { seccionDe } from './NavegacionLateral';
import { confirmar } from './Confirmacion';
import { CLASE_TONO_ALERTA, useAlertasSecciones } from '../hooks/useAlertasSecciones';

const NOMBRE_ESCENARIO = {
  DIA_A_DIA: 'Tiempo Real',
  CINCO_DIAS: 'Simulación 5 Días',
  COLAPSO_LOGISTICO: 'Colapso Logístico',
} as const;

interface Props {
  /** Barra de secciones (NavegacionLateral) abierta. */
  menuAbierto?: boolean;
  onAlternarMenu?: () => void;
}

export const OperacionTopbar: React.FC<Props> = ({ menuAbierto, onAlternarMenu }) => {
  const { ejecucion, reanudar, detener, isReanudando, isDeteniendo } = useEscenario();
  const pausada = ejecucion?.estado === 'PAUSADA';
  const seccion = seccionDe(useLocation().pathname);
  const { peor } = useAlertasSecciones();
  const puedeControlar = ejecucion?.estado === 'EN_CURSO' || ejecucion?.estado === 'INICIADA' || pausada;
  const esDiaADia = ejecucion?.tipoEscenario === 'DIA_A_DIA';

  const [menuRegistrarAbierto, setMenuRegistrarAbierto] = useState(false);
  const [modalPedidoAbierto, setModalPedidoAbierto] = useState(false);
  const [modalBloqueoAbierto, setModalBloqueoAbierto] = useState(false);
  const registrarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuRegistrarAbierto) return;
    const alClic = (e: MouseEvent) => {
      if (!registrarRef.current?.contains(e.target as Node)) setMenuRegistrarAbierto(false);
    };
    const alTecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuRegistrarAbierto(false);
    };
    window.addEventListener('mousedown', alClic);
    window.addEventListener('keydown', alTecla);
    return () => {
      window.removeEventListener('mousedown', alClic);
      window.removeEventListener('keydown', alTecla);
    };
  }, [menuRegistrarAbierto]);

  const stop = async () => {
    if (!ejecucion) return;
    const ok = await confirmar({
      titulo: '¿Detener la simulación?', detalle: 'No se puede reanudar después.', accion: 'Detener', tono: 'peligro',
    });
    if (ok) detener(ejecucion.idEjecucion);
  };

  return (
    <>
    <header className="tema-panel relative z-[1300] flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)] px-3 text-slate-300">
      <div className="flex items-center gap-2 shrink-0">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2E5B9A] text-xs font-bold tracking-wide text-white shadow-sm" title="SysMile" aria-hidden>SM</span>
        {onAlternarMenu && (
          <button
            type="button"
            data-boton-menu
            onClick={onAlternarMenu}
            aria-expanded={menuAbierto}
            aria-label={`${menuAbierto ? 'Contraer la barra de secciones' : 'Expandir la barra de secciones'}${peor ? ' (hay alertas)' : ''}`}
            title={menuAbierto ? 'Contraer la barra de secciones' : 'Expandir la barra de secciones'}
            className={`relative flex h-9 w-9 items-center justify-center rounded-lg border transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400 ${
              menuAbierto
                ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300'
                : 'border-[var(--color-sidebar-border)] text-slate-300 hover:bg-white/5 hover:text-white'}`}
          >
            <Menu className="h-5 w-5" aria-hidden />
            {peor && (
              <span className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--color-sidebar-background)] ${CLASE_TONO_ALERTA[peor]}`} aria-hidden />
            )}
          </button>
        )}
        <span className="px-1 text-sm font-semibold text-white">{seccion.nombre}</span>
        <EventLogButton />
      </div>

      {ejecucion && (
        <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-center">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Escenario</div>
          <div className="text-sm font-semibold text-white whitespace-nowrap">
            {NOMBRE_ESCENARIO[ejecucion.tipoEscenario]}
          </div>
        </div>
      )}

      {puedeControlar && ejecucion && (
        <div className="flex shrink-0 items-center gap-2">
          {esDiaADia && (
            <>
              <div ref={registrarRef} className="relative">
                <button
                  type="button"
                  id="btn-registrar-topbar"
                  aria-haspopup="menu"
                  aria-expanded={menuRegistrarAbierto}
                  onClick={() => setMenuRegistrarAbierto((v) => !v)}
                  className="flex h-8 items-center gap-1.5 rounded-lg bg-cyan-600 px-3 text-xs font-semibold text-white transition hover:bg-cyan-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  Registrar
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${menuRegistrarAbierto ? 'rotate-180' : ''}`} aria-hidden />
                </button>

                {menuRegistrarAbierto && (
                  <div
                    role="menu"
                    aria-label="Registrar en operación"
                    className="tema-panel absolute right-0 top-10 z-50 w-56 overflow-hidden rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)] p-1.5 shadow-2xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuRegistrarAbierto(false);
                        setModalPedidoAbierto(true);
                      }}
                      className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
                    >
                      <PackagePlus className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" aria-hidden />
                      <div>
                        <div className="text-xs font-semibold text-white">Nuevo pedido</div>
                        <div className="text-[11px] text-slate-400">Cliente, destino y plazo</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuRegistrarAbierto(false);
                        setModalBloqueoAbierto(true);
                      }}
                      className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400"
                    >
                      <Ban className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden />
                      <div>
                        <div className="text-xs font-semibold text-white">Nuevo bloqueo vial</div>
                        <div className="text-[11px] text-slate-400">Tramos cerrados y horario</div>
                      </div>
                    </button>
                  </div>
                )}
              </div>

              <span className="h-5 w-px bg-[var(--color-sidebar-border)]" aria-hidden />
            </>
          )}

          {pausada && (
            <button
              type="button"
              title="Reanudar"
              disabled={isReanudando}
              onClick={() => reanudar(ejecucion.idEjecucion)}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-blue-500 px-3 text-xs font-semibold text-blue-300 transition hover:bg-blue-500/10 disabled:opacity-50"
            >
              <Play className="h-4 w-4 fill-current" />
              Reanudar
            </button>
          )}
          <button
            type="button"
            title="Detener la simulación"
            aria-label="Detener la simulación"
            disabled={isDeteniendo}
            onClick={() => void stop()}
            className="flex h-8 w-9 items-center justify-center rounded-lg border border-rose-500/70 text-rose-400 transition hover:bg-rose-500/10 disabled:opacity-50"
          >
            <Square className="h-4 w-4 fill-current" />
          </button>
        </div>
      )}
    </header>
    <CrearPedidoModal abierto={modalPedidoAbierto} onCerrar={() => setModalPedidoAbierto(false)} />
    <CrearBloqueoModal abierto={modalBloqueoAbierto} onCerrar={() => setModalBloqueoAbierto(false)} />
    </>
  );
};
