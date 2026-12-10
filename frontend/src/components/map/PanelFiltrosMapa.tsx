import React, { useEffect, useState } from 'react';
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleParking, Coffee, Eye, EyeOff, Filter, GripVertical, MapPin, Navigation, Package,
  Route, Truck, Warehouse, Wrench, X,
} from 'lucide-react';
import { FaBicycle, FaCarSide, FaMotorcycle } from 'react-icons/fa';
import { DistintivoAveria } from '../../features/flota/components/piezas';
import { useEstadoVisual } from '../../engine/useEstadoVisual';
import { usePanelFlotante } from '../../hooks/usePanelFlotante';
import { MapLayersState, useMapStore } from '../../store/mapStore';
import { useUmbrales } from '../../store/umbralesStore';
import { estadoVehiculo, GrupoFiltro, nivelAlmacen, nivelCarga } from '../../utils/filtrosMapa';
import { AlmacenSolido, EstrellaCentral } from './AlmacenSolido';
import { ALMACENES, AVERIAS, CARGA, contar, GRIS_ALMACEN, NivelCarga, PEDIDOS, Punto } from './LeyendaMapa';

const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400';
const CLAVE_MAS = 'paqrap.panel.filtros.mas';

type SeccionFlota = 'estados' | 'capacidad';

/**
 * Palabra que despliega un cuadrito de filtros hacia el costado del panel (la flecha apunta hacia
 * donde se abre); con filtros activos adentro muestra cuántos.
 */
const Palabra: React.FC<{
  abierto: boolean;
  onClick: (boton: HTMLButtonElement) => void;
  activos: number;
  title: string;
  haciaIzquierda: boolean;
  children: React.ReactNode;
}> = ({ abierto, onClick, activos, title, haciaIzquierda, children }) => (
  <button
    type="button"
    onClick={(e) => onClick(e.currentTarget)}
    aria-expanded={abierto}
    title={title}
    className={`flex h-7 w-full items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition ${FOCO} ${
      haciaIzquierda ? 'flex-row-reverse' : ''} ${
      abierto ? 'bg-cyan-500/15 text-cyan-200' : 'text-slate-300 hover:bg-white/10 hover:text-white'}`}
  >
    <span className="flex flex-1 items-center gap-1">
      {children}
      {activos > 0 && <span className="ml-0.5 rounded-full bg-amber-400/15 px-1 font-mono-code text-[10px] text-amber-300 ring-1 ring-amber-400/50">{activos}</span>}
    </span>
    {haciaIzquierda ? <ChevronLeft className="h-3 w-3 shrink-0" aria-hidden /> : <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />}
  </button>
);

/**
 * Cuadrito desplegado fuera del panel, a la altura de su palabra: a la derecha si el panel está en
 * la mitad izquierda del mapa y a la izquierda si está en la derecha (así no tapa el panel ni se sale).
 */
