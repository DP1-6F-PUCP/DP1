import React from 'react';
import { ChevronDown, ChevronUp, Gauge, GripVertical, Truck, Warehouse as WarehouseIcon } from 'lucide-react';
import { useAyuda } from './useAyuda';
import { usePanelFlotante } from '../../hooks/usePanelFlotante';
import { useEstadoVisual } from '../../engine/useEstadoVisual';
import { getFleetFill, getWarehousesFill } from '../../utils/indicadoresGlobales';
import { duracionCorta } from '../../utils/estadoPedidos';
import { useUmbrales } from '../../store/umbralesStore';

const HORA = 3_600_000;
/** Ciclo de recarga de los intermedios: múltiplos de su frecuencia desde esta época
 * (mismo criterio que OrquestadorOperacion.recargarAlmacenesSiCorrespondeMedianoche). */
const EPOCA_RECARGA_MS = Date.UTC(2000, 0, 1);

/** Un indicador por fila: ícono y barra con el color del semáforo, porcentaje y cantidades. */
const Fila: React.FC<{ icono: React.ElementType; nombre: string; pct: number; hex: string; actual: number; capacidad: number; ayuda: string }> = (
  { icono: Icono, nombre, pct, hex, actual, capacidad, ayuda },
) => {
  const flotante = useAyuda(ayuda);
  return (
    <div role="group" aria-label={`${nombre}: ${pct} %`} className="flex items-center gap-2 whitespace-nowrap" {...flotante.props}>
      <Icono className="h-4 w-4 shrink-0" style={{ color: hex }} aria-hidden />
      <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-700/70" aria-hidden>
        <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, backgroundColor: hex }} />
      </span>
      <span className="w-9 text-right font-mono-code text-[11px] font-bold text-slate-50">{pct}%</span>
      <span className="w-[68px] text-right font-mono-code text-[10px] text-slate-400">{actual}/{capacidad}</span>
      {flotante.nodo}
    </div>
  );
};

/**
 * Indicadores globales sobre el mapa (rúbrica G01-G04), dos filas: llenado de la flota en conjunto y
 * de los almacenes en conjunto, cada uno con su semáforo. El detalle va en la ayuda; las cuentas por
 * estado están en el panel Flota y cada almacén, en el panel de la derecha.
 * Todo sale del estado visible (mismo instante que el mapa). Panel flotante: se mueve y se colapsa.
 */
export const IndicadoresGlobalesMapa: React.FC = () => {
  const panel = usePanelFlotante('indicadores');
  const { vehicles, warehouses, estadoRaw, marcaVisibleMs } = useEstadoVisual();
  const u = useUmbrales();
  const flota = getFleetFill(vehicles);
  const almacenes = getWarehousesFill(warehouses);

  const porAlmacen = (estadoRaw?.almacenes ?? []).filter((a) => a.capacidadMaxima > 0).map((a) => {
    const ciclo = a.frecuenciaRecargaHoras * HORA;
    const recarga = marcaVisibleMs != null && ciclo > 0
      ? ` · recarga en ${duracionCorta(EPOCA_RECARGA_MS + (Math.floor((marcaVisibleMs - EPOCA_RECARGA_MS) / ciclo) + 1) * ciclo - marcaVisibleMs)}`
      : '';
    return `${a.nombre}: ${Math.round((a.stockActual / a.capacidadMaxima) * 100)}%${recarga}`;
  });

  return (
    <section
      ref={panel.ref}
      style={panel.style}
      aria-label="Indicadores de la operación"
      data-panel-mapa
      className={`tema-panel absolute z-[1000] ${panel.colapsado ? '' : 'w-[276px]'} rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)]/95 text-slate-100 shadow-xl backdrop-blur-sm select-none`}
    >
      <div
        {...panel.manejadoresArrastre}
        className="flex cursor-grab touch-none items-center gap-1.5 px-2 py-1.5 active:cursor-grabbing"
      >
        <span title="Arrastra para mover"><GripVertical className="h-4 w-4 shrink-0 text-slate-500" aria-hidden /></span>
        <span title="Indicadores"><Gauge className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden /></span>
        {!panel.colapsado && <span className="text-xs font-semibold text-slate-200">Indicadores</span>}
        <button
          type="button"
          onClick={panel.alternar}
          aria-expanded={!panel.colapsado}
          aria-label={panel.colapsado ? 'Mostrar indicadores' : 'Colapsar indicadores'}
          className="ml-auto rounded p-0.5 text-slate-400 hover:text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
        >
          {panel.colapsado ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>
      </div>

      {!panel.colapsado && (
        <div className="space-y-1.5 px-2.5 pb-2">
          <Fila icono={Truck} nombre="Ocupación de la flota" pct={flota.pct} hex={flota.hex} actual={flota.load} capacidad={flota.capacity}
            ayuda={`Ocupación de la flota: ${flota.label.toLowerCase()}\n${flota.load} de ${flota.capacity} paquetes\nVerde < ${u.flotaAlta}% · ámbar < ${u.flotaSaturada}% · rojo ≥ ${u.flotaSaturada}%`} />
          <Fila icono={WarehouseIcon} nombre="Llenado de los almacenes" pct={almacenes.pct} hex={almacenes.hex} actual={almacenes.stock} capacidad={almacenes.capacity}
            ayuda={[`Llenado de los almacenes: ${almacenes.label.toLowerCase()}`, ...porAlmacen, 'El central no cuenta: stock sin límite'].join('\n')} />
        </div>
      )}
    </section>
  );
};