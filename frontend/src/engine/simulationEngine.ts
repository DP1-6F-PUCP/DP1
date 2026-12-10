import { Point, Route, TrajectoryPoint, Vehicle, VehicleStatus } from '../types';
import { EngineSnapshot, EstadoVisual, FrameData, GrupoDetenido } from './types';
import { ordersAtSimulatedTime } from '../utils/orderVisibility';
import { keepRecentOrders, MAX_LOADED_ORDERS } from '../utils/shipmentList';
import { parseBackendSimulatedTime } from '../utils/backendTime';
import { adaptBloqueo } from '../utils/backendAdapters';
import type { RelojVisualDTO } from '../types/backend';

/** Hora común del mapa (ver RelojVisualDTO), con su ancla ya convertida a ms. */
interface RelojComun {
  anclaRealMs: number;
  anclaSimMs: number;
  k: number;
  corriendo: boolean;
  version: number;
}

/** Muestras recientes de (hora del servidor - hora local) para estimar la diferencia de relojes. */
const MUESTRAS_DESFASE = 20;

/**
 * Motor de simulacion del front: singleton fuera del arbol de React, unica fuente de verdad del
 * "ahora" visual (reloj simulado + posicion y estado de cada vehiculo).
 *
 * Como funciona: el backend manda, por cada lote, la TRAYECTORIA REAL de cada vehiculo (cada nodo
 * por el que paso con su instante simulado, y donde empezo/termino cada pausa -- ver
 * VehiculoDTO.trayectoria). El motor:
 *   1. guarda cada lote como un cuadro (estado completo + instante REAL en que llego);
 *   2. renderiza con un retraso fijo (sa + margen) para tener siempre el lote siguiente ya en mano;
 *   3. convierte ese instante real retrasado en un instante SIMULADO interpolando entre las marcas
 *      de los dos lotes que lo encierran (relojEnRender);
 *   4. ubica cada vehiculo en su trayectoria en ese instante simulado -- y su estado visible
 *      (viajando / entregando / refrigerio) sale de la misma trayectoria.
 *
 * Antes el backend solo mandaba la posicion final de cada lote y el motor adivinaba el camino
 * (geometria del lote anterior o una "L" Manhattan) y los tiempos (todo el lote en movimiento).
 * Con la replanificacion por lote esa adivinanza fallaba seguido: diagonales, vehiculos
 * "moviendose" mientras entregaban, paradas intermedias invisibles, saltos al llegar.
 */

/** Respaldo de `renderDelayMs` mientras todavia no se conoce `sa`. */
const RENDER_DELAY_RESPALDO_MS = 20_000;

/**
 * Margen (ms) que se suma a `sa*60000` para formar `renderDelayMs`. Sin margen, el render
 * alcanzaba el final del último lote antes de tener el siguiente y el vehículo se congelaba y
 * luego saltaba. Antes eran 6 s porque el backend revisaba cada 250 ms y el respaldo sin socket
 * consultaba cada 3 s; ahora el lote se empuja apenas se publica (y sin socket se consulta cada
 * 1 s), así que basta con cubrir la variación del tiempo de cómputo del lote y la red.
 */
const MARGEN_LATENCIA_POLLING_MS = 2_000;

const MAX_CUADROS = 12;
/** Cuanto historial de trayectoria se conserva detras del instante visible (ms simulados). */
const HISTORIAL_TRAYECTORIA_MS = 6 * 3600_000;

/** Un lote tal como llego al front: su estado completo + el instante REAL en que llego. */
interface Cuadro {
  arrivalMs: number;
  marca: string | null;
  marcaMs: number | null;
  data: FrameData;
}

interface PosicionEnLinea {
  punto: Point;
  /** Nodo entero del ultimo punto alcanzado (para mostrar coordenadas en el panel). */
  nodo: Point;
  act: TrajectoryPoint['act'];
  /** Tramo hacia un almacén sin repartir (regreso o camino a cargar) y su carga a bordo. */
  ret: boolean;
  carga?: number;
  moviendo: boolean;
  /** Grados desde el norte (+y) en sentido horario, del tramo que recorre; solo si `moviendo`. */
  rumbo?: number;
}

/** Posicion de un vehiculo en su trayectoria en el instante simulado `t`. Los puntos consecutivos
 * son nodos vecinos (tramos rectos) o el mismo nodo (pausa); dos puntos con el mismo instante y
 * distinta posicion son un traslado instantaneo (p. ej. averia tipo 2/3 al almacen central). */
function posicionEn(linea: TrajectoryPoint[], t: number): PosicionEnLinea | null {
  if (linea.length === 0) return null;
  let i = 0;
  // Ultimo punto con instante <= t (ante empates, el ultimo: un traslado instantaneo ya ocurrio).
  for (let j = 0; j < linea.length; j++) {
    if (linea[j].t <= t) i = j;
    else break;
  }
  const a = linea[i];
  const b = linea[i + 1];
  if (!b || t <= a.t || b.t <= a.t) {
    return { punto: { x: a.x, y: a.y }, nodo: { x: a.x, y: a.y }, act: a.act, ret: a.ret ?? false, carga: a.carga, moviendo: false };
  }
  const f = (t - a.t) / (b.t - a.t);
  const moviendo = a.x !== b.x || a.y !== b.y;
  return {
    punto: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f },
    nodo: { x: a.x, y: a.y },
    act: a.act,
    ret: a.ret ?? false,
    carga: a.carga,
    moviendo,
    rumbo: moviendo ? (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI : undefined,
  };
}

/**
 * Llegada al destino inmediato que muestra la trayectoria en el instante `t`: si está entregando,
 * cuándo llegó (inicio de esa pausa); si viaja, la próxima llegada -- empieza a entregar, termina el
 * regreso o queda inactivo -- si lo recibido ya la alcanza. undefined si no (se estima por distancia).
 */
