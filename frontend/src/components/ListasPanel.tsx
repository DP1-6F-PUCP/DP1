import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow, ArrowRight, ArrowUpDown, ArrowUpNarrowWide, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft,
  ChevronsRight, Clock, Flag, Hash, LocateFixed, LogIn, LogOut, MapPin, PackageCheck, Search, Table2, Undo2, Warehouse, X,
} from 'lucide-react';
import type { Order, OrderStatus, Vehicle } from '../types';
import { useMapStore } from '../store/mapStore';
import {
  ESTADO_FLOTA, estadoFlota, ORDEN_ESTADOS,
  type EstadoFlota, type SentidoViaje, type TiemposVehiculo,
} from '../features/flota/flotaUtils';
import { formatBackendSimulatedTime24, formatFechaHoraCorta } from '../utils/backendTime';
import { DistintivoAveria, ICONO_ESTADO, ICONO_TIPO, NOMBRE_TIPO, TIPOS_VEHICULO } from '../features/flota/components/piezas';
import { HEX_AVERIA_TIPO } from '../utils/vehicleBreakdown';
import { nivelCargaPct, SEMAFORO_CARGA } from '../utils/filtrosMapa';
import { NivelCarga, PEDIDOS } from './map/LeyendaMapa';
import { Faltan } from './Faltan';
import type { Envio, EstadoEnvio } from '../utils/envios';

