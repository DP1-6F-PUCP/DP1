import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, LocateFixed, MapPin, PackageCheck, Search, X } from 'lucide-react';
import type { Order, OrderStatus, Vehicle } from '../types';
import { useMapStore } from '../store/mapStore';
import { ESTADO_FLOTA, estadoFlota, ORDEN_ESTADOS, type EstadoFlota } from '../features/flota/flotaUtils';
import { DistintivoAveria, ICONO_ESTADO, ICONO_TIPO, NOMBRE_TIPO, TIPOS_VEHICULO } from '../features/flota/components/piezas';
import { HEX_AVERIA_TIPO } from '../utils/vehicleBreakdown';
import { nivelCargaPct, SEMAFORO_CARGA } from '../utils/filtrosMapa';
import { PEDIDOS } from './map/LeyendaMapa';
import { Faltan } from './Faltan';

/*
 * Listas de acceso rápido del panel de detalle (Flota y Envíos): búsqueda, filtros por color e
 * ícono y la fila elegida desplegada con su ficha. Elegir una fila la resalta en el mapa sin mover
 * la vista; el botón de la mira la centra (como "Ver en el mapa" de Pedidos).
 */

/** Filas por página: lo que entra en el panel sin desplazar en una pantalla de 900 px. */
const FILAS_POR_PAGINA = 15;

/** Botón de la mira: centra el mapa en el punto sin cambiar la selección. */
export const BotonVer: React.FC<{ x: number; y: number; nombre: string }> = ({ x, y, nombre }) => {
  const centrarEn = useMapStore((s) => s.centrarEn);
  return (
    <button
      type="button"
      onClick={(event) => { event.stopPropagation(); centrarEn(x, y); }}
      title={`Ver ${nombre} en el mapa`}
      aria-label={`Ver ${nombre} en el mapa`}
      className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-cyan-500/15 hover:text-cyan-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
    >
      <LocateFixed className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
};

const Buscador: React.FC<{ valor: string; onCambio: (v: string) => void; onEnter: () => void; placeholder: string }> = (
  { valor, onCambio, onEnter, placeholder },
) => (
  <div className="relative">
    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" aria-hidden />
    <input
      type="search"
      value={valor}
      onChange={(e) => onCambio(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') onEnter(); }}
      placeholder={placeholder}
      aria-label={placeholder}
      title="Enter: elegir el primero"
      className="w-full rounded-lg border border-slate-700 bg-slate-950/60 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-cyan-500"
    />
    {valor && (
      <button type="button" onClick={() => onCambio('')} aria-label="Limpiar búsqueda"
        className="absolute right-2 top-1.5 rounded p-0.5 text-slate-400 hover:text-white">
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    )}
  </div>
);

/** Filtro de un toque: ícono o color, con su cantidad. Varios activos del mismo grupo se suman. */
const Filtro: React.FC<{ activo: boolean; onClick: () => void; title: string; cantidad: number; children: React.ReactNode }> = (
  { activo, onClick, title, cantidad, children },
) => (
  <button
    type="button"
    aria-pressed={activo}
    onClick={onClick}
    title={title}
    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400 ${
      activo ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-slate-500'
    } ${cantidad === 0 && !activo ? 'opacity-40' : ''}`}
  >
    {children}
    <span className="font-mono-code text-slate-400">{cantidad}</span>
  </button>
);

/** Búsqueda y filtros quedan fijos arriba mientras se recorre la lista (el panel es el que desplaza). */
const Cabecera: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="sticky -top-3 z-10 -mx-3 space-y-2 bg-[var(--color-sidebar-background)] px-3 pb-2 pt-3">{children}</div>
);

const alternar =<T,>(lista: T[], valor: T) => (lista.includes(valor) ? lista.filter((x) => x !== valor) : [...lista, valor]);

/**
 * Páginas de la lista. Vuelve a la primera cuando cambian la búsqueda o los filtros (`claveFiltros`)
 * y salta a la página de lo elegido cuando se elige en el mapa.
 */
function usePaginas<T>(items: T[], idDe: (x: T) => string, selectedId: string | null, claveFiltros: string) {
  const [pagina, setPagina] = useState(0);
  const paginas = Math.max(1, Math.ceil(items.length / FILAS_POR_PAGINA));
  useEffect(() => { setPagina(0); }, [claveFiltros]);
  useEffect(() => {
    if (!selectedId) return;
    const i = items.findIndex((x) => idDe(x) === selectedId);
    if (i >= 0) setPagina(Math.floor(i / FILAS_POR_PAGINA));
    // Solo al cambiar la selección: si la lista se reordena después, no se arrastra la página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);
  const actual = Math.min(pagina, paginas - 1);
  return {
    pagina: actual,
    paginas,
    setPagina,
    visibles: items.slice(actual * FILAS_POR_PAGINA, (actual + 1) * FILAS_POR_PAGINA),
  };
}

const BOTON_PAGINA = 'rounded p-0.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent';

const Pie: React.FC<{
  cantidad: number;
  total: number;
  pagina: number;
  paginas: number;
  onPagina: (p: number) => void;
  onLimpiar?: () => void;
}> = ({ cantidad, total, pagina, paginas, onPagina, onLimpiar }) => (
  <div className="flex items-center justify-between gap-2 px-0.5 text-[10px] text-slate-500">
    <span>
      {cantidad === 0 ? 'Sin resultados' : `${pagina * FILAS_POR_PAGINA + 1}–${Math.min(cantidad, (pagina + 1) * FILAS_POR_PAGINA)} de ${cantidad}`}
      {cantidad !== total && <span className="text-slate-600"> · {total} en total</span>}
    </span>
    <span className="flex items-center gap-2">
      {onLimpiar && <button type="button" onClick={onLimpiar} className="font-semibold text-cyan-400 hover:text-cyan-300">Limpiar</button>}
      {paginas > 1 && (
        <span className="flex items-center gap-0.5" role="group" aria-label="Páginas">
          <button type="button" onClick={() => onPagina(0)} disabled={pagina === 0} title="Primera" aria-label="Primera página" className={BOTON_PAGINA}>
            <ChevronsLeft className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button type="button" onClick={() => onPagina(pagina - 1)} disabled={pagina === 0} title="Anterior" aria-label="Página anterior" className={BOTON_PAGINA}>
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
          </button>
          <span className="min-w-[2.5rem] text-center font-mono-code text-slate-300">{pagina + 1}/{paginas}</span>
          <button type="button" onClick={() => onPagina(pagina + 1)} disabled={pagina >= paginas - 1} title="Siguiente" aria-label="Página siguiente" className={BOTON_PAGINA}>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button type="button" onClick={() => onPagina(paginas - 1)} disabled={pagina >= paginas - 1} title="Última" aria-label="Última página" className={BOTON_PAGINA}>
            <ChevronsRight className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      )}
    </span>
  </div>
);

/* ─────────────────────────────── Flota ─────────────────────────────── */

export const ListaFlota: React.FC<{
  vehicles: Vehicle[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Ficha completa de la fila elegida (se despliega en su lugar). */
  renderSeleccionado: (v: Vehicle) => React.ReactNode;
}> = ({ vehicles, selectedId, onSelect, renderSeleccionado }) => {
  const [texto, setTexto] = useState('');
  const [tipos, setTipos] = useState<Vehicle['type'][]>([]);
  const [estados, setEstados] = useState<EstadoFlota[]>([]);

  const q = texto.trim().toLowerCase();
  const porTexto = useMemo(
    () => (q ? vehicles.filter((v) => v.code.toLowerCase().includes(q) || v.id.toLowerCase().includes(q)) : vehicles),
    [vehicles, q],
  );
  const nTipo = useMemo(() => {
    const c: Record<string, number> = {};
    porTexto.filter((v) => estados.length === 0 || estados.includes(estadoFlota(v))).forEach((v) => { c[v.type] = (c[v.type] ?? 0) + 1; });
    return c;
  }, [porTexto, estados]);
  const nEstado = useMemo(() => {
    const c: Record<string, number> = {};
    porTexto.filter((v) => tipos.length === 0 || tipos.includes(v.type)).forEach((v) => { const e = estadoFlota(v); c[e] = (c[e] ?? 0) + 1; });
    return c;
  }, [porTexto, tipos]);
  const filtrados = useMemo(() => porTexto
    .filter((v) => (tipos.length === 0 || tipos.includes(v.type)) && (estados.length === 0 || estados.includes(estadoFlota(v))))
    .sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true })), [porTexto, tipos, estados]);
  const hayFiltros = Boolean(q || tipos.length || estados.length);
  const pag = usePaginas(filtrados, (v) => v.id, selectedId, `${q}|${tipos.join()}|${estados.join()}`);
  // Lo elegido en el mapa siempre aparece, aunque los filtros lo dejen fuera.
  const elegido = selectedId ? vehicles.find((v) => v.id === selectedId) : undefined;
  const lista = elegido && !pag.visibles.includes(elegido) ? [elegido, ...pag.visibles] : pag.visibles;

  return (
    <div className="space-y-2">
      <Cabecera>
      <Buscador valor={texto} onCambio={setTexto} placeholder="Buscar vehículo (TA05…)"
        onEnter={() => { if (filtrados[0]) onSelect(filtrados[0].id); }} />
      <div className="flex flex-wrap gap-1">
        {TIPOS_VEHICULO.map(({ tipo, label, Icono }) => (
          <Filtro key={tipo} activo={tipos.includes(tipo)} onClick={() => setTipos((l) => alternar(l, tipo))}
            title={label} cantidad={nTipo[tipo] ?? 0}>
            <Icono className="h-3 w-3" aria-hidden />
          </Filtro>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {ORDEN_ESTADOS.map((e) => {
          const Icono = ICONO_ESTADO[e];
          const hex = e === 'averiado' ? HEX_AVERIA_TIPO[2] : ESTADO_FLOTA[e].hex;
          return (
            <Filtro key={e} activo={estados.includes(e)} onClick={() => setEstados((l) => alternar(l, e))}
              title={ESTADO_FLOTA[e].label} cantidad={nEstado[e] ?? 0}>
              <Icono className="h-3 w-3" style={{ color: hex }} aria-hidden />
            </Filtro>
          );
        })}
      </div>
      <Pie cantidad={filtrados.length} total={vehicles.length} pagina={pag.pagina} paginas={pag.paginas} onPagina={pag.setPagina}
        onLimpiar={hayFiltros ? () => { setTexto(''); setTipos([]); setEstados([]); } : undefined} />
      </Cabecera>
      <ul className="space-y-1">
        {lista.map((v) => (v.id === selectedId
          ? <li key={v.id}>{renderSeleccionado(v)}</li>
          : <FilaVehiculo key={v.id} v={v} onSelect={() => onSelect(v.id)} />))}
      </ul>
    </div>
  );
};

const FilaVehiculo: React.FC<{ v: Vehicle; onSelect: () => void }> = ({ v, onSelect }) => {
  const e = estadoFlota(v);
  const Tipo = ICONO_TIPO[v.type];
  const IconoEstado = ICONO_ESTADO[e];
  const pct = v.capacity > 0 ? Math.min(100, Math.round((v.currentLoad / v.capacity) * 100)) : 0;
  const carga = SEMAFORO_CARGA[nivelCargaPct(pct)];
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(); } }}
        className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-2 py-1.5 transition hover:border-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
      >
        <Tipo className="h-3.5 w-3.5 shrink-0 text-slate-400" title={NOMBRE_TIPO[v.type]} aria-hidden />
        <span className="w-12 shrink-0 font-mono-code text-xs font-bold text-white">{v.code}</span>
        <span className="flex w-5 shrink-0 justify-center" title={e === 'averiado' ? `Avería tipo ${v.breakdownType ?? 1}` : ESTADO_FLOTA[e].label}>
          {e === 'averiado'
            ? <DistintivoAveria tipo={v.breakdownType ?? 1} size={14} />
            : <IconoEstado className="h-3.5 w-3.5" style={{ color: ESTADO_FLOTA[e].hex }} aria-hidden />}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5" title={`${v.currentLoad} de ${v.capacity} paquetes · ${carga.label}`}>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
            <span className="block h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: carga.hex }} />
          </span>
          <span className="shrink-0 font-mono-code text-[10px] text-slate-300">{v.currentLoad}/{v.capacity}</span>
        </span>
        <BotonVer x={v.position.x} y={v.position.y} nombre={v.code} />
      </div>
    </li>
  );
};

/* ─────────────────────────────── Envíos ─────────────────────────────── */

const ENTREGADO = { valor: 'delivered', hex: '#3B82F6', label: 'Entregado' };
const ESTADOS_PEDIDO = [...PEDIDOS, ENTREGADO];
const HEX_PEDIDO: Record<string, string> = Object.fromEntries(ESTADOS_PEDIDO.map((p) => [p.valor, p.hex]));
const ORDEN_ESTADO_PEDIDO: Record<string, number> = { collapsed: 0, delayed: 1, at_risk: 2, on_time: 3, delivered: 4 };

export const ListaPedidos: React.FC<{
  orders: Order[];
  /** Total de la ejecución (incluye los que ya no se cargan en el navegador). */
  total: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  marcaVisibleMs: number | null;
  enServicio: Set<string>;
  renderSeleccionado: (o: Order) => React.ReactNode;
}> = ({ orders, total, selectedId, onSelect, marcaVisibleMs, enServicio, renderSeleccionado }) => {
  const [texto, setTexto] = useState('');
  const [estados, setEstados] = useState<OrderStatus[]>([]);
  const q = texto.trim().toLowerCase();
  const porTexto = useMemo(
    () => (q ? orders.filter((o) => o.code.toLowerCase().includes(q) || o.id.toLowerCase().includes(q)
      || (o.clientId ?? '').toLowerCase().includes(q)) : orders),
    [orders, q],
  );
  const nEstado = useMemo(() => {
    const c: Record<string, number> = {};
    porTexto.forEach((o) => { c[o.status] = (c[o.status] ?? 0) + 1; });
    return c;
  }, [porTexto]);
  // Lo urgente primero (vencidos, en riesgo, a tiempo por límite) y los entregados al final.
  const filtrados = useMemo(() => porTexto
    .filter((o) => estados.length === 0 || estados.includes(o.status))
    .sort((a, b) => (ORDEN_ESTADO_PEDIDO[a.status] ?? 9) - (ORDEN_ESTADO_PEDIDO[b.status] ?? 9)
      || (a.status === 'delivered'
        ? (b.deliveredSimMs ?? 0) - (a.deliveredSimMs ?? 0)
        : (a.deadlineSimMs ?? 0) - (b.deadlineSimMs ?? 0))), [porTexto, estados]);
  const hayFiltros = Boolean(q || estados.length);
  const pag = usePaginas(filtrados, (o) => o.id, selectedId, `${q}|${estados.join()}`);
  const elegido = selectedId ? orders.find((o) => o.id === selectedId) : undefined;
  const lista = elegido && !pag.visibles.includes(elegido) ? [elegido, ...pag.visibles] : pag.visibles;

  return (
    <div className="space-y-2">
      <Cabecera>
      <Buscador valor={texto} onCambio={setTexto} placeholder="Buscar pedido o cliente"
        onEnter={() => { if (filtrados[0]) onSelect(filtrados[0].id); }} />
      <div className="flex flex-wrap gap-1">
        {ESTADOS_PEDIDO.map((p) => (
          <Filtro key={p.valor} activo={estados.includes(p.valor as OrderStatus)}
            onClick={() => setEstados((l) => alternar(l, p.valor as OrderStatus))}
            title={p.label} cantidad={nEstado[p.valor] ?? 0}>
            {p.valor === 'delivered'
              ? <PackageCheck className="h-3 w-3" style={{ color: p.hex }} aria-hidden />
              : <MapPin className="h-3 w-3" fill={p.hex} color="#ffffff" strokeWidth={1.8} aria-hidden />}
            {p.label}
          </Filtro>
        ))}
      </div>
      <Pie cantidad={filtrados.length} total={total} pagina={pag.pagina} paginas={pag.paginas} onPagina={pag.setPagina}
        onLimpiar={hayFiltros ? () => { setTexto(''); setEstados([]); } : undefined} />
      </Cabecera>
      <ul className="space-y-1">
        {lista.map((o) => (o.id === selectedId
          ? <li key={o.id}>{renderSeleccionado(o)}</li>
          : <FilaPedido key={o.id} o={o} onSelect={() => onSelect(o.id)} marcaVisibleMs={marcaVisibleMs}
            servicio={enServicio.has(o.id)} />))}
      </ul>
    </div>
  );
};

const FilaPedido: React.FC<{ o: Order; onSelect: () => void; marcaVisibleMs: number | null; servicio: boolean }> = (
  { o, onSelect, marcaVisibleMs, servicio },
) => {
  const hex = HEX_PEDIDO[o.status] ?? '#3B82F6';
  const ms = o.deadlineSimMs !== undefined && marcaVisibleMs != null ? o.deadlineSimMs - marcaVisibleMs : undefined;
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(); } }}
        className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-2 py-1.5 transition hover:border-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
      >
        {o.status === 'delivered'
          ? <PackageCheck className="h-3.5 w-3.5 shrink-0" style={{ color: hex }} aria-hidden />
          : <MapPin className="h-3.5 w-3.5 shrink-0" fill={hex} color="#ffffff" strokeWidth={1.8} aria-hidden />}
        <span className="min-w-0 flex-1 truncate font-mono-code text-xs font-semibold text-white" title={o.code}>{o.code}</span>
        <span className="shrink-0 font-mono-code text-[10px] text-slate-400" title="Paquetes">{o.quantity ?? 0} paq.</span>
        <span className="w-20 shrink-0 text-right font-mono-code text-[10px]">
          {servicio && o.status !== 'delivered'
            ? <span className="text-emerald-300" title="Su vehículo ya llegó">En servicio</span>
            : <Faltan variante="panel" status={o.status} ms={ms} />}
        </span>
        <BotonVer x={o.destination.x} y={o.destination.y} nombre={o.code} />
      </div>
    </li>
  );
};