function llegadaEnLinea(linea: TrajectoryPoint[], t: number): number | undefined {
  let i = -1;
  while (i + 1 < linea.length && linea[i + 1].t <= t) i++;
  if (i < 0) return undefined;
  const a = linea[i];
  const reparte = (p: TrajectoryPoint) => p.act === 'ENTREGANDO' || p.act === 'TRASVASANDO';
  if (reparte(a)) {
    while (i > 0 && reparte(linea[i - 1]) && linea[i - 1].x === a.x && linea[i - 1].y === a.y) i--;
    return linea[i].t;
  }
  if (a.act === 'INACTIVO') return undefined;
  for (let j = i + 1; j < linea.length; j++) {
    const p = linea[j];
    // Fin de una pausa y arranque en el mismo instante: cuenta el último punto.
    if (linea[j + 1]?.t === p.t) continue;
    if (reparte(p) || p.act === 'INACTIVO' || (a.ret && !p.ret)) return p.t;
  }
  return undefined;
}

/** Almacén donde estaba el vehículo a la hora de su última salida ocurrida; undefined si su recorrido
 * recibido no llega hasta entonces (navegador abierto después). */
function origenEnLinea(linea: TrajectoryPoint[], salidas: number[] | undefined, almacenes: FrameData['warehouses'], t: number): Point | undefined {
  const previas = (salidas ?? []).filter((ms) => ms <= t);
  if (previas.length === 0) return undefined;
  const salida = Math.max(...previas);
  if (linea.length === 0 || linea[0].t > salida) return undefined;
  const nodo = posicionEn(linea, salida)?.nodo;
  return nodo && almacenes.find((w) => w.coords.x === nodo.x && w.coords.y === nodo.y)?.coords;
}

/**
 * Inserta una esquina temporal cuando una trayectoria contiene un tramo diagonal. El tiempo se
 * reparte según la distancia de cada tramo para que la animación siga la grilla sin cambiar su
 * duración total.
 */
function normalizarTrayectoria(linea: TrajectoryPoint[]): TrajectoryPoint[] {
  if (linea.length < 2) return linea;

  const normalizada: TrajectoryPoint[] = [linea[0]];
  for (let i = 1; i < linea.length; i++) {
    const anterior = normalizada[normalizada.length - 1];
    const actual = linea[i];

    if (anterior.x !== actual.x && anterior.y !== actual.y) {
      const distanciaHorizontal = Math.abs(actual.x - anterior.x);
      const distanciaVertical = Math.abs(actual.y - anterior.y);
      const distanciaTotal = distanciaHorizontal + distanciaVertical;
      const fraccionHorizontal = distanciaHorizontal / distanciaTotal;
      const esquina: TrajectoryPoint = {
        x: actual.x,
        y: anterior.y,
        // Con tiempos iguales es un traslado instantáneo: la esquina conserva
        // el instante y nunca se anima como una diagonal.
        t: actual.t > anterior.t
          ? anterior.t + (actual.t - anterior.t) * fraccionHorizontal
          : anterior.t,
        act: anterior.act,
        ret: anterior.ret,
        carga: anterior.carga,
      };
      normalizada.push(esquina);
    }

    normalizada.push(actual);
  }

  return normalizada;
}

/** Bug real reportado (captura: un vehiculo en refrigerio "no se ve en el mapa"): varios
 * vehiculos DETENIDOS en el mismo punto exacto (tipicamente el almacen central) se dibujan uno
 * encima de otro. Se agrupan por punto para que el mapa los dibuje como un marcador con contador.
 * Los que solo estan pasando por encima no se agrupan. */