/*
 * Listas de acceso rápido del panel de detalle (Flota, Pedidos y Envíos): búsqueda, filtros por color e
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
    if (referencia === r) { setReferencia(null); setMinTexto(''); } else setReferencia(r);
  };
  const [sentidos, setSentidos] = useState<SentidoViaje[]>([]);
  // Minutos escritos por el usuario: se muestran las UT a ese tiempo o menos de la referencia elegida.
  const [minTexto, setMinTexto] = useState('');
  const limiteMin = minTexto.trim() === '' || !Number.isFinite(Number(minTexto)) ? null : Math.max(0, Number(minTexto));
  // Orden (rúbrica E13-E15), en una sección plegable.
  const [orden, setOrden] = useState<OrdenFlota>('codigo');
  const [desc, setDesc] = useState(false);
  const [ordenAbierto, setOrdenAbierto] = useState(false);

  const q = texto.trim().toLowerCase();
  const t = (v: Vehicle) => tiempos.get(v.id);
  const minutos = (v: Vehicle) => (referencia === 'destino' ? t(v)?.minDestino : referencia === 'origen' ? t(v)?.minOrigen : undefined);

  // Cada grupo se cuenta con los DEMÁS filtros aplicados: la cifra de un chip es lo que deja ver al pulsarlo.
  type Grupo = 'tipo' | 'estado' | 'sentido' | 'minutos';
  const pasa = (v: Vehicle, salvo?: Grupo) => {
    if (q && !v.code.toLowerCase().includes(q) && !v.id.toLowerCase().includes(q)) return false;
    if (salvo !== 'tipo' && tipos.length && !tipos.includes(v.type)) return false;
    if (salvo !== 'estado' && estados.length && !estados.includes(estadoFlota(v))) return false;
    if (salvo !== 'sentido' && sentidos.length && !sentidos.includes(t(v)?.sentido as SentidoViaje)) return false;
    if (salvo !== 'minutos' && referencia && limiteMin !== null) {
      const m = minutos(v);
      if (m === undefined || m > limiteMin) return false;
    }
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
  const claveFiltros = `${q}|${tipos.join()}|${estados.join()}|${referencia}|${sentidos.join()}|${limiteMin}`;
  const claveOrden = `${orden}:${desc}:${claveFiltros}`;
  if (punteroEnLista && orden !== 'codigo' && previo.current.clave === claveOrden) {
    const pos = new Map(previo.current.ids.map((id, i) => [id, i] as const));
    const fin = previo.current.ids.length;
    ordenados.sort((a, b) => (pos.get(a.id) ?? fin) - (pos.get(b.id) ?? fin));
  }
  previo.current = { clave: claveOrden, ids: ordenados.map((v) => v.id) };

  const hayFiltros = Boolean(q || tipos.length || estados.length || referencia || sentidos.length || limiteMin !== null);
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
      {referencia && (
        <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
          <Clock className="h-3 w-3" aria-hidden />
          <span>{referencia === 'destino' ? 'A su destino' : 'A su origen'}: hasta</span>
          <input type="number" min={0} step={1} inputMode="numeric" value={minTexto}
            onChange={(e) => setMinTexto(e.target.value)}
            aria-label={`Minutos máximos al ${referencia === 'destino' ? 'destino inmediato' : 'almacén de origen'}`}
            placeholder="min"
            className="w-16 rounded-md border border-slate-700 bg-slate-950/60 px-1.5 py-0.5 text-right text-[11px] text-slate-100 outline-none focus:border-cyan-500" />
          <span>min</span>
          {minTexto && (
            <button type="button" onClick={() => setMinTexto('')} aria-label="Quitar el tiempo"
              className="rounded p-0.5 text-slate-400 hover:text-white"><X className="h-3 w-3" aria-hidden /></button>
          )}
        </label>
      )}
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
        onLimpiar={hayFiltros ? () => { setTexto(''); setTipos([]); setEstados([]); setReferencia(null); setSentidos([]); setMinTexto(''); } : undefined} />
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

/* ─────────────────────────────── Pedidos ─────────────────────────────── */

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
  /** Abre la tabla completa de pedidos. */
  onAbrirTabla: () => void;
}> = ({ orders, total, selectedId, onSelect, marcaVisibleMs, enServicio, renderSeleccionado, onAbrirTabla }) => {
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
      <div className="flex gap-1.5">
        <Buscador valor={texto} onCambio={setTexto} placeholder="Buscar pedido o cliente"
          onEnter={() => { if (filtrados[0]) onSelect(filtrados[0].id); }} />
        <BotonTabla onClick={onAbrirTabla} nombre="Abrir la tabla completa de pedidos" />
      </div>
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

/* ─────────────────────────────── Envíos ─────────────────────────────── */

const ESTADOS_ENVIO: Array<{ valor: EstadoEnvio; label: string; plural: string; hex: string }> = [
  { valor: 'en_curso', label: 'En curso', plural: 'En curso', hex: '#38bdf8' },
  { valor: 'por_salir', label: 'Por salir', plural: 'Por salir', hex: '#94a3b8' },
  { valor: 'terminado', label: 'Terminado', plural: 'Terminados', hex: '#3B82F6' },
];
const ESTADO_ENVIO = Object.fromEntries(ESTADOS_ENVIO.map((e) => [e.valor, e])) as Record<EstadoEnvio, (typeof ESTADOS_ENVIO)[number]>;

/**
 * Envíos: cada salida de una unidad con los pedidos que lleva. Elegir uno resalta su ruta completa en
 * el mapa; elegir uno de sus pedidos, solo el camino hasta su entrega.
 */
export const ListaEnvios: React.FC<{
  envios: Envio[];
  selectedId: string | null;
  /** Pedido elegido dentro del envío, o null si está elegido el envío entero. */
  pedidoId: string | null;
  onSelect: (envio: Envio, pedidoId: string | null) => void;
  onCerrar: () => void;
}> = ({ envios, selectedId, pedidoId, onSelect, onCerrar }) => {
  const [texto, setTexto] = useState('');
  const [estados, setEstados] = useState<EstadoEnvio[]>([]);
  const q = texto.trim().toLowerCase();
  const porTexto = useMemo(() => (q
    ? envios.filter((e) => e.ruta.vehiculoId.toLowerCase().includes(q)
      || e.paradas.some((p) => p.id.toLowerCase().includes(q) || (p.order?.clientId ?? '').toLowerCase().includes(q)))
    : envios), [envios, q]);
  const filtrados = estados.length ? porTexto.filter((e) => estados.includes(e.estado)) : porTexto;
  const pag = usePaginas(filtrados, (e) => e.id, selectedId, `${q}|${estados.join()}`);
  const elegido = selectedId ? envios.find((e) => e.id === selectedId) : undefined;
  const lista = elegido && !pag.visibles.includes(elegido) ? [elegido, ...pag.visibles] : pag.visibles;

  return (
    <div className="space-y-2">
      <Cabecera>
        <Buscador valor={texto} onCambio={setTexto} placeholder="Buscar unidad, pedido o cliente"
          onEnter={() => { if (filtrados[0]) onSelect(filtrados[0], null); }} />
        <div className="flex flex-wrap gap-1">
          {ESTADOS_ENVIO.map((e) => (
            <Filtro key={e.valor} activo={estados.includes(e.valor)} title={e.plural}
              onClick={() => setEstados((l) => alternar(l, e.valor))}
              cantidad={porTexto.filter((x) => x.estado === e.valor).length}>
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: e.hex }} aria-hidden />
              {e.plural}
            </Filtro>
          ))}
        </div>
        <Pie cantidad={filtrados.length} total={envios.length} pagina={pag.pagina} paginas={pag.paginas} onPagina={pag.setPagina}
          onLimpiar={q || estados.length ? () => { setTexto(''); setEstados([]); } : undefined} />
      </Cabecera>
      <ul className="space-y-1">
        {lista.map((e) => (
          <FilaEnvio key={e.id} envio={e} elegido={e.id === selectedId} pedidoId={e.id === selectedId ? pedidoId : null}
            onSelect={(id) => onSelect(e, id)} onCerrar={onCerrar} />
        ))}
      </ul>
    </div>
  );
};

