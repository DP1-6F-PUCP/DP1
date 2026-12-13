import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { BarChart3, Map as MapIcon, Package, Settings, Truck } from 'lucide-react';
import { rutaPedidos } from '../utils/pedidosUrl';
import { CLASE_TONO_ALERTA, useAlertasSecciones } from '../hooks/useAlertasSecciones';
import { CrearPedidoModal } from '../features/pedidos/components/CrearPedidoModal';
import { CrearBloqueoModal } from '../features/bloqueos/components/CrearBloqueoModal';
import { EventLogButton } from '../features/eventos/components/EventLogButton';
import { BOTON_BARRA } from '../utils/estilosBarra';
import { BotonRegistrar, ControlesOperacion } from './ControlesOperacion';

/** Secciones de la aplicación. Operación es el mapa; el resto son páginas de gestión. */
export const SECCIONES = [
  { ruta: '/', nombre: 'Operación', icono: MapIcon, descripcion: 'Mapa en vivo de la operación' },
  { ruta: '/pedidos', nombre: 'Pedidos', icono: Package, descripcion: 'Lista completa con búsqueda, filtros y "Ver en el mapa"' },
  { ruta: '/flota', nombre: 'Flota', icono: Truck, descripcion: 'Vehículos, mantenimientos y averías' },
  { ruta: '/reportes', nombre: 'Reportes', icono: BarChart3, descripcion: 'Indicadores detallados' },
  { ruta: '/configuracion', nombre: 'Configuración', icono: Settings, descripcion: 'Parámetros de la operación' },
] as const;

/**
 * Barra de secciones, fija a la izquierda y siempre angosta (solo íconos, el nombre va en el globo):
 * la ÚNICA navegación de la app. Tres zonas con botones iguales de 40 px:
 *  - arriba, la marca y el registro de eventos;
 *  - al medio, las secciones. Cada una es una ruta real: funcionan "atrás" y los enlaces directos. Los contadores avisan de algo grave en otra
 *    sección (ver useAlertasSecciones);
 *  - abajo, la simulación en curso y sus controles, lejos de la navegación para no detenerla sin querer.
 */
export const NavegacionLateral: React.FC = () => {
  const { porRuta } = useAlertasSecciones();
  const [modal, setModal] = useState<'pedido' | 'bloqueo' | null>(null);

  return (
    <>
      <aside className="tema-panel relative z-[1550] flex w-14 shrink-0 flex-col items-center justify-between border-r border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)] py-3">
        <div className="flex flex-col items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#2E5B9A] text-xs font-bold tracking-wide text-white" title="SysMile" aria-hidden>SM</span>
          <EventLogButton />
          <BotonRegistrar onNuevoPedido={() => setModal('pedido')} onNuevoBloqueo={() => setModal('bloqueo')} />
        </div>

        <nav aria-label="Secciones" className="flex flex-col items-center gap-2">
          {SECCIONES.map(({ ruta, nombre, icono: Icono, descripcion }) => {
            const alerta = porRuta[ruta];
            return (
              <NavLink
                key={ruta}
                to={ruta === '/pedidos' ? rutaPedidos() : ruta}
                end={ruta === '/'}
                title={`${nombre}: ${descripcion}${alerta ? ` · ${alerta.ayuda}` : ''}`}
                aria-label={nombre}
                className={({ isActive }) =>
                  `${BOTON_BARRA} relative ${isActive
                    ? 'bg-cyan-500/15 text-cyan-300 before:absolute before:inset-y-2 before:-left-2 before:w-[3px] before:rounded-r-full before:bg-cyan-400'
                    : 'text-slate-400 hover:bg-white/5 hover:text-white'}`}
              >
                <Icono className="h-5 w-5" aria-hidden />
                {alerta && (
                  // Contador de alertas de la sección: rojo = actuar, ámbar = atención.
                  <span
                    className={`absolute -right-1 -top-1 min-w-[18px] rounded-full px-1 text-center text-[10px] font-bold leading-[18px] ${CLASE_TONO_ALERTA[alerta.tono]}`}
                    aria-label={alerta.ayuda}
                  >
                    {alerta.cantidad > 99 ? '99+' : alerta.cantidad}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <ControlesOperacion />
      </aside>
      <CrearPedidoModal abierto={modal === 'pedido'} onCerrar={() => setModal(null)} />
      <CrearBloqueoModal abierto={modal === 'bloqueo'} onCerrar={() => setModal(null)} />
    </>
  );
};