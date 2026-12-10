import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow, ArrowRight, ArrowUpDown, ArrowUpNarrowWide, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft,
  ChevronsRight, Clock, Flag, Hash, LocateFixed, LogIn, LogOut, MapPin, PackageCheck, Route, Search, Table2, Undo2, Warehouse, X,
} from 'lucide-react';
import type { Order, OrderStatus, Vehicle } from '../types';
import { useMapStore } from '../store/mapStore';
import {
  ESTADO_FLOTA, estadoFlota, ORDEN_ESTADOS, RANGOS_MINUTOS, rangoMinutosDe,
  type EstadoFlota, type RangoMinutos, type SentidoViaje, type TiemposVehiculo,
} from '../features/flota/flotaUtils';
import { formatBackendSimulatedTime24, formatFechaHoraCorta, parseBackendSimulatedTime } from '../utils/backendTime';
import type { EstadoRuta } from '../types/backend';
import type { RutaVista } from '../utils/rutasVistas';
import { DistintivoAveria, ICONO_ESTADO, ICONO_TIPO, NOMBRE_TIPO, TIPOS_VEHICULO } from '../features/flota/components/piezas';
import { HEX_AVERIA_TIPO } from '../utils/vehicleBreakdown';
import { nivelCargaPct, SEMAFORO_CARGA } from '../utils/filtrosMapa';
import { NivelCarga, PEDIDOS } from './map/LeyendaMapa';
import { Faltan } from './Faltan';