function agruparDetenidos(posiciones: Map<string, Point>, enMovimiento: Set<string>): GrupoDetenido[] {
  const grupos = new Map<string, GrupoDetenido>();
  for (const [id, p] of posiciones) {
    if (enMovimiento.has(id)) continue;
    const clave = `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
    let grupo = grupos.get(clave);
    if (!grupo) {
      grupo = { clave, punto: p, ids: [] };
      grupos.set(clave, grupo);
    }
    grupo.ids.push(id);
  }
  // Antes se abrían en abanico (radio 0.35 km): con decenas de unidades en un almacén el abanico
  // medía ~5 px contra marcadores de 32 px -- un manchón ilegible donde una incidencia quedaba
  // tapada. Ahora el mapa los dibuja como un solo marcador con contador (ver LeafletManhattanMap).
  return [...grupos.values()].filter((g) => g.ids.length >= 2).map((g) => ({ ...g, ids: g.ids.sort() }));
}

/** Estado visible de un vehiculo segun lo que hace en su trayectoria en este instante. Averia y
 * mantenimiento mandan sobre la trayectoria (el vehiculo no opera). `moviendo` indica si el
 * vehiculo se esta desplazando fisicamente en el mapa (x o y cambian entre los dos puntos que lo
 * encierran) -- un vehiculo que se mueve debe verse como "en ruta" aunque la actividad del tramo
 * todavia diga INACTIVO (p. ej. al arrancar el primer lote, o en la transicion entre lotes). */
function statusVisible(base: VehicleStatus, act: TrajectoryPoint['act'] | undefined, moviendo: boolean): VehicleStatus {
  if (base === 'broken' || base === 'maintenance' || !act) return base;
  // Si el vehiculo se esta moviendo fisicamente, el estado visible debe ser en_route
  // independientemente de la actividad del tramo -- la animacion y el badge deben coincidir.
  if (moviendo) return 'en_route';
  switch (act) {
    case 'ENTREGANDO':
    case 'TRASVASANDO':
      return 'delivering';
    case 'EN_REFRIGERIO':
      return 'on_break';
    case 'VIAJANDO':
      return 'en_route';
    case 'INACTIVO':
      // El primer punto de una trayectoria puede conservar la actividad del lote
      // anterior, aunque el estado actual del backend ya sea EN_RUTA. No degradar
      // ese estado a inactivo hasta que la fuente operativa confirme que está disponible.
      return base === 'en_route' ? 'en_route' : 'idle';
    default:
      return base;
  }
}

export interface IngestParams {
  vehicles: Vehicle[];
  routes: Route[];
  /** Estado completo del lote (para los cuadros que alimentan getEstadoVisual). */
  frame: FrameData;
  idEjecucion: string | undefined;
  sa: number | undefined;
  marcaTiempoActual: string | null;
  k: number;
  avanzando: boolean;
}

export class SimulationEngine {
  private renderDelayMs = RENDER_DELAY_RESPALDO_MS;
  private idEjecucionAnterior: string | undefined;
  private buffering = true;
  private bufferingDesdeMs = performance.now();

  /** Trayectoria acumulada de cada vehiculo (lotes consecutivos encadenados). */
  private lineas = new Map<string, TrajectoryPoint[]>();
  /** Camino planificado mas reciente (geometria de su ruta, o de regreso) -- para la linea de ruta. */
  private futuros = new Map<string, Point[]>();

  private relojMarcaConocidaValor: string | null = null;
  private relojMarcaConocidaMs: number | null = null;
  private relojInstanteConocidoMs = performance.now();
  private k = 0;
  private avanzando = false;

  private listeners = new Set<(snap: EngineSnapshot) => void>();
  private rafId: number | null = null;

  private cuadros: Cuadro[] = [];
  private estadoVisual: EstadoVisual | null = null;
  private claveVisual = '';
  /** Última unión de pedidos (ver pedidosHastaAhora): se rehace solo si cambia alguno de sus cuadros. */
  private unionPedidos: { base: FrameData; ultimo: FrameData; orders: FrameData['orders'] } | null = null;
  private visualListeners = new Set<() => void>();
  private ultimoSimNow: number | null = null;
  private inicioPreparadoMs: number | null = null;
  private preparandoReproduccion = false;
  private retrasoPreparadoMs = 0;
  private pedidosConocidos = new Map<string, FrameData['orders'][number]>();
  private pedidosTotal = 0;
  /** Último rumbo conocido por vehículo: al detenerse conserva hacia dónde iba (como en un GPS). */
  private rumbos = new Map<string, number>();
  /**
   * Hora común del mapa enviada por el servidor: todos los navegadores calculan la misma con el
   * reloj del servidor, en vez de cada uno su propio retraso según cuándo le llegó cada lote.
   */
  private reloj: RelojComun | null = null;
  /** Hora del servidor - hora local (ms). Se estima con la hora que trae cada mensaje del socket. */
  private desfaseServidorMs = 0;
  private muestrasDesfase: number[] = [];
  /**
   * Vehículos averiados en la hora visible (id -> instante simulado): se detienen ahí al instante.
   * Los lotes que el servidor calculó antes de aplicar la avería todavía los traen avanzando y se
   * ignoran para ellos, hasta que llega uno que ya los trae averiados.
   */
  private congelados = new Map<string, { t: number; desdeMarcaMs: number | null }>();
  private ultimoSnapshot: EngineSnapshot = { vehiclePositions: new Map(), gruposDetenidos: [], buffering: true, nowSimMs: null, segundosDesdeUltimoLote: 0 };

  /** Descartar completamente el estado visual de una ejecución cerrada. */
  reset(): void {
    this.idEjecucionAnterior = undefined;
    this.inicioPreparadoMs = null;
    this.preparandoReproduccion = false;
    this.retrasoPreparadoMs = 0;
    this.pedidosConocidos.clear();
    this.pedidosTotal = 0;
    this.lineas.clear();
    this.futuros.clear();
    this.cuadros = [];
    this.estadoVisual = null;
    this.claveVisual = '';
    this.ultimoSimNow = null;
    this.relojMarcaConocidaValor = null;
    this.relojMarcaConocidaMs = null;
    this.relojInstanteConocidoMs = performance.now();
    this.bufferingDesdeMs = performance.now();
    this.buffering = true;
    this.k = 0;
    this.avanzando = false;
    this.reloj = null;
    this.congelados.clear();
    this.ultimoSnapshot = { vehiclePositions: new Map(), gruposDetenidos: [], buffering: true, nowSimMs: null, segundosDesdeUltimoLote: 0 };
    for (const fn of this.visualListeners) fn();
    for (const fn of this.listeners) fn(this.ultimoSnapshot);
  }

  /** Adopta la hora común del servidor si es más nueva que la conocida. */
  actualizarReloj(reloj: RelojVisualDTO | null | undefined): void {
    if (!reloj) return;
    if (this.reloj && reloj.version <= this.reloj.version) return;
    const anclaSimMs = parseBackendSimulatedTime(reloj.anclaSimulada);
    if (!Number.isFinite(anclaSimMs)) return;
    this.reloj = { anclaRealMs: reloj.anclaRealMs, anclaSimMs, k: reloj.k, corriendo: reloj.corriendo, version: reloj.version };
    if (reloj.corriendo && !this.preparandoReproduccion) this.buffering = false;
  }

  /**
   * Hora del servidor al enviar un mensaje. La diferencia observada es la real menos la demora de
   * la red, así que la mayor de las recientes es la mejor estimación.
   */
  registrarHoraServidor(servidorMs: number): void {
    if (!Number.isFinite(servidorMs)) return;
    this.muestrasDesfase.push(servidorMs - Date.now());
    if (this.muestrasDesfase.length > MUESTRAS_DESFASE) this.muestrasDesfase.shift();
    this.desfaseServidorMs = Math.max(...this.muestrasDesfase);
  }

  /** Hora común del mapa ahora, dentro de lo ya recibido; null sin reloj del servidor. */
  private relojComunMs(): number | null {
    const r = this.reloj;
    const fin = this.cuadros.at(-1)?.marcaMs;
    if (!r || fin == null) return null;
    const t = r.corriendo
      ? r.anclaSimMs + Math.max(0, Date.now() + this.desfaseServidorMs - r.anclaRealMs) * r.k
      : r.anclaSimMs;
    const inicio = this.cuadros[0]?.marcaMs ?? t;
    return Math.max(inicio, Math.min(t, fin));
  }

  /** Hora simulada que muestra el mapa en este momento (la que se usa al averiar). */
  instanteVisibleMs(): number | null {
    return this.ultimoSimNow;
  }

  /**
   * Detiene un vehículo en `instanteMs` (avería): se recorta su recorrido ahí y queda quieto en el
   * último nodo que alcanzó, el mismo que usa el servidor al aplicarla. Si la pantalla todavía no
   * llega a esa hora, avanza normal hasta ahí y se detiene.
   */
  congelarVehiculo(id: string, instanteMs: number): void {
    if (!Number.isFinite(instanteMs)) return;
    const previo = this.congelados.get(id);
    if (previo != null && previo.t <= instanteMs) return;
    this.congelados.set(id, { t: instanteMs, desdeMarcaMs: null });
    const linea = this.lineas.get(id);
    if (linea && linea.length > 0) {
      const pos = posicionEn(linea, instanteMs);
      while (linea.length > 1 && linea[linea.length - 1].t > instanteMs) linea.pop();
      if (pos) linea.push({ x: pos.nodo.x, y: pos.nodo.y, t: instanteMs, act: 'INACTIVO', ret: false, carga: pos.carga });
    }
    this.futuros.set(id, []);
    this.claveVisual = '';
    this.advance();
  }

  /** Hora en que se detuvo un vehículo averiado en pantalla (null si no está detenido). */
  instanteCongelado(id: string): number | null {
    return this.congelados.get(id)?.t ?? null;
  }

  /** La avería no se pudo enviar: el vehículo vuelve a seguir lo que mande el servidor. */
  descongelarVehiculo(id: string): void {
    this.congelados.delete(id);
  }

  /** Anclar una ejecución recién iniciada a su hora elegida, antes de mostrar el mapa. */
  beginExecution(id: string, inicioMs: number, prepararReproduccion = false): void {
    this.reset();
    this.idEjecucionAnterior = id;
    this.inicioPreparadoMs = Number.isFinite(inicioMs) ? inicioMs : null;
    this.ultimoSimNow = this.inicioPreparadoMs;
    this.preparandoReproduccion = prepararReproduccion;
    this.ultimoSnapshot = { ...this.ultimoSnapshot, nowSimMs: this.inicioPreparadoMs };
  }

  /** Esperar datos reales suficientes para cubrir Sa y el margen de recepción. */
  isPlaybackReady(): boolean {
    // Con hora común: el servidor la echa a andar recién con el colchón inicial ya publicado.
    if (this.reloj) return this.reloj.corriendo && this.cuadros.length > 0;
    const inicio = this.cuadros[0]?.marcaMs;
    const fin = this.cuadros.at(-1)?.marcaMs;
    return this.k > 0 && inicio != null && fin != null
      && fin - inicio >= this.renderDelayMs * this.k;
  }

  /** Consumir la espera durante la carga; la reproducción arranca en el primer instante. */
  startPreparedPlayback(): void {
    if (!this.preparandoReproduccion || !this.isPlaybackReady()) {
      throw new Error('Todavía no hay datos suficientes para iniciar la reproducción.');
    }
    if (this.reloj) {
      this.preparandoReproduccion = false;
      this.buffering = false;
      this.advance();
      return;
    }
    const inicio = this.cuadros[0].marcaMs!;
    const fin = this.cuadros.at(-1)!.marcaMs!;
    const ahora = performance.now();
    this.retrasoPreparadoMs = (fin - inicio) / this.k;
    this.renderDelayMs = this.retrasoPreparadoMs;
    for (const cuadro of this.cuadros) {
      cuadro.arrivalMs = ahora - (fin - cuadro.marcaMs!) / this.k;
    }
    this.preparandoReproduccion = false;
    this.buffering = false;
    this.advance();
  }

  /** Llamado cada vez que cambian los datos en vivo (push WS o poll) -- NUNCA desde el render. */
  ingest(params: IngestParams): void {
    const { vehicles, routes, frame, idEjecucion, sa, marcaTiempoActual, k, avanzando } = params;
    // Comprobar la procedencia antes de tocar la identidad o el reloj del motor.
    if (frame.estadoRaw?.idEjecucion && frame.estadoRaw.idEjecucion !== idEjecucion) return;

    this.renderDelayMs = Math.max(this.retrasoPreparadoMs,
      sa && sa > 0 ? sa * 60_000 + MARGEN_LATENCIA_POLLING_MS : RENDER_DELAY_RESPALDO_MS);
    this.k = k;
    this.avanzando = avanzando;

    if (marcaTiempoActual !== this.relojMarcaConocidaValor) {
      this.relojMarcaConocidaValor = marcaTiempoActual;
      this.relojMarcaConocidaMs = marcaTiempoActual ? parseBackendSimulatedTime(marcaTiempoActual) : null;
      this.relojInstanteConocidoMs = performance.now();
    }

    const huboResetDeEjecucion = this.idEjecucionAnterior !== idEjecucion;
    const teniaCuadros = this.cuadros.length > 0;
    if (idEjecucion) {
      this.idEjecucionAnterior = idEjecucion;
    }
    if (huboResetDeEjecucion) {
      this.pedidosConocidos.clear();
      this.pedidosTotal = 0;
      this.ultimoSimNow = null;
      this.lineas.clear();
      this.rumbos.clear();
      this.futuros.clear();
      this.cuadros = [];
      this.estadoVisual = null;
      this.claveVisual = '';
      this.bufferingDesdeMs = performance.now();
      this.buffering = true;
      this.ultimoSnapshot = { vehiclePositions: new Map(), gruposDetenidos: [], buffering: true, nowSimMs: null, segundosDesdeUltimoLote: 0 };
      // Si había datos previos, esperar el refetch de la ejecución nueva.
      if (teniaCuadros) return;
    }
    this.actualizarReloj(frame.estadoRaw?.reloj);

    // Ignorar respuestas tardías: el polling y el WebSocket pueden llegar fuera de orden.
    const marcaMs = marcaTiempoActual ? parseBackendSimulatedTime(marcaTiempoActual) : null;
    const ultimaMarca = this.cuadros.at(-1)?.marcaMs;
    if (marcaMs != null && ultimaMarca != null && marcaMs < ultimaMarca) return;
    for (const pedido of frame.orders) this.pedidosConocidos.set(pedido.id, pedido);
    // Sin este recorte el acumulado crecería sin límite aunque cada lote ya venga recortado.
    const pedidos = keepRecentOrders(
      [...this.pedidosConocidos.values()],
      MAX_LOADED_ORDERS,
      (pedido) => pedido.status === 'delivered',
      (pedido) => pedido.arrivalSimMs ?? 0,
    );
    if (pedidos.length < this.pedidosConocidos.size) {
      this.pedidosConocidos = new Map(pedidos.map((pedido) => [pedido.id, pedido]));
    }
    this.pedidosTotal = Math.max(this.pedidosTotal, frame.ordersTotal ?? 0);
    const cuadro = { ...frame, orders: pedidos, ordersOmitted: Math.max(0, this.pedidosTotal - pedidos.length) };
    // El primer lote puede llegar adelantado por el cómputo inicial del servidor.
    // Conservar un cuadro inicial en la hora elegida para no arrancar desde el final de ese lote.
    if (this.cuadros.length === 0 && this.inicioPreparadoMs != null && marcaMs != null) {
      if (marcaMs < this.inicioPreparadoMs) return;
      this.registrarCuadro(cuadro, new Date(this.inicioPreparadoMs).toISOString());
      this.inicioPreparadoMs = null;
    }
    const loteNuevo = this.registrarCuadro(cuadro, marcaTiempoActual);

    const idsActuales = new Set(vehicles.map((v) => v.id));
    for (const id of this.lineas.keys()) {
      if (!idsActuales.has(id)) {
        this.lineas.delete(id);
        this.futuros.delete(id);
        this.rumbos.delete(id);
      }
    }

    for (const v of vehicles) {
      // Averiado en la hora visible: los lotes calculados antes de aplicar la avería todavía lo traen
      // avanzando y se ignoran; el primero que ya lo trae averiado vuelve a mandar.
      const congelado = this.congelados.get(v.id);
      if (congelado && congelado.desdeMarcaMs == null) {
        if (v.status !== 'broken') continue;
        congelado.desdeMarcaMs = marcaMs ?? congelado.t;
      }
      const rutaActiva = routes.find((r) => r.vehicleId === v.id && r.status === 'in_progress');
      this.futuros.set(v.id, rutaActiva?.waypoints ?? v.returnPath ?? []);
      if (loteNuevo || !this.lineas.has(v.id)) {
        this.agregarTrayectoria(v);
      }
    }

    if (!this.preparandoReproduccion && this.cuadros.length >= 2) {
      this.buffering = false;
    }
    this.advance();
  }

  /** Encadena la trayectoria del lote recien llegado a la acumulada del vehiculo. Inserta una
   * esquina Manhattan en la union si el ultimo punto existente y el primero nuevo forman una
   * diagonal (misma logica que normalizarTrayectoria, pero para el punto de union entre lotes). */
  private agregarTrayectoria(v: Vehicle): void {
    let linea = this.lineas.get(v.id);
    if (!linea) {
      linea = [];
      this.lineas.set(v.id, linea);
    }
    const nuevos = v.trajectory.length > 0
      ? normalizarTrayectoria(v.trajectory)
      : this.relojMarcaConocidaMs != null
        ? [{ x: v.position.x, y: v.position.y, t: this.relojMarcaConocidaMs, act: 'INACTIVO' as const }]
        : [];
    for (const p of nuevos) {
      const ultimo = linea[linea.length - 1];
      if (ultimo && p.t < ultimo.t) continue; // nunca hacia atras
      if (ultimo && p.t === ultimo.t && p.x === ultimo.x && p.y === ultimo.y && p.act === ultimo.act
        && p.ret === ultimo.ret && p.carga === ultimo.carga) continue;
      // Union entre lotes: si el ultimo punto acumulado y el nuevo forman una diagonal,
      // insertar una esquina Manhattan intermedia para que la interpolacion siga la grilla.
      if (ultimo && (ultimo.x !== p.x && ultimo.y !== p.y) && p.t > ultimo.t) {
        const dH = Math.abs(p.x - ultimo.x);
        const dV = Math.abs(p.y - ultimo.y);
        const fracH = dH / (dH + dV);
        linea.push({
          x: p.x,
          y: ultimo.y,
          t: ultimo.t + (p.t - ultimo.t) * fracH,
          act: ultimo.act,
          ret: ultimo.ret,
          carga: ultimo.carga,
        });
      }
      linea.push(p);
    }
  }

  /** Agrega el cuadro de un lote nuevo (true) o actualiza el ultimo si es el MISMO lote, p. ej.
   * porque llego despues la lista de pedidos (false). */
  private registrarCuadro(data: FrameData, marca: string | null): boolean {
    const ultimo = this.cuadros[this.cuadros.length - 1];
    if (ultimo && ultimo.marca === marca) {
      ultimo.data = data;
      this.claveVisual = '';
      return false;
    }
    const marcaMs = marca ? parseBackendSimulatedTime(marca) : null;
    const ahora = performance.now();
    // Un lote recuperado tarde (hueco rellenado) no debe "llegar" junto con el siguiente: se le
    // asigna el instante en que le tocaba llegar según su marca, sin pasar de ahora.
    let arrivalMs = ahora;
    if (ultimo && ultimo.marcaMs != null && marcaMs != null && this.k > 0) {
      arrivalMs = Math.min(ahora, Math.max(ultimo.arrivalMs, ultimo.arrivalMs + (marcaMs - ultimo.marcaMs) / this.k));
    }
    this.cuadros.push({ arrivalMs, marca, marcaMs, data });
    if (this.cuadros.length > MAX_CUADROS) {
      this.cuadros.splice(0, this.cuadros.length - MAX_CUADROS);
    }
    return true;
  }

  /** Indice del ultimo cuadro que ya habia llegado en el instante de render (o el primero). */
  private indiceCuadro(renderTimeMs: number): number {
    let idx = 0;
    for (let i = 0; i < this.cuadros.length; i++) {
      if (this.cuadros[i].arrivalMs <= renderTimeMs) idx = i;
      else break;
    }
    return idx;
  }

  /** Instante simulado que corresponde al instante real de render: interpolado entre las marcas
   * de los dos lotes que lo encierran; si el siguiente todavia no llego, extrapolado por k (solo
   * si la ejecucion avanza). */
  private relojEnRender(renderTimeMs: number): number | null {
    if (this.cuadros.length === 0) return this.relojMarcaConocidaMs;
    const i = this.indiceCuadro(renderTimeMs);
    const actual = this.cuadros[i];
    if (actual.marcaMs == null) return null;
    if (renderTimeMs < actual.arrivalMs) return actual.marcaMs;
    const siguiente = this.cuadros[i + 1];
    if (siguiente && siguiente.marcaMs != null && siguiente.arrivalMs > actual.arrivalMs) {
      const f = Math.min(1, (renderTimeMs - actual.arrivalMs) / (siguiente.arrivalMs - actual.arrivalMs));
      return actual.marcaMs + f * (siguiente.marcaMs - actual.marcaMs);
    }
    return this.avanzando && this.k > 0 ? actual.marcaMs + this.k * (renderTimeMs - actual.arrivalMs) : actual.marcaMs;
  }

  /** Snapshot "ahora mismo" -- se llama desde el bucle de render (push) o bajo demanda (pull). */
  private computeSnapshot(): EngineSnapshot {
    const ahoraReal = performance.now();
    const renderTimeMs = ahoraReal - this.renderDelayMs;

    if (!this.preparandoReproduccion && ahoraReal - this.bufferingDesdeMs > this.renderDelayMs * 2) {
      this.buffering = false;
    }

    const calculado = this.preparandoReproduccion ? this.ultimoSimNow
      : this.relojComunMs() ?? this.relojEnRender(renderTimeMs);
    const simNow = calculado == null ? this.ultimoSimNow
      : this.ultimoSimNow == null ? calculado : Math.max(this.ultimoSimNow, calculado);
    this.ultimoSimNow = simNow;

    const vehiclePositions = new Map<string, Point>();
    const enMovimiento = new Set<string>();
    const estados = new Map<string, PosicionEnLinea>();
    if (simNow != null) {
      for (const [id, linea] of this.lineas) {
        // Poda: conserva poco historial detras del instante visible.
        while (linea.length > 2 && linea[1].t < simNow - HISTORIAL_TRAYECTORIA_MS) linea.shift();
        const pos = posicionEn(linea, simNow);
        if (!pos) continue;
        vehiclePositions.set(id, pos.punto);
        estados.set(id, pos);
        if (pos.moviendo) enMovimiento.add(id);
        if (pos.rumbo !== undefined) this.rumbos.set(id, pos.rumbo);
      }
    }

    const gruposDetenidos = agruparDetenidos(vehiclePositions, enMovimiento);
    this.actualizarEstadoVisual(renderTimeMs, simNow, estados);

    const segundosDesdeUltimoLote = Math.round((ahoraReal - this.relojInstanteConocidoMs) / 1000);
    return {
      vehiclePositions,
      vehicleHeadings: new Map(this.rumbos),
      vehiclesMoving: enMovimiento,
      gruposDetenidos,
      buffering: this.buffering,
      nowSimMs: simNow,
      segundosDesdeUltimoLote,
    };
  }

  /**
   * Recalcula el estado visible y avisa a sus suscriptores solo si cambio. Base: el cuadro del
   * lote que se esta reproduciendo (el primero cuya marca alcanza el instante visible). El estado
   * de cada vehiculo (viajando / entregando / refrigerio / inactivo) sale de su trayectoria en
   * ese instante -- el mismo dato que mueve su marcador, asi que nunca se contradicen.
   */
  private actualizarEstadoVisual(renderTimeMs: number, simNow: number | null, estados: Map<string, PosicionEnLinea>): void {
    if (this.cuadros.length === 0) return;
    let base = this.cuadros[this.indiceCuadro(renderTimeMs)];
    if (simNow != null) {
      const enReproduccion = this.cuadros.find((c) => c.marcaMs != null && c.marcaMs >= simNow);
      if (enReproduccion) base = enReproduccion;
    }

    const marcaVisibleMs = simNow ?? base.marcaMs;
    // Vehículos entregando a este instante (mismo estado visible que abajo): sus pedidos en
    // servicio no figuran retrasados aunque el reloj pase el límite.
    const entregandoEn = new Map<string, Point>();
    for (const v of base.data.vehicles) {
      const e = estados.get(v.id);
      if (e ? statusVisible(v.status, e.act, e.moviendo) === 'delivering' : v.status === 'delivering') {
        entregandoEn.set(v.id, e ? e.nodo : v.position);
      }
    }
    const orders = ordersAtSimulatedTime(this.pedidosHastaAhora(base.data), marcaVisibleMs, entregandoEn);
    // `vigente` corresponde al final del lote del servidor, no al reloj visible interpolado.
    const bloqueosVisibles = base.data.estadoRaw && marcaVisibleMs != null
      ? (base.data.estadoRaw.bloqueos ?? []).map((bloqueo, index) => ({ bloqueo, index })).filter(({ bloqueo }) =>
        parseBackendSimulatedTime(bloqueo.fechaInicio) <= marcaVisibleMs
          && marcaVisibleMs <= parseBackendSimulatedTime(bloqueo.fechaFin))
      : null;
    // Averiados en la hora visible que el lote en pantalla todavía no trae averiados.
    const averiadosYa = new Set<string>();
    if (simNow != null) {
      for (const [id, c] of this.congelados) {
        // Ya se ve el lote que lo trae averiado: desde aquí manda el servidor (p. ej. su reparación).
        if (c.desdeMarcaMs != null && simNow >= c.desdeMarcaMs) this.congelados.delete(id);
        else if (simNow >= c.t) averiadosYa.add(id);
      }
    }
    let firma = '';
    for (const v of base.data.vehicles) {
      const e = estados.get(v.id);
      firma += `${v.id}:${e?.moviendo ?? false}:${e?.act ?? '-'}:${e?.ret ?? false}:${e?.carga ?? ''}:${e?.nodo.x ?? ''},${e?.nodo.y ?? ''}:${averiadosYa.has(v.id)};`;
    }
    // La lista puede cambiar dentro del mismo lote, incluso sin vehículos en movimiento. También el
    // estado de un pedido (se entrega o entra en riesgo al avanzar el reloj visible): dentro de un
    // lote esas transiciones solo avanzan, así que la cuenta por estado basta para notarlas.
    const porEstado: Record<string, number> = {};
    for (const order of orders) porEstado[order.status] = (porEstado[order.status] ?? 0) + 1;
    const clave = JSON.stringify([base.arrivalMs, firma, base.data.ordersOmitted, porEstado, orders.map((order) => order.id),
      bloqueosVisibles?.map((b) => b.index) ?? base.data.blockedStreets.map((b) => b.id)]);
    if (clave === this.claveVisual) return;
    this.claveVisual = clave;
    const blockedStreets = bloqueosVisibles
      ? bloqueosVisibles.flatMap(({ bloqueo, index }) => adaptBloqueo(bloqueo, index)) : base.data.blockedStreets;

    const vehicles = base.data.vehicles.map((original) => {
      const v = averiadosYa.has(original.id) ? { ...original, status: 'broken' as VehicleStatus } : original;
      const e = estados.get(v.id);
      if (!e) return v;
      // Regreso o camino a cargar según la trayectoria en este instante: gris y con lo que lleva
      // a bordo de verdad, aunque el estado del final del lote ya la muestre cargada para la ruta
      // siguiente (antes el color cambiaba varias cuadras antes de llegar al almacén).
      const status = statusVisible(v.status, e.act, e.moviendo);
      const tramoRetorno = e.ret && v.status !== 'broken' && v.status !== 'maintenance';
      // Si se detiene a almorzar a mitad del regreso, lo que se ve es el refrigerio (no "regresando"
      // a la vez); retoma el gris de regreso cuando vuelve a moverse hacia el almacén.
      const enRetorno = tramoRetorno && status !== 'on_break' && status !== 'delivering';
      const linea = this.lineas.get(v.id) ?? [];
      let arrivalVisibleMs = simNow == null ? undefined : llegadaEnLinea(linea, simNow);
      if (status === 'delivering' && arrivalVisibleMs !== undefined && v.activitySince) {
        // Navegador abierto a mitad de la entrega: su recorrido no trae el inicio, el servidor sí.
        const desde = parseBackendSimulatedTime(v.activitySince);
        if (desde < arrivalVisibleMs) arrivalVisibleMs = desde;
      } else if (arrivalVisibleMs === undefined && tramoRetorno && v.returnPath.length === 0) {
        arrivalVisibleMs = linea.at(-1)?.t; // termina el regreso al cierre de este tramo
      }
      return { ...v, status, position: e.nodo, returningVisible: enRetorno, arrivalVisibleMs,
        originVisible: simNow == null ? undefined : origenEnLinea(linea, v.warehouseDepartures, base.data.warehouses, simNow),
        currentLoad: tramoRetorno && e.carga != null ? e.carga : v.currentLoad };
    });
    this.estadoVisual = { ...base.data, vehicles, orders, blockedStreets, marcaVisibleMs };
    for (const fn of this.visualListeners) fn();
  }

  /**
   * Pedidos del cuadro en pantalla más los que solo traen los cuadros ya recibidos que le siguen. El
   * servidor incorpora un pedido en el corte POSTERIOR a su ingreso, cuando ya lo despacha: con el
   * cuadro en pantalla solo, un pedido aparecía recién al salir y nunca se lo veía esperando en el
   * almacén ("Por salir" siempre en 0). ordersAtSimulatedTime descarta los que aún no ingresan.
   */
  private pedidosHastaAhora(base: FrameData): FrameData['orders'] {
    const ultimo = this.cuadros[this.cuadros.length - 1].data;
    if (ultimo === base) return base.orders;
    const previa = this.unionPedidos;
    if (previa && previa.base === base && previa.ultimo === ultimo) return previa.orders;
    const enBase = new Set(base.orders.map((pedido) => pedido.id));
    const orders = [...base.orders, ...ultimo.orders.filter((pedido) => !enBase.has(pedido.id))];
    this.unionPedidos = { base, ultimo, orders };
    return orders;
  }

  /** Estado que la UI debe mostrar ahora (mismo instante que el mapa). Referencia estable
   * mientras no cambie -- apta para useSyncExternalStore. null si aun no hay datos. */
  getEstadoVisual = (): EstadoVisual | null => this.estadoVisual;

  subscribeVisual = (fn: () => void): (() => void) => {
    this.visualListeners.add(fn);
    return () => {
      this.visualListeners.delete(fn);
    };
  };

  getSnapshotNow(): EngineSnapshot {
    return this.ultimoSnapshot;
  }

  /** Marca simulada del último lote recibido (hasta dónde puede llegar el reloj visible). */
  ultimaMarcaMs(): number | null {
    return this.cuadros.at(-1)?.marcaMs ?? null;
  }

  /** Retraso de render actual (ms reales que el mapa va detrás del backend). */
  retrasoRenderMs(): number {
    const fin = this.cuadros.at(-1)?.marcaMs;
    if (this.reloj && this.reloj.k > 0 && fin != null && this.ultimoSimNow != null) {
      return Math.max(0, (fin - this.ultimoSimNow) / this.reloj.k);
    }
    return this.renderDelayMs;
  }

  /**
   * La ejecución terminó en el backend: el reloj visible sigue reproduciendo los lotes ya recibidos
   * (interpolando entre ellos) pero ya no extrapola más allá del último, así se detiene justo en el
   * cierre. Sin esto seguía avanzando con k aunque no fueran a llegar más lotes.
   */
  congelarAvance(): void {
    this.avanzando = false;
  }

  /**
   * Linea de ruta de UN vehiculo, continua y en el mismo instante que su marcador: desde su
   * posicion actual, por lo que le falta recorrer de la trayectoria ya recibida, y luego por su
   * camino planificado (geometria del ultimo lote) hasta el destino. null si no hay datos.
   */
  getRutaVisible(vehicleId: string): Point[] | null {
    const linea = this.lineas.get(vehicleId);
    const simNow = this.ultimoSimNow;
    if (!linea || linea.length === 0 || simNow == null) return null;
    const actual = posicionEn(linea, simNow);
    if (!actual) return null;
    const camino: Point[] = [actual.punto];
    for (const p of linea) {
      if (p.t > simNow) {
        const ultimo = camino[camino.length - 1];
        if (ultimo.x !== p.x || ultimo.y !== p.y) camino.push({ x: p.x, y: p.y });
      }
    }
    const futuro = this.futuros.get(vehicleId) ?? [];
    const fin = camino[camino.length - 1];
    let idx = futuro.findIndex((p) => p.x === fin.x && p.y === fin.y);
    if (idx < 0 && futuro.length > 1) {
      // Sin el punto exacto (p. ej. el camino planificado se recalculó desde otro nodo), antes no se
      // agregaba nada y la línea moría donde termina la trayectoria. Se empalma por el nodo del
      // camino más cercano (en línea Manhattan) para que siempre llegue al destino.
      let mejor = Infinity;
      futuro.forEach((p, i) => {
        const d = Math.abs(p.x - fin.x) + Math.abs(p.y - fin.y);
        if (d < mejor) { mejor = d; idx = i; }
      });
      const empalme = futuro[idx];
      if (empalme.x !== fin.x && empalme.y !== fin.y) camino.push({ x: empalme.x, y: fin.y });
      camino.push({ x: empalme.x, y: empalme.y });
    }
    camino.push(...(idx >= 0 ? futuro.slice(idx + 1) : []));
    return camino;
  }

  /**
   * true si a la unidad, sin ruta activa, ya no le queda ninguna entrega en su trayectoria: lo que
   * recorre es su regreso. geometriaRetorno no basta: solo viene si el regreso cruza el cierre del
   * lote, y uno que empieza y termina dentro del lote llega sin ella.
   */
  sinEntregasPendientes(vehicleId: string): boolean {
    const simNow = this.ultimoSimNow;
    const linea = this.lineas.get(vehicleId);
    if (!linea || simNow == null) return false;
    return !linea.some((p) => p.t > simNow && p.act === 'ENTREGANDO');
  }

  /** Suscripcion de alta frecuencia (un callback por frame) -- para el mapa. */
  subscribe(fn: (snap: EngineSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Actualizar desde efectos/eventos o el bucle de animación, nunca durante el render de React. */
  advance(): EngineSnapshot {
    const snap = this.computeSnapshot();
    this.ultimoSnapshot = snap;
    for (const fn of this.listeners) {
      fn(snap);
    }
    return snap;
  }

  private tick = (): void => {
    this.advance();
    this.rafId = requestAnimationFrame(this.tick);
  };

  start(): void {
    if (this.rafId == null) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  stop(): void {
    if (this.rafId != null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

export const simulationEngine = new SimulationEngine();

// requestAnimationFrame se DETIENE por completo en pestañas en segundo plano (documentacion de
// Chromium) -- sin esto, el bucle de render se congelaba en silencio al perder foco. Como todo se
// calcula contra el reloj real (no deltas acumulados), basta con reanudar el rAF al volver.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      simulationEngine.stop();
    } else {
      simulationEngine.start();
    }
  });
  if (!document.hidden) {
    simulationEngine.start();
  }
}