const FilaEnvio: React.FC<{
  envio: Envio;
  elegido: boolean;
  pedidoId: string | null;
  onSelect: (pedidoId: string | null) => void;
  onCerrar: () => void;
}> = ({ envio, elegido, pedidoId, onSelect, onCerrar }) => {
  const { vehiculo: v, paradas, entregados, salidaMs } = envio;
  const Tipo = v ? ICONO_TIPO[v.type] : Flag;
  const estado = ESTADO_ENVIO[envio.estado];
  const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400';
  return (
    <li className={`rounded-lg border transition ${elegido ? 'border-blue-400 bg-blue-950/60 ring-1 ring-blue-400/60' : 'border-slate-800 bg-slate-900/60 hover:border-slate-600'}`}>
      <div className="flex items-center">
        <button type="button" aria-expanded={elegido} aria-pressed={elegido && !pedidoId} onClick={() => onSelect(null)}
          title="Resaltar la ruta completa del envío"
          className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left ${FOCO}`}>
          <Tipo className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          <span className="w-12 shrink-0 font-mono-code text-xs font-bold text-white">{v?.code ?? envio.ruta.vehiculoId}</span>
          <span className="shrink-0 font-mono-code text-[10px] text-slate-400" title="Hora de salida">
            {salidaMs === undefined ? 'sin hora' : formatFechaHoraCorta(salidaMs)}
          </span>
          <span className="min-w-0 flex-1 truncate text-right text-[10px] text-slate-300"
            title={`${entregados} de ${paradas.length} pedidos entregados`}>
            {entregados}/{paradas.length} {paradas.length === 1 ? 'pedido' : 'pedidos'}
          </span>
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: estado.hex }} title={estado.label} role="img" aria-label={estado.label} />
        </button>
        {elegido && (
          <button type="button" onClick={onCerrar} title="Cerrar y quitar la selección" aria-label="Cerrar el envío"
            className={`mr-1 rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white ${FOCO}`}>
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      </div>
      {elegido && (
        <div className="border-t border-slate-800 p-1.5">
          <p className="px-1 pb-1 text-[10px] text-slate-400">
            {estado.label}
            {v && envio.estado === 'en_curso' && <> · <span className="font-mono-code text-slate-200">{v.currentLoad}/{v.capacity}</span> paquetes a bordo</>}
          </p>
          <ol className="space-y-0.5">
            {paradas.map(({ id, order, repartido }, i) => {
              const entregado = !order || order.status === 'delivered';
              const hex = HEX_PEDIDO[order?.status ?? 'delivered'];
              const activo = pedidoId === id;
              return (
                <li key={`${id}-${i}`}>
                  <button type="button" aria-pressed={activo} onClick={() => onSelect(activo ? null : id)}
                    title={activo ? 'Volver a la ruta completa del envío' : 'Resaltar solo el camino hasta esta entrega'}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left transition ${FOCO} ${activo ? 'bg-cyan-500/20' : 'hover:bg-slate-800/70'}`}>
                    <span className="w-4 shrink-0 text-center font-mono-code text-[10px] font-bold text-cyan-300">{i + 1}</span>
                    {entregado
                      ? <PackageCheck className="h-3.5 w-3.5 shrink-0" style={{ color: hex }} aria-label="Entregado" />
                      : <MapPin className="h-3.5 w-3.5 shrink-0" fill={hex} color="#ffffff" strokeWidth={1.8} aria-hidden />}
                    <span className="min-w-0 flex-1 truncate font-mono-code text-xs text-white" title={id}>{id}</span>
                    {order && (
                      <span className="shrink-0 font-mono-code text-[10px] text-slate-400"
                        title={repartido ? 'Pedido repartido en varios envíos: este lleva una parte' : 'Paquetes'}>
                        {repartido ? 'parte de ' : ''}{order.quantity ?? 0} paq.
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </li>
  );
};