/*
 * Listas de acceso rápido del panel de detalle (Flota y Rutas): búsqueda, filtros por color e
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
  <div className="relative min-w-0 flex-1">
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

/** Abre la página con la tabla completa; va junto a la búsqueda (la pestaña ya dice qué lista es). */
const BotonTabla: React.FC<{ onClick: () => void; nombre: string }> = ({ onClick, nombre }) => (
  <button type="button" onClick={onClick} title={nombre} aria-label={nombre}
    className="flex w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/50 text-cyan-300 transition hover:bg-cyan-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">
    <Table2 className="h-4 w-4" aria-hidden />
  </button>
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

/** Chip de elección (sin cantidad), mismo aspecto que Filtro: referencia de minutos y criterio de orden. */
const Opcion: React.FC<{ activo: boolean; onClick: () => void; title: string; children: React.ReactNode }> = (
  { activo, onClick, title, children },
) => (
  <button
    type="button"
    aria-pressed={activo}
    onClick={onClick}
    title={title}
    aria-label={title}
    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400 ${
      activo ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-slate-500'
    }`}
  >
    {children}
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

/** Barras de capacidad, las mismas del filtro de Flota del mapa (el medidor es el ícono de Indicadores). */
const IconoCapacidad = () => <NivelCarga barras={3} hex="currentColor" />;

type OrdenFlota = 'codigo' | 'ocupacion' | 'salida' | 'llegada';
const ORDENES_FLOTA: Array<{ clave: OrdenFlota; label: string; corto: string; Icono: React.ElementType }> = [
  { clave: 'codigo', label: 'Código', corto: 'Código', Icono: Hash },
  { clave: 'ocupacion', label: 'Ocupación', corto: 'Ocupación', Icono: IconoCapacidad },
  { clave: 'salida', label: 'Hora de salida', corto: 'Salida', Icono: LogOut },
  { clave: 'llegada', label: 'Hora de llegada', corto: 'Llegada', Icono: LogIn },
];
const ocupacion = (v: Vehicle) => (v.capacity > 0 ? v.currentLoad / v.capacity : 0);
const horaCorta = (ms: number) => formatBackendSimulatedTime24(ms, false);

/** Separador vertical entre grupos de chips de una misma fila. */
const Separador = () => <span className="mx-0.5 h-4 w-px self-center bg-slate-700" aria-hidden />;

export const ListaFlota: React.FC<{
  vehicles: Vehicle[];
  /** Sentido, minutos a destino/origen y horas de salida/llegada (ver tiemposFlota). */
  tiempos: Map<string, TiemposVehiculo>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Ficha completa de la fila elegida (se despliega en su lugar). */
  renderSeleccionado: (v: Vehicle) => React.ReactNode;
  onAbrirTabla: () => void;
}> = ({ vehicles, tiempos, selectedId, onSelect, renderSeleccionado, onAbrirTabla }) => {
  const [texto, setTexto] = useState('');
  const [tipos, setTipos] = useState<Vehicle['type'][]>([]);
  const [estados, setEstados] = useState<EstadoFlota[]>([]);
  // Minutos medidos al destino inmediato o al almacén de origen (rúbrica E06/E07). Null: ninguno
  // (sin filtro por minutos; los rangos se ocultan). Pulsar el chip activo lo deselecciona.
  const [referencia, setReferencia] = useState<'destino' | 'origen' | null>(null);
  const elegirReferencia = (r: 'destino' | 'origen') => {
    if (referencia === r) { setReferencia(null); setRangos([]); } else setReferencia(r);
  };
  const [sentidos, setSentidos] = useState<SentidoViaje[]>([]);
  const [rangos, setRangos] = useState<RangoMinutos[]>([]);
  // Orden (rúbrica E13-E15), en una sección plegable.
  const [orden, setOrden] = useState<OrdenFlota>('codigo');
  const [desc, setDesc] = useState(false);
  const [ordenAbierto, setOrdenAbierto] = useState(false);

  const q = texto.trim().toLowerCase();
  const t = (v: Vehicle) => tiempos.get(v.id);
  const minutos = (v: Vehicle) => (referencia === 'destino' ? t(v)?.minDestino : referencia === 'origen' ? t(v)?.minOrigen : undefined);

  // Cada grupo se cuenta con los DEMÁS filtros aplicados: la cifra de un chip es lo que deja ver al pulsarlo.
  type Grupo = 'tipo' | 'estado' | 'sentido' | 'rango';
  const pasa = (v: Vehicle, salvo?: Grupo) => {
    if (q && !v.code.toLowerCase().includes(q) && !v.id.toLowerCase().includes(q)) return false;
    if (salvo !== 'tipo' && tipos.length && !tipos.includes(v.type)) return false;
    if (salvo !== 'estado' && estados.length && !estados.includes(estadoFlota(v))) return false;
    if (salvo !== 'sentido' && sentidos.length && !sentidos.includes(t(v)?.sentido as SentidoViaje)) return false;
    if (salvo !== 'rango' && referencia && rangos.length && !rangos.includes(rangoMinutosDe(minutos(v)) as RangoMinutos)) return false;
    return true;
  };
  const contar = (salvo: Grupo, clave: (v: Vehicle) => string | null | undefined) => {
    const c: Record<string, number> = {};
    for (const v of vehicles) {
      if (!pasa(v, salvo)) continue;
      const k = clave(v);
      if (k) c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  };
  const nTipo = contar('tipo', (v) => v.type);
  const nEstado = contar('estado', (v) => estadoFlota(v));
  const nSentido = contar('sentido', (v) => t(v)?.sentido);
  const nRango = contar('rango', (v) => rangoMinutosDe(minutos(v)));

  const valor = (v: Vehicle): number | undefined => {
    switch (orden) {
      case 'ocupacion': return ocupacion(v);
      case 'salida': return t(v)?.salidaMs;
      case 'llegada': return t(v)?.llegadaMs;
      default: return undefined;
    }
  };
  const ordenados = vehicles.filter((v) => pasa(v)).sort((a, b) => {
    if (orden === 'codigo') {
      const d = a.code.localeCompare(b.code, 'es', { numeric: true });
      return desc ? -d : d;
    }
    const va = valor(a);
    const vb = valor(b);
    // Sin dato siempre al final; empate: por código.
    if ((va === undefined) !== (vb === undefined)) return va === undefined ? 1 : -1;
    const d = (va ?? 0) - (vb ?? 0);
    return (desc ? -d : d) || a.code.localeCompare(b.code, 'es', { numeric: true });
  });

  // Orden congelado con el puntero sobre la lista: la carga y los tiempos cambian en cada cuadro y
  // las filas se moverían bajo el puntero. Al cambiar criterio o filtros se reordena.
  const [punteroEnLista, setPunteroEnLista] = useState(false);
  const previo = useRef<{ clave: string; ids: string[] }>({ clave: '', ids: [] });
  const claveFiltros = `${q}|${tipos.join()}|${estados.join()}|${referencia}|${sentidos.join()}|${rangos.join()}`;
  const claveOrden = `${orden}:${desc}:${claveFiltros}`;
  if (punteroEnLista && orden !== 'codigo' && previo.current.clave === claveOrden) {
    const pos = new Map(previo.current.ids.map((id, i) => [id, i] as const));
    const fin = previo.current.ids.length;
    ordenados.sort((a, b) => (pos.get(a.id) ?? fin) - (pos.get(b.id) ?? fin));
  }
  previo.current = { clave: claveOrden, ids: ordenados.map((v) => v.id) };

  const hayFiltros = Boolean(q || tipos.length || estados.length || referencia || sentidos.length || rangos.length);
  const pag = usePaginas(ordenados, (v) => v.id, selectedId, `${claveFiltros}|${orden}|${desc}`);
  // Lo elegido en el mapa siempre aparece, aunque los filtros lo dejen fuera.
  const elegido = selectedId ? vehicles.find((v) => v.id === selectedId) : undefined;
  const lista = elegido && !pag.visibles.includes(elegido) ? [elegido, ...pag.visibles] : pag.visibles;

  // Dato de la fila según el orden o el filtro de minutos activo.
  const dato = (v: Vehicle): { texto: string; title: string } | undefined => {
    const x = t(v);
    if (orden === 'salida' && x?.salidaMs !== undefined) return { texto: `sale ${horaCorta(x.salidaMs)}`, title: 'Salida del almacén' };
    if (orden === 'llegada' && x?.llegadaMs !== undefined) {
      return estadoFlota(v) === 'entregando'
        ? { texto: `llegó ${horaCorta(x.llegadaMs)}`, title: 'Llegada a su destino' }
        : { texto: `llega ${horaCorta(x.llegadaMs)}`, title: 'Llegada prevista a su destino' };
    }
    const m = minutos(v);
    if (referencia && m !== undefined) {
      return { texto: `${m} min`, title: `Minutos al ${referencia === 'destino' ? 'destino inmediato' : 'almacén de origen'}` };
    }
    return undefined;
  };
  const OrdenActual = ORDENES_FLOTA.find((o) => o.clave === orden)!;

  return (
    <div className="space-y-2">
      <Cabecera>
      <div className="flex gap-1.5">
        <Buscador valor={texto} onCambio={setTexto} placeholder="Buscar vehículo (TA05…)"
          onEnter={() => { if (ordenados[0]) onSelect(ordenados[0].id); }} />
        <BotonTabla onClick={onAbrirTabla} nombre="Abrir la tabla completa de la flota" />
      </div>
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
      {/* Minutos al destino/origen y sentido del viaje (rúbrica E06/E07). */}
      <div className="flex flex-wrap gap-1">
        <Opcion activo={referencia === 'destino'} onClick={() => elegirReferencia('destino')}
          title={referencia === 'destino' ? 'Minutos al destino inmediato (pulsar para quitar)' : 'Minutos al destino inmediato'}>
          <Flag className="h-3 w-3" aria-hidden />
        </Opcion>
        <Opcion activo={referencia === 'origen'} onClick={() => elegirReferencia('origen')}
          title={referencia === 'origen' ? 'Minutos al almacén de origen (pulsar para quitar)' : 'Minutos al almacén de origen'}>
          <Warehouse className="h-3 w-3" aria-hidden />
        </Opcion>
        <Separador />
        <Filtro activo={sentidos.includes('ida')} onClick={() => setSentidos((l) => alternar(l, 'ida'))}
          title="Ida: va al cliente (salió del almacén)" cantidad={nSentido.ida ?? 0}>
          <ArrowRight className="h-3 w-3" aria-hidden />
        </Filtro>
        <Filtro activo={sentidos.includes('vuelta')} onClick={() => setSentidos((l) => alternar(l, 'vuelta'))}
          title="Vuelta: regresa al almacén (llegada)" cantidad={nSentido.vuelta ?? 0}>
          <Undo2 className="h-3 w-3" aria-hidden />
        </Filtro>
      </div>
      {referencia && <div className="flex flex-wrap gap-1">
        {RANGOS_MINUTOS.map((r) => (
          <Filtro key={r.clave} activo={rangos.includes(r.clave)} onClick={() => setRangos((l) => alternar(l, r.clave))}
            title={`${r.label.replace('′', '')} min al ${referencia === 'destino' ? 'destino' : 'almacén de origen'}`}
            cantidad={nRango[r.clave] ?? 0}>
            <Clock className="h-3 w-3" aria-hidden />{r.label}
          </Filtro>
        ))}
      </div>}
      {/* Orden (rúbrica E13-E15): plegable, con el criterio activo a la vista. */}
      <div>
        <button type="button" onClick={() => setOrdenAbierto((a) => !a)} aria-expanded={ordenAbierto}
          className="flex w-full items-center gap-1.5 px-2 py-1 text-[11px] text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">
          {ordenAbierto ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}
          <ArrowUpDown className="h-3 w-3" aria-hidden />
          <span className="font-semibold">Ordenar</span>
          <span className="ml-auto text-[10px] text-slate-400">{OrdenActual.corto} {desc ? '↓' : '↑'}</span>
        </button>
        {ordenAbierto && (
          <div className="flex flex-wrap gap-1 px-2 pb-1.5">
            {ORDENES_FLOTA.map(({ clave, label, Icono }) => (
              <Opcion key={clave} activo={orden === clave} onClick={() => setOrden(clave)} title={`Ordenar por ${label.toLowerCase()}`}>
                <Icono className="h-3 w-3" aria-hidden />
              </Opcion>
            ))}
            <Separador />
            <Opcion activo={false} onClick={() => setDesc((d) => !d)} title={desc ? 'Descendente (cambiar a ascendente)' : 'Ascendente (cambiar a descendente)'}>
              {desc ? <ArrowDownWideNarrow className="h-3 w-3" aria-hidden /> : <ArrowUpNarrowWide className="h-3 w-3" aria-hidden />}
            </Opcion>
          </div>
        )}
      </div>
      <Pie cantidad={ordenados.length} total={vehicles.length} pagina={pag.pagina} paginas={pag.paginas} onPagina={pag.setPagina}
        onLimpiar={hayFiltros ? () => { setTexto(''); setTipos([]); setEstados([]); setReferencia(null); setSentidos([]); setRangos([]); } : undefined} />
      </Cabecera>
      <ul className="space-y-1" onMouseEnter={() => setPunteroEnLista(true)} onMouseLeave={() => setPunteroEnLista(false)}>
        {lista.map((v) => (v.id === selectedId
          ? <li key={v.id}>{renderSeleccionado(v)}</li>
          : <FilaVehiculo key={v.id} v={v} dato={dato(v)} onSelect={() => onSelect(v.id)} />))}
      </ul>
    </div>
  );
};

const FilaVehiculo: React.FC<{ v: Vehicle; dato?: { texto: string; title: string }; onSelect: () => void }> = ({ v, dato, onSelect }) => {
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
        <span className="flex w-5 shrink-0 justify-center" title={e === 'averiado'
          ? `Avería tipo ${v.breakdownType ?? 1}${v.breakdownStartMs !== undefined ? ` · ${formatFechaHoraCorta(v.breakdownStartMs)} → ${formatFechaHoraCorta(v.breakdownEndMs)}` : ''}`
          : ESTADO_FLOTA[e].label}>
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
        {dato && <span className="shrink-0 font-mono-code text-[10px] text-cyan-300" title={dato.title}>{dato.texto}</span>}
        <BotonVer x={v.position.x} y={v.position.y} nombre={v.code} />
      </div>
    </li>
  );
};

/* ─────────────────────────────── Rutas ─────────────────────────────── */

const ENTREGADO = { valor: 'delivered', hex: '#3B82F6', label: 'Entregado' };
const HEX_PEDIDO: Record<string, string> = Object.fromEntries([...PEDIDOS, ENTREGADO].map((p) => [p.valor, p.hex]));

const ESTADOS_RUTA: Array<{ valor: EstadoRuta; label: string; clase: string; punto: string }> = [
  { valor: 'EN_EJECUCION', label: 'En curso', clase: 'border-sky-500/50 bg-sky-950/60 text-sky-300', punto: 'bg-sky-400' },
  { valor: 'PLANIFICADA', label: 'Planificada', clase: 'border-slate-600 bg-slate-800 text-slate-300', punto: 'bg-slate-400' },
  { valor: 'FINALIZADA', label: 'Finalizada', clase: 'border-emerald-500/50 bg-emerald-950/60 text-emerald-300', punto: 'bg-emerald-400' },
  { valor: 'REEMPLAZADA', label: 'Reemplazada', clase: 'border-amber-500/50 bg-amber-950/60 text-amber-300', punto: 'bg-amber-400' },
];
const META_RUTA = Object.fromEntries(ESTADOS_RUTA.map((e) => [e.valor, e])) as Record<EstadoRuta, (typeof ESTADOS_RUTA)[number]>;
const ORDEN_RUTA: Record<EstadoRuta, number> = { EN_EJECUCION: 0, PLANIFICADA: 1, FINALIZADA: 2, REEMPLAZADA: 3 };

const salidaRutaMs = (r: RutaVista) => (r.horaSalida ? parseBackendSimulatedTime(r.horaSalida) : undefined);
const idCorto = (id: string) => (id.length > 8 ? `#${id.slice(-6)}` : `#${id}`);

/**
 * Rutas para seguir sus pedidos: una tarjeta por ruta (vehículo, estado, salida y avance) que se
 * despliega con sus pedidos en orden de entrega. Las rutas finalizadas salen de la memoria del
 * navegador (ver useRutasVistas). Elegir un pedido (aquí o en el mapa) abre su ruta y su ficha.
 */
export const ListaRutas: React.FC<{
  rutas: RutaVista[];
  orders: Order[];
  vehicles: Vehicle[];
  selectedOrderId: string | null;
  onSelectOrder: (id: string | null) => void;
  marcaVisibleMs: number | null;
  enServicio: Set<string>;
  /** Ficha completa del pedido elegido (se despliega en su lugar). */
  renderPedidoSeleccionado: (o: Order) => React.ReactNode;
  /** Abre la tabla completa de pedidos (para los que aún no tienen ruta). */
  onAbrirTabla: () => void;
  /** Ruta elegida (aquí o con un clic en su línea del mapa): se resalta en ambos lados. */
  selectedRouteId: string | null;
  onSelectRoute: (ruta: RutaVista | null) => void;
}> = ({ rutas, orders, vehicles, selectedOrderId, onSelectOrder, marcaVisibleMs, enServicio, renderPedidoSeleccionado, onAbrirTabla, selectedRouteId, onSelectRoute }) => {
  const [texto, setTexto] = useState('');
  const [estados, setEstados] = useState<EstadoRuta[]>([]);
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());

  const pedidoPorId = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);
  const vehiculoDe = useCallback(
    (id: string) => vehicles.find((v) => v.id === id || v.code === id),
    [vehicles],
  );

  // Sin pedidos no hay nada que seguir (el backend manda rutas vacías de vehículos sin carga).
  // Estado al instante del mapa: el backend marca la ruta FINALIZADA al empezar su última entrega
  // (y la memoria, al dejar de recibirla), por delante de lo que se ve; mientras le quede un pedido
  // sin entregar al instante visible sigue "En curso". Un pedido no cargado cuenta como entregado.
  // Un pedido asignado a (o entregado por) OTRO vehículo pasó a otra ruta (reemplazo por avería o
  // replanificación que el backend no siempre envía como REEMPLAZADA): ya no es de esta.
  const reasignado = useCallback((o: Order, r: RutaVista) => {
    const otro = o.status === 'delivered' ? o.deliveredByVehicleId : o.assignedVehicleId;
    if (!otro) return false;
    const v = vehiculoDe(r.vehiculoId);
    return ![r.vehiculoId, v?.id, v?.code].includes(otro);
  }, [vehiculoDe]);

  const ordenadas = useMemo(() => rutas.filter((r) => r.secuenciaEntrega.length > 0).map((r): RutaVista => {
    if (r.estado === 'REEMPLAZADA' || r.estado === 'PLANIFICADA') return r;
    const pendiente = r.secuenciaEntrega.some((id) => {
      const o = pedidoPorId.get(id);
      return o !== undefined && o.status !== 'delivered' && !reasignado(o, r);
    });
    return { ...r, estado: pendiente ? 'EN_EJECUCION' : 'FINALIZADA' };
  }).sort((a, b) => {
    const d = ORDEN_RUTA[a.estado] - ORDEN_RUTA[b.estado];
    if (d) return d;
    const sa = salidaRutaMs(a) ?? 0;
    const sb = salidaRutaMs(b) ?? 0;
    // En curso y planificadas: la que sale antes primero; terminadas: la más reciente primero.
    return a.estado === 'EN_EJECUCION' || a.estado === 'PLANIFICADA' ? sa - sb : sb - sa;
  }), [rutas, pedidoPorId, reasignado]);

  // Ruta del pedido elegido: la que de verdad lo lleva (no una de la que fue reasignado).
  const rutaDelElegido = useMemo(() => {
    if (!selectedOrderId) return undefined;
    const con = ordenadas.filter((r) => r.secuenciaEntrega.includes(selectedOrderId));
    const o = pedidoPorId.get(selectedOrderId);
    return con.find((r) => r.estado !== 'REEMPLAZADA' && !(o && reasignado(o, r))) ?? con[0];
  }, [ordenadas, selectedOrderId, pedidoPorId, reasignado]);
  useEffect(() => {
    if (rutaDelElegido) setAbiertas((s) => (s.has(rutaDelElegido.idRuta) ? s : new Set(s).add(rutaDelElegido.idRuta)));
    // Solo al elegir otro pedido: cerrar su ruta a mano no debe reabrirla en cada lote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrderId, rutaDelElegido?.idRuta]);

  // Ruta elegida: se abre (también si se eligió en el mapa).
  const rutaElegida = useMemo(
    () => (selectedRouteId ? ordenadas.find((r) => r.idRuta === selectedRouteId) : undefined),
    [ordenadas, selectedRouteId],
  );
  useEffect(() => {
    if (selectedRouteId) setAbiertas((s) => (s.has(selectedRouteId) ? s : new Set(s).add(selectedRouteId)));
  }, [selectedRouteId]);
  const enFoco = rutaElegida ?? rutaDelElegido;

  const q = texto.trim().toLowerCase();
  const porTexto = useMemo(() => (q ? ordenadas.filter((r) => {
    const v = vehiculoDe(r.vehiculoId);
    if (r.idRuta.toLowerCase().includes(q) || r.vehiculoId.toLowerCase().includes(q) || v?.code.toLowerCase().includes(q)) return true;
    return r.secuenciaEntrega.some((id) => {
      const o = pedidoPorId.get(id);
      return id.toLowerCase().includes(q) || o?.code.toLowerCase().includes(q) || (o?.clientId ?? '').toLowerCase().includes(q);
    });
  }) : ordenadas), [ordenadas, q, vehiculoDe, pedidoPorId]);
  const nEstado = useMemo(() => {
    const c: Record<string, number> = {};
    porTexto.forEach((r) => { c[r.estado] = (c[r.estado] ?? 0) + 1; });
    return c;
  }, [porTexto]);
  const filtradas = useMemo(
    () => porTexto.filter((r) => estados.length === 0 || estados.includes(r.estado)),
    [porTexto, estados],
  );
  const hayFiltros = Boolean(q || estados.length);
  const pag = usePaginas(filtradas, (r) => r.idRuta, enFoco?.idRuta ?? null, `${q}|${estados.join()}`);
  // Lo elegido (ruta o la ruta del pedido) siempre aparece, aunque los filtros lo dejen fuera.
  const lista = enFoco && !pag.visibles.some((r) => r.idRuta === enFoco.idRuta) ? [enFoco, ...pag.visibles] : pag.visibles;

  // Pendientes que ninguna ruta vigente lleva todavía.
  const sinRuta = useMemo(() => {
    const enRuta = new Set<string>();
    rutas.forEach((r) => { if (r.estado !== 'REEMPLAZADA') r.secuenciaEntrega.forEach((id) => enRuta.add(id)); });
    return orders.filter((o) => o.status !== 'delivered' && !enRuta.has(o.id));
  }, [rutas, orders]);
  const elegidoSinRuta = selectedOrderId && !rutaDelElegido ? pedidoPorId.get(selectedOrderId) : undefined;

  // Clic en la tarjeta: la abre y la elige (se resalta en el mapa); sobre la elegida, la cierra
  // y quita la selección.
  const alternarRuta = (r: RutaVista) => {
    const cerrar = abiertas.has(r.idRuta) && (selectedRouteId === r.idRuta || selectedRouteId === null);
    setAbiertas((s) => {
      const n = new Set(s);
      if (cerrar) n.delete(r.idRuta); else n.add(r.idRuta);
      return n;
    });
    onSelectRoute(cerrar ? null : r);
  };

  return (
    <div className="space-y-2">
      <Cabecera>
        <div className="flex gap-1.5">
          <Buscador valor={texto} onCambio={setTexto} placeholder="Buscar ruta, vehículo o pedido"
            onEnter={() => { if (filtradas[0]) alternarRuta(filtradas[0]); }} />
          <BotonTabla onClick={onAbrirTabla} nombre="Abrir la tabla completa de pedidos" />
        </div>
        <div className="flex flex-wrap gap-1">
          {ESTADOS_RUTA.map((e) => (
            <Filtro key={e.valor} activo={estados.includes(e.valor)} onClick={() => setEstados((l) => alternar(l, e.valor))}
              title={e.label} cantidad={nEstado[e.valor] ?? 0}>
              <span className={`h-1.5 w-1.5 rounded-full ${e.punto}`} aria-hidden />
              {e.label}
            </Filtro>
          ))}
        </div>
        <Pie cantidad={filtradas.length} total={ordenadas.length}pagina={pag.pagina} paginas={pag.paginas} onPagina={pag.setPagina}
          onLimpiar={hayFiltros ? () => { setTexto(''); setEstados([]); } : undefined} />
      </Cabecera>

      {elegidoSinRuta && renderPedidoSeleccionado(elegidoSinRuta)}

      {ordenadas.length === 0 && (
        <p className="px-1 text-[11px] italic text-slate-500">Aún no hay rutas en esta ejecución.</p>
      )}

      <ul className="space-y-1.5">
        {lista.map((r) => (
          <TarjetaRuta key={r.idRuta} ruta={r} vehiculo={vehiculoDe(r.vehiculoId)} pedidoPorId={pedidoPorId}
            abierta={abiertas.has(r.idRuta)} onAlternar={() => alternarRuta(r)} seleccionada={r.idRuta === selectedRouteId}
            selectedOrderId={selectedOrderId} onSelectOrder={onSelectOrder} marcaVisibleMs={marcaVisibleMs}
            enServicio={enServicio} renderPedidoSeleccionado={renderPedidoSeleccionado}
            esReasignado={(o) => reasignado(o, r)} muestraFicha={r.idRuta === rutaDelElegido?.idRuta} />
        ))}
      </ul>

      {sinRuta.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-slate-700 px-2.5 py-2 text-[11px] text-slate-400">
          <span><strong className="font-mono-code text-slate-200">{sinRuta.length}</strong> pedido{sinRuta.length === 1 ? '' : 's'} pendiente{sinRuta.length === 1 ? '' : 's'} sin ruta aún</span>
          <button type="button" onClick={onAbrirTabla} className="inline-flex items-center gap-1 font-semibold text-cyan-400 hover:text-cyan-300">
            Ver en tabla <ArrowRight className="h-3 w-3" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
};

const TarjetaRuta: React.FC<{
  ruta: RutaVista;
  vehiculo: Vehicle | undefined;
  pedidoPorId: Map<string, Order>;
  abierta: boolean;
  onAlternar: () => void;
  selectedOrderId: string | null;
  onSelectOrder: (id: string | null) => void;
  marcaVisibleMs: number | null;
  enServicio: Set<string>;
  renderPedidoSeleccionado: (o: Order) => React.ReactNode;
  /** El pedido pasó a la ruta de otro vehículo. */
  esReasignado: (o: Order) => boolean;
  /** Esta es la ruta que lleva al pedido elegido: su ficha se despliega aquí (y solo aquí). */
  muestraFicha: boolean;
  /** Ruta elegida: resaltada aquí y en el mapa. */
  seleccionada: boolean;
}> = ({ ruta, vehiculo, pedidoPorId, abierta, onAlternar, selectedOrderId, onSelectOrder, marcaVisibleMs, enServicio, renderPedidoSeleccionado, esReasignado, muestraFicha, seleccionada }) => {
  // Elegida desde el mapa: se trae a la vista.
  const tarjetaRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (seleccionada) tarjetaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [seleccionada]);
  const meta = META_RUTA[ruta.estado];
  const total = ruta.secuenciaEntrega.length;
  const entregados = ruta.secuenciaEntrega.filter((id) => {
    const o = pedidoPorId.get(id);
    return o?.status === 'delivered' && !esReasignado(o);
  }).length;
  const pct = total > 0 ? Math.round((entregados / total) * 100) : 0;
  const salida = salidaRutaMs(ruta);
  const reemplazada = ruta.estado === 'REEMPLAZADA';
  // Próxima parada: el primer pedido sin entregar (y aún suyo) de una ruta en curso.
  const proximoId = ruta.estado === 'EN_EJECUCION'
    ? ruta.secuenciaEntrega.find((id) => {
      const o = pedidoPorId.get(id);
      return o !== undefined && o.status !== 'delivered' && !esReasignado(o);
    })
    : undefined;
  const Tipo = vehiculo ? ICONO_TIPO[vehiculo.type] : Route;
  const contieneElegido = muestraFicha;

  return (
    <li ref={tarjetaRef} className={`overflow-hidden rounded-xl border ${
      seleccionada ? 'border-cyan-400 ring-2 ring-cyan-400/50' : contieneElegido ? 'border-blue-500/70' : 'border-slate-800'
    } bg-slate-900/60`}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={abierta}
        onClick={onAlternar}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onAlternar(); } }}
        className="cursor-pointer px-2.5 py-2 transition hover:bg-slate-800/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
      >
        <div className="flex items-center gap-2">
          <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform ${abierta ? '' : '-rotate-90'}`} aria-hidden />
          <Tipo className="h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden />
          <span className="font-mono-code text-xs font-bold text-white">{vehiculo?.code ?? ruta.vehiculoId}</span>
          <span className="truncate font-mono-code text-[10px] text-slate-500" title={`Ruta ${ruta.idRuta}`}>{idCorto(ruta.idRuta)}</span>
          <span className={`ml-auto shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${meta.clase}`}>{meta.label}</span>
          {vehiculo && <BotonVer x={vehiculo.position.x} y={vehiculo.position.y} nombre={vehiculo.code} />}
        </div>
        <div className="mt-1.5 flex items-center gap-2 pl-5 text-[10px] text-slate-400">
          <span className="shrink-0" title={salida === undefined ? 'Sin hora de salida' : 'Salida del almacén'}>
            <Clock className="mr-0.5 inline h-3 w-3 align-[-2px]" aria-hidden />
            {salida === undefined ? '--:--' : horaCorta(salida)}
          </span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800" aria-hidden>
            <div className={`h-full rounded-full ${reemplazada ? 'bg-amber-500/70' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
          </div>
          <span className="shrink-0 font-mono-code text-slate-300" title="Pedidos entregados / pedidos de la ruta">{entregados}/{total}</span>
        </div>
      </div>

      {abierta && (
        <ol className="space-y-1 border-t border-slate-800 px-2 py-2">
          {ruta.secuenciaEntrega.map((id, i) => {
            const o = pedidoPorId.get(id);
            if (o && o.id === selectedOrderId && muestraFicha) return <li key={id}>{renderPedidoSeleccionado(o)}</li>;
            return (
              <ParadaRuta key={id} n={i + 1} id={id} o={o} proximo={id === proximoId} reasignado={o !== undefined && (reemplazada || esReasignado(o))}
                servicio={enServicio.has(id)} marcaVisibleMs={marcaVisibleMs} onSelect={() => onSelectOrder(id)} />
            );
          })}
        </ol>
      )}
    </li>
  );
};

const ParadaRuta: React.FC<{
  n: number;
  id: string;
  o: Order | undefined;
  proximo: boolean;
  reasignado: boolean;
  servicio: boolean;
  marcaVisibleMs: number | null;
  onSelect: () => void;
}> = ({ n, id, o, proximo, reasignado, servicio, marcaVisibleMs, onSelect }) => {
  if (!o) {
    return (
      <li className="flex items-center gap-2 rounded-lg px-2 py-1 text-[10px] text-slate-500" title="El pedido ya no está cargado en el navegador">
        <span className="w-4 shrink-0 text-right font-mono-code">{n}</span>
        <span className="min-w-0 flex-1 truncate font-mono-code">{id}</span>
        <span className="italic">no cargado</span>
      </li>
    );
  }
  const entregado = o.status === 'delivered';
  const hex = HEX_PEDIDO[o.status] ?? '#3B82F6';
  const ms = o.deadlineSimMs !== undefined && marcaVisibleMs != null ? o.deadlineSimMs - marcaVisibleMs : undefined;
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(); } }}
        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1 transition hover:border-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400 ${
          proximo ? 'border-sky-500/60 bg-sky-950/40' : 'border-transparent'
        } ${entregado ? 'opacity-70' : ''}`}
      >
        <span className="w-4 shrink-0 text-right font-mono-code text-[10px] text-slate-500">{n}</span>
        {entregado
          ? <PackageCheck className="h-3.5 w-3.5 shrink-0" style={{ color: hex }} aria-hidden />
          : <MapPin className="h-3.5 w-3.5 shrink-0" fill={hex} color="#ffffff" strokeWidth={1.8} aria-hidden />}
        <span className="min-w-0 flex-1 truncate font-mono-code text-xs font-semibold text-white" title={o.code}>{o.code}</span>
        {proximo && <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-sky-300">Próximo</span>}
        <span className="w-20 shrink-0 text-right font-mono-code text-[10px]">
          {entregado && !reasignado ? (
            <span className="text-blue-300" title="Hora de entrega">
              {o.deliveredSimMs !== undefined ? `✓ ${horaCorta(o.deliveredSimMs)}` : '✓'}
            </span>
          ) : reasignado ? (
            <span className="text-amber-300" title={o.assignedVehicleId ? `Pasó a otra ruta (${o.assignedVehicleId})` : 'Pasó a otra ruta'}>Reasignado</span>
          ) : servicio ? (
            <span className="text-emerald-300" title="Su vehículo ya llegó">En servicio</span>
          ) : (
            <Faltan variante="panel" status={o.status} ms={ms} />
          )}
        </span>
        <BotonVer x={o.destination.x} y={o.destination.y} nombre={o.code} />
      </div>
    </li>
  );
};
