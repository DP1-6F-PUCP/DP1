import React from 'react';
import { ChevronDown, ChevronUp, CircleParking, Coffee, Filter, GripVertical, Navigation, Wrench, X } from 'lucide-react';
import { DistintivoAveria } from '../../features/flota/components/piezas';
import { useEstadoVisual } from '../../engine/useEstadoVisual';
import { usePanelFlotante } from '../../hooks/usePanelFlotante';
import { useMapStore } from '../../store/mapStore';
import { estadoVehiculo } from '../../utils/filtrosMapa';
import { AVERIAS, contar, GRIS_ALMACEN, Punto } from './LeyendaMapa';

const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400';

/** Un estado de vehículo: ícono del mapa, nombre corto y cantidad. Click = ver solo estos (se suman). */
const Opcion: React.FC<{ valor: string; etiqueta: string; cantidad: number; children: React.ReactNode }> = (
  { valor, etiqueta, cantidad, children },
) => {
  const marcados = useMapStore((s) => s.filtros.vehEstado);
  const alternarFiltro = useMapStore((s) => s.alternarFiltro);
  const activo = marcados.includes(valor);
  const oculto = marcados.length > 0 && !activo;
  return (
    <button
      type="button"
      aria-pressed={activo}
      onClick={() => alternarFiltro('vehEstado', valor)}
      title={activo ? 'Click: quitar filtro' : 'Click: ver solo estos'}
      className={`flex w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10 ${FOCO} ${
        activo ? 'bg-cyan-500/15 ring-1 ring-cyan-400/70' : ''} ${oculto ? 'opacity-40' : ''}`}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>{children}</span>
      <span className="truncate">{etiqueta}</span>
      <span className="ml-auto pl-1 font-mono-code text-[10px] text-slate-400">{cantidad}</span>
    </button>
  );
};

/**
 * Filtro por estado de los vehículos, a la mano sobre el mapa en un panel flotante (como Relojes e
 * Indicadores): se puede mover y plegar con la flecha, y el navegador lo recuerda. Los demás
 * filtros (tipo, carga, pedidos, almacenes) siguen en la leyenda del botón Capas.
 */
export const PanelFiltrosMapa: React.FC = () => {
  const { vehicles } = useEstadoVisual();
  const marcados = useMapStore((s) => s.filtros.vehEstado);
  const alternarFiltro = useMapStore((s) => s.alternarFiltro);
  const quitarFiltro = () => marcados.forEach((v) => alternarFiltro('vehEstado', v));
  const panel = usePanelFlotante('paqrap.panel.filtros', { derecha: 64, vertical: 12 }, 'arriba', 'izquierda');
  const n = contar(vehicles, estadoVehiculo);

  return (
    <section
      ref={panel.ref}
      aria-label="Filtro por estado"
      style={panel.style}
      data-panel-mapa
      className={`tema-panel absolute z-[1050] ${panel.colapsado ? '' : 'w-[248px]'} rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)]/95 text-slate-100 shadow-xl backdrop-blur-sm select-none`}
    >
      <div
        {...panel.manejadoresArrastre}
        title="Arrastra para mover"
        className="flex cursor-grab touch-none items-center gap-1.5 px-2 py-1.5 active:cursor-grabbing"
      >
        <GripVertical className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
        <Filter className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />
        <span className="text-xs font-semibold text-slate-200">Estado</span>
        {marcados.length > 0 && (
          <button
            type="button"
            onClick={quitarFiltro}
            title="Quitar el filtro de estado"
            className={`inline-flex items-center gap-0.5 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-400/50 hover:bg-amber-400/25 ${FOCO}`}
          >
            {marcados.length}<X className="h-2.5 w-2.5" aria-hidden />
          </button>
        )}
        <button
          type="button"
          onClick={panel.alternar}
          aria-expanded={!panel.colapsado}
          aria-label={panel.colapsado ? 'Mostrar estados' : 'Ocultar estados'}
          className={`ml-auto rounded p-0.5 text-slate-400 hover:text-slate-100 ${FOCO}`}
        >
          {panel.colapsado ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>
      </div>

      {!panel.colapsado && (
        <div className="grid grid-cols-2 gap-0.5 px-2 pb-2">
          <Opcion valor="en_ruta" etiqueta="Viajando" cantidad={n.en_ruta ?? 0}><Navigation className="h-3 w-3 text-slate-300" /></Opcion>
          <Opcion valor="entregando" etiqueta="Entregando" cantidad={n.entregando ?? 0}>
            <span className="vehiculo-entregando"><span className="glifo-pulso block h-3 w-3 rounded-[3px] bg-slate-300" /></span>
          </Opcion>
          <Opcion valor="almacen" etiqueta="Va al almacén" cantidad={n.almacen ?? 0}><Punto hex={GRIS_ALMACEN} /></Opcion>
          <Opcion valor="refrigerio" etiqueta="Refrigerio" cantidad={n.refrigerio ?? 0}>
            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-white bg-[#FBBF24]">
              <Coffee className="h-2.5 w-2.5 text-slate-800" strokeWidth={2.8} />
            </span>
          </Opcion>
          <Opcion valor="disponible" etiqueta="Disponible" cantidad={n.disponible ?? 0}><CircleParking className="h-3.5 w-3.5 text-slate-300" /></Opcion>
          <Opcion valor="mantenimiento" etiqueta="Mantenim." cantidad={n.mantenimiento ?? 0}><Wrench className="h-3 w-3 text-slate-300" /></Opcion>
          {AVERIAS.map((a) => (
            <Opcion key={a.valor} valor={a.valor} etiqueta={`Avería ${a.tipo}`} cantidad={n[a.valor] ?? 0}>
              <DistintivoAveria tipo={a.tipo} size={16} />
            </Opcion>
          ))}
        </div>
      )}
    </section>
  );
};