const Cuadro: React.FC<{ top: number; haciaIzquierda: boolean; titulo: string; columnas: number; children: React.ReactNode }> = (
  { top, haciaIzquierda, titulo, columnas, children },
) => (
  <div
    role="group"
    aria-label={titulo}
    style={{ top, width: columnas * 46 + 12, gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))`,
      ...(haciaIzquierda ? { right: 'calc(100% + 6px)' } : { left: 'calc(100% + 6px)' }) }}
    className="tema-panel absolute grid gap-0.5 rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)]/95 p-1.5 shadow-xl backdrop-blur-sm"
  >
    {children}
  </div>
);

/**
 * Filtro de un toque: solo el ícono del mapa y su cantidad (el nombre va en el globo: el operador
 * ya conoce los íconos). Varios del mismo grupo se suman; los que quedan fuera se atenúan.
 */
const Chip: React.FC<{ grupo: GrupoFiltro; valor: string; nombre: string; cantidad: number; children: React.ReactNode }> = (
  { grupo, valor, nombre, cantidad, children },
) => {
  const marcados = useMapStore((s) => s.filtros[grupo]);
  const alternarFiltro = useMapStore((s) => s.alternarFiltro);
  const activo = marcados.includes(valor);
  const oculto = marcados.length > 0 && !activo;
  return (
    <button
      type="button"
      aria-pressed={activo}
      aria-label={`${nombre}: ${cantidad}`}
      onClick={() => alternarFiltro(grupo, valor)}
      title={`${nombre} · ${activo ? 'click: quitar filtro' : 'click: ver solo estos'}`}
      className={`inline-flex h-7 w-full items-center justify-center gap-1 rounded-md border px-1 transition hover:bg-white/10 ${FOCO} ${
        activo ? 'border-cyan-400/80 bg-cyan-500/15' : 'border-transparent'} ${oculto || (cantidad === 0 && !activo) ? 'opacity-40' : ''}`}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>{children}</span>
      <span className="font-mono-code text-[11px] text-slate-200">{cantidad}</span>
    </button>
  );
};

/** Ícono de la fila: dice qué es (globo) y, con un click, oculta o muestra esa capa del mapa. */
const Capa: React.FC<{ capa: keyof MapLayersState; nombre: string; compacta?: boolean; children: React.ReactNode }> = ({ capa, nombre, compacta, children }) => {
  const visible = useMapStore((s) => s.activeLayers[capa]);
  const toggleLayer = useMapStore((s) => s.toggleLayer);
  return (
    <button
      type="button"
      aria-pressed={visible}
      aria-label={`${nombre}: ${visible ? 'ocultar en el mapa' : 'mostrar en el mapa'}`}
      onClick={() => toggleLayer(capa)}
      title={`${nombre} · click: ${visible ? 'ocultar' : 'mostrar'} en el mapa`}
      className={`flex ${compacta ? 'h-5 w-5' : 'h-7 w-7'} shrink-0 items-center justify-center rounded-md transition hover:bg-white/10 ${FOCO} ${
        visible ? 'text-cyan-300' : 'text-slate-500'}`}
    >
      {visible ? children : <EyeOff className="h-4 w-4" aria-hidden />}
    </button>
  );
};

const Fila: React.FC<{ icono?: React.ReactNode; columnas?: 3 | 5; children: React.ReactNode }> = ({ icono, columnas = 5, children }) => (
  <div className="flex items-start gap-1">
    {icono}
    {/* Columnas fijas: los filtros de todas las filas quedan alineados entre sí. */}
    <div className={`grid min-w-0 flex-1 gap-0.5 ${columnas === 3 ? 'grid-cols-3' : 'grid-cols-5'}`}>{children}</div>
  </div>
);

/** Rótulo mínimo de una fila sin capa propia (solo ícono con globo). */
const Rotulo: React.FC<{ nombre: string; children: React.ReactNode }> = ({ nombre, children }) => (
  <span className="flex h-7 w-7 shrink-0 items-center justify-center text-slate-500" title={nombre} aria-label={nombre}>{children}</span>
);

const Linea: React.FC<{ color: string; punteada?: boolean }> = ({ color, punteada }) => (
  <svg width="16" height="8" viewBox="0 0 16 8" aria-hidden>
    <line x1="1" y1="4" x2="15" y2="4" stroke={color} strokeWidth={punteada ? 2.5 : 3.2} strokeLinecap="round"
      strokeDasharray={punteada ? '3 3' : undefined} />
  </svg>
);

/** Cuenta y quita solo los filtros y capas ocultas de un panel (el otro no se toca). */
function usePropios(grupos: GrupoFiltro[], capas: Array<keyof MapLayersState>) {
  const filtros = useMapStore((s) => s.filtros);
  const activeLayers = useMapStore((s) => s.activeLayers);
  const alternarFiltro = useMapStore((s) => s.alternarFiltro);
  const setLayer = useMapStore((s) => s.setLayer);
  const activos = grupos.reduce((n, g) => n + filtros[g].length, 0) + capas.filter((c) => !activeLayers[c]).length;
  const quitar = () => {
    grupos.forEach((g) => filtros[g].forEach((v) => alternarFiltro(g, v)));
    capas.forEach((c) => setLayer(c, true));
  };
  return { activos, quitar };
}

/** Marco de un panel flotante de filtros: se arrastra desde el encabezado, se pliega y quita lo suyo. */
const Marco: React.FC<{
  panel: ReturnType<typeof usePanelFlotante>;
  titulo: string;
  /** Qué filtra, para los globos y lectores de pantalla (el título visible puede ser más corto). */
  nombre: string;
  icono: React.ReactNode;
  ancho: string;
  activos: number;
  onQuitar: () => void;
  /** Botón junto al título (p. ej. el ojo que oculta la capa). */
  accion?: React.ReactNode;
  children: React.ReactNode;
}> = ({ panel, titulo, nombre, icono, ancho, activos, onQuitar, accion, children }) => (
  <section
    ref={panel.ref}
    aria-label={`Filtros de ${nombre}`}
    style={panel.style}
    data-panel-mapa
    className={`tema-panel absolute z-[1050] ${panel.colapsado ? '' : ancho} rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-background)]/95 text-slate-100 shadow-xl backdrop-blur-sm select-none`}
  >
    <div
      {...panel.manejadoresArrastre}
      title={panel.colapsado ? titulo : 'Arrastra para mover'}
      className="flex cursor-grab touch-none items-center gap-1.5 px-2 py-1.5 active:cursor-grabbing"
    >
      <GripVertical className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
      {icono}
      {/* Colapsado: solo el ícono (el nombre va en el globo) y, si hay filtros puestos, cuántos. */}
      {!panel.colapsado && <span className="text-xs font-semibold text-slate-200">{titulo}</span>}
      {!panel.colapsado && accion}
      {activos > 0 && (
        <button
          type="button"
          onClick={onQuitar}
          title={`Quitar los filtros de ${nombre}`}
          className={`inline-flex items-center gap-0.5 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-400/50 hover:bg-amber-400/25 ${FOCO}`}
        >
          {activos}<X className="h-2.5 w-2.5" aria-hidden />
        </button>
      )}
      <button
        type="button"
        onClick={panel.alternar}
        aria-expanded={!panel.colapsado}
        aria-label={`${panel.colapsado ? 'Mostrar' : 'Ocultar'} filtros de ${nombre}`}
        className={`ml-auto rounded p-0.5 text-slate-400 hover:text-slate-100 ${FOCO}`}
      >
        {panel.colapsado ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
      </button>
    </div>
    {!panel.colapsado && <div className="space-y-1.5 px-2 pb-2">{children}</div>}
  </section>
);

/**
 * Flota en su propio panel flotante: el tipo a la vista; capacidad y estados, uno sobre otro, se
 * despliegan en un cuadrito al costado del panel.
 */
export const PanelFlotaMapa: React.FC = () => {
  const { vehicles } = useEstadoVisual();
  const filtros = useMapStore((s) => s.filtros);
  const umbrales = useUmbrales();
  const panel = usePanelFlotante('flota');
  const { activos, quitar } = usePropios(['vehTipo', 'vehEstado', 'vehCarga'], ['vehicles']);

  const nEstado = contar(vehicles, estadoVehiculo);
  const nTipo = contar(vehicles, (v) => v.type);
  const nCarga = contar(vehicles, nivelCarga);
  // Cuadrito abierto al costado del panel (uno a la vez), a la altura de su palabra.
  const [abierto, setAbierto] = useState<{ seccion: SeccionFlota; top: number } | null>(null);
  // Lado hacia donde se abre: hacia el centro del mapa, según dónde esté el panel.
  const [haciaIzquierda, setHaciaIzquierda] = useState(false);
  const calcularLado = () => {
    const el = panel.ref.current;
    const contenedor = el?.offsetParent as HTMLElement | null;
    if (!el || !contenedor) return false;
    const r = el.getBoundingClientRect();
    const c = contenedor.getBoundingClientRect();
    return r.left + r.width / 2 > c.left + c.width / 2;
  };
  const alternarSeccion = (seccion: SeccionFlota, boton: HTMLButtonElement) => {
    if (abierto?.seccion === seccion) { setAbierto(null); return; }
    const el = panel.ref.current;
    const top = el ? boton.getBoundingClientRect().top - el.getBoundingClientRect().top - 6 : 0;
    setHaciaIzquierda(calcularLado());
    setAbierto({ seccion, top });
  };
  useEffect(() => { setHaciaIzquierda(calcularLado()); });
  // Se cierra al hacer clic fuera del panel y del cuadrito, o con Escape.
  useEffect(() => {
    if (!abierto) return;
    const alClic = (e: MouseEvent) => { if (!panel.ref.current?.contains(e.target as Node)) setAbierto(null); };
    const alTecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(null); };
    window.addEventListener('mousedown', alClic);
    window.addEventListener('keydown', alTecla);
    return () => { window.removeEventListener('mousedown', alClic); window.removeEventListener('keydown', alTecla); };
  }, [abierto, panel.ref]);

  return (
    <Marco panel={panel} titulo="Flota" nombre="flota" ancho="w-[176px]" activos={activos} onQuitar={quitar}
      accion={<Capa compacta capa="vehicles" nombre="Vehículos"><Eye className="h-4 w-4" aria-hidden /></Capa>}
      icono={<Truck className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />}>
      <Fila columnas={3}>
        <Chip grupo="vehTipo" valor="car" nombre="Auto" cantidad={nTipo.car ?? 0}><FaCarSide className="h-3.5 w-3.5 text-slate-300" /></Chip>
        <Chip grupo="vehTipo" valor="motorcycle" nombre="Moto" cantidad={nTipo.motorcycle ?? 0}><FaMotorcycle className="h-3.5 w-3.5 text-slate-300" /></Chip>
        <Chip grupo="vehTipo" valor="bicycle" nombre="Bici" cantidad={nTipo.bicycle ?? 0}><FaBicycle className="h-3.5 w-3.5 text-slate-300" /></Chip>
      </Fila>
      <div className="space-y-0.5">
        <Palabra abierto={abierto?.seccion === 'capacidad'} onClick={(b) => alternarSeccion('capacidad', b)} haciaIzquierda={haciaIzquierda}
          activos={filtros.vehCarga.length} title={`Color del vehículo · lleno ≥ ${umbrales.cargaAlta} %, libre < ${umbrales.cargaMedia} %`}>Capacidad</Palabra>
        <Palabra abierto={abierto?.seccion === 'estados'} onClick={(b) => alternarSeccion('estados', b)} haciaIzquierda={haciaIzquierda}
          activos={filtros.vehEstado.length} title="Viajando, entregando, averías…">Estados</Palabra>
      </div>
      {abierto?.seccion === 'capacidad' && (
        <Cuadro top={abierto.top} haciaIzquierda={haciaIzquierda} titulo="Capacidad" columnas={3}>
          {CARGA.map((c) => (
            <Chip key={c.valor} grupo="vehCarga" valor={c.valor} nombre={`Capacidad: ${c.label}`} cantidad={nCarga[c.valor] ?? 0}>
              <NivelCarga barras={c.barras} hex={c.hex} />
            </Chip>
          ))}
        </Cuadro>
      )}
      {abierto?.seccion === 'estados' && (
        <Cuadro top={abierto.top} haciaIzquierda={haciaIzquierda} titulo="Estados" columnas={5}>
          {/* Arriba las incidencias (fuera de servicio); abajo la operación normal. */}
          {AVERIAS.map((a) => (
            <Chip key={a.valor} grupo="vehEstado" valor={a.valor} nombre={a.titulo} cantidad={nEstado[a.valor] ?? 0}>
              <DistintivoAveria tipo={a.tipo} size={16} />
            </Chip>
          ))}
          <Chip grupo="vehEstado" valor="mantenimiento" nombre="Mantenimiento" cantidad={nEstado.mantenimiento ?? 0}>
            <Wrench className="h-3.5 w-3.5 text-orange-400" />
          </Chip>
          <span aria-hidden />
          <Chip grupo="vehEstado" valor="en_ruta" nombre="Viajando" cantidad={nEstado.en_ruta ?? 0}>
            <Navigation className="h-3.5 w-3.5 text-sky-400" />
          </Chip>
          <Chip grupo="vehEstado" valor="entregando" nombre="Entregando" cantidad={nEstado.entregando ?? 0}>
            <span className="vehiculo-entregando"><span className="glifo-pulso block h-3 w-3 rounded-[3px] bg-emerald-400" /></span>
          </Chip>
          <Chip grupo="vehEstado" valor="almacen" nombre="Va al almacén" cantidad={nEstado.almacen ?? 0}>
            <Punto hex={GRIS_ALMACEN} />
          </Chip>
          <Chip grupo="vehEstado" valor="disponible" nombre="Disponible" cantidad={nEstado.disponible ?? 0}>
            <CircleParking className="h-3.5 w-3.5 text-slate-300" />
          </Chip>
          <Chip grupo="vehEstado" valor="refrigerio" nombre="Refrigerio" cantidad={nEstado.refrigerio ?? 0}>
            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-white bg-[#FBBF24]">
              <Coffee className="h-2.5 w-2.5 text-slate-800" strokeWidth={2.8} />
            </span>
          </Chip>
        </Cuadro>
      )}
    </Marco>
  );
};

/**
 * Filtros del resto del mapa en otro panel flotante: pedidos por urgencia a la vista (lo que decide
 * si se cumple el plazo) y almacenes y calles en "Más". La flota tiene su panel (PanelFlotaMapa).
 */
export const PanelFiltrosMapa: React.FC = () => {
  const { orders, warehouses } = useEstadoVisual();
  const panel = usePanelFlotante('filtros');
  const { activos, quitar } = usePropios(['pedido', 'almacen'], ['orderPins', 'warehouses', 'projectedRoutes', 'blockedStreets']);
  // Filtros escondidos en "Más": se avisa en el botón para que no parezca que faltan cosas.
  const { activos: activosEnMas } = usePropios(['almacen'], ['warehouses', 'projectedRoutes', 'blockedStreets']);
  const [mas, setMas] = useState(() => {
    try { return window.localStorage.getItem(CLAVE_MAS) === '1'; } catch { return false; }
  });
  const alternarMas = () => setMas((v) => {
    try { window.localStorage.setItem(CLAVE_MAS, v ? '0' : '1'); } catch { /* sin almacenamiento */ }
    return !v;
  });
  const nPedido = contar(orders.filter((o) => o.status !== 'delivered'), (o) => o.status);
  const nAlmacen = contar(warehouses, nivelAlmacen);

  return (
    <Marco panel={panel} titulo="+ Filtros" nombre="pedidos, almacenes y calles" ancho="w-[276px]" activos={activos} onQuitar={quitar}
      icono={<Filter className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden />}>
      <Fila icono={<Capa capa="orderPins" nombre="Pedidos"><Package className="h-4 w-4" aria-hidden /></Capa>}>
        {PEDIDOS.map((p) => (
          <Chip key={p.valor} grupo="pedido" valor={p.valor} nombre={p.label} cantidad={nPedido[p.valor] ?? 0}>
            <MapPin className="h-4 w-4" fill={p.hex} color="#ffffff" strokeWidth={1.8} />
          </Chip>
        ))}
      </Fila>
      <button
        type="button"
        onClick={alternarMas}
        aria-expanded={mas}
        title={mas ? 'Ocultar almacenes y calles' : 'Almacenes y calles'}
        className={`flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-200 ${FOCO}`}
      >
        {mas ? <ChevronUp className="h-3 w-3" aria-hidden /> : <ChevronDown className="h-3 w-3" aria-hidden />}
        Más
        {!mas && activosEnMas > 0 && (
          <span className="ml-1 rounded-full bg-amber-400/15 px-1.5 font-mono-code text-amber-300 ring-1 ring-amber-400/50">{activosEnMas}</span>
        )}
      </button>
      {mas && (
        <div className="space-y-1.5 border-t border-[var(--color-sidebar-border)] pt-1.5">
          <Fila icono={<Capa capa="warehouses" nombre="Almacenes"><Warehouse className="h-4 w-4" aria-hidden /></Capa>}>
            {ALMACENES.map((a) => (
              <Chip key={a.valor} grupo="almacen" valor={a.valor} nombre={`Almacén: ${a.label}`} cantidad={nAlmacen[a.valor] ?? 0}>
                <AlmacenSolido color={a.hex} size={15} />
              </Chip>
            ))}
            <Chip grupo="almacen" valor="central" nombre="Almacén central" cantidad={nAlmacen.central ?? 0}><EstrellaCentral size={14} /></Chip>
          </Fila>
          <Fila icono={<Rotulo nombre="Calles"><Route className="h-4 w-4" aria-hidden /></Rotulo>}>
            <CapaLinea capa="projectedRoutes" nombre="Rutas planificadas"><Linea color="#64748b" punteada /></CapaLinea>
            <CapaLinea capa="blockedStreets" nombre="Calles bloqueadas"><Linea color="#C62828" /></CapaLinea>
          </Fila>
        </div>
      )}
    </Marco>
  );
};
/** Capa de líneas (rutas, bloqueos): un toque la oculta o la muestra. */
const CapaLinea: React.FC<{ capa: keyof MapLayersState; nombre: string; children: React.ReactNode }> = ({ capa, nombre, children }) => {
  const visible = useMapStore((s) => s.activeLayers[capa]);
  const toggleLayer = useMapStore((s) => s.toggleLayer);
  return (
    <button
      type="button"
      aria-pressed={visible}
      aria-label={`${nombre}: ${visible ? 'ocultar' : 'mostrar'}`}
      onClick={() => toggleLayer(capa)}
      title={`${nombre} · click: ${visible ? 'ocultar' : 'mostrar'} en el mapa`}
      className={`inline-flex h-7 w-full items-center justify-center rounded-md px-1 transition hover:bg-white/10 ${FOCO} ${
        visible ? '' : 'opacity-30'}`}
    >
      {children}
    </button>
  );
};
