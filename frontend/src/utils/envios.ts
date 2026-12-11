import type { Order, Point, Vehicle } from '../types';
import type { EstadoRuta } from '../types/backend';
import type { RutaVista } from './rutasVistas';
import { parseBackendSimulatedTime } from './backendTime';

/*
 * Envío = una salida de una unidad con los pedidos que lleva juntos (una ruta del backend). Un pedido
 * grande puede ir repartido en varios envíos.
 */

export type EstadoEnvio = 'en_curso' | 'por_salir' | 'terminado';

export interface ParadaEnvio {
  id: string;
  /** undefined si el pedido ya no se carga en el navegador (entregado hace mucho). */
  order?: Order;
  /** true si otro envío también lleva parte de este pedido. */
  repartido: boolean;
}

export interface Envio {
  id: string;
  ruta: RutaVista;
  vehiculo?: Vehicle;
  estado: EstadoEnvio;
  salidaMs?: number;
  /** En orden de entrega. */
  paradas: ParadaEnvio[];
  entregados: number;
}

const ACTIVAS: EstadoRuta[] = ['PLANIFICADA', 'EN_EJECUCION'];

/**
 * Dice si una ruta ya se recorrió, al instante del mapa. El estado del backend no basta: marca
 * FINALIZADA al empezar la última entrega, antes de que el mapa la muestre. Por eso una FINALIZADA
 * con pedidos sin entregar sigue en curso, salvo que otra ruta activa los lleve (trasvase o pedido
 * repartido, cuya parte de esta unidad ya se dejó).
 */
export function crearRutaRecorrida(rutas: RutaVista[], orders: Order[]): (ruta: RutaVista) => boolean {
  const pendientes = new Set(orders.filter((o) => o.status !== 'delivered').map((o) => o.id));
  const enRutaActiva = new Set(rutas.filter((r) => ACTIVAS.includes(r.estado)).flatMap((r) => r.secuenciaEntrega));
  return (ruta) => {
    if (ruta.estado === 'REEMPLAZADA') return true;
    if (ruta.estado === 'PLANIFICADA') return false;
    return !ruta.secuenciaEntrega.some((id) => pendientes.has(id)
      && (ruta.estado === 'EN_EJECUCION' || !enRutaActiva.has(id)));
  };
}

const ORDEN: Record<EstadoEnvio, number> = { en_curso: 0, por_salir: 1, terminado: 2 };

/** Envíos para la lista: en curso, por salir y terminados (lo más reciente primero). Las rutas
 * reemplazadas no son un envío: sus pedidos salen en la ruta que las sustituyó. */
export function construirEnvios(
  rutas: RutaVista[],
  orders: Order[],
  vehicles: Vehicle[],
  recorrida: (ruta: RutaVista) => boolean,
): Envio[] {
  const pedidos = new Map(orders.map((o) => [o.id, o]));
  const porVehiculo = new Map(vehicles.flatMap((v) => [[v.id, v], [v.code, v]] as Array<[string, Vehicle]>));
  const validas = rutas.filter((r) => r.estado !== 'REEMPLAZADA' && r.secuenciaEntrega.length > 0);
  const veces = new Map<string, number>();
  validas.forEach((r) => new Set(r.secuenciaEntrega).forEach((id) => veces.set(id, (veces.get(id) ?? 0) + 1)));
  return validas
    .map((ruta): Envio => {
      const paradas = ruta.secuenciaEntrega.map((id) => ({ id, order: pedidos.get(id), repartido: (veces.get(id) ?? 0) > 1 }));
      const salida = ruta.horaSalida ? parseBackendSimulatedTime(ruta.horaSalida) : NaN;
      return {
        id: ruta.idRuta,
        ruta,
        vehiculo: porVehiculo.get(ruta.vehiculoId),
        estado: recorrida(ruta) ? 'terminado' : ruta.estado === 'PLANIFICADA' ? 'por_salir' : 'en_curso',
        salidaMs: Number.isFinite(salida) ? salida : undefined,
        paradas,
        // Sin el pedido en memoria solo puede ser uno ya entregado.
        entregados: paradas.filter((p) => !p.order || p.order.status === 'delivered').length,
      };
    })
    .sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado]
      || (b.salidaMs ?? 0) - (a.salidaMs ?? 0)
      || a.ruta.vehiculoId.localeCompare(b.ruta.vehiculoId));
}

/**
 * Tramo del camino de una ruta hasta la última de `paradas` (en orden de entrega). Las paradas que no
 * están más adelante en el camino se saltan: la geometría puede empezar después de ellas. Devuelve []
 * si no pasa por la última.
 */
export function caminoHasta(camino: Point[], paradas: Point[]): Point[] {
  let desde = 0;
  let encontrada = false;
  for (const p of paradas) {
    const i = camino.findIndex((q, k) => k >= desde && q.x === p.x && q.y === p.y);
    encontrada = i >= 0;
    if (encontrada) desde = i;
  }
  return encontrada ? camino.slice(0, desde + 1) : [];
}

/** Colores para distinguir las rutas de un mismo pedido; sin verde, ámbar ni rojo (son del semáforo). */
const COLORES_RUTA = ['#38bdf8', '#e879f9', '#a78bfa', '#2dd4bf', '#94a3b8'];
const SEPARACION_PX = 7;
const ANCHO_MAX_PX = 42;

export interface EstiloRuta {
  color: string;
  /** Desplazamiento en píxeles, igual en x e y: separa tramos horizontales y verticales a la vez. */
  desfase: number;
}

/** Color y carril de cada ruta resaltada: las que van por las mismas calles quedan en paralelo. */
export function estilosDeRutas(ids: string[]): Map<string, EstiloRuta> {
  const n = ids.length;
  const paso = n > 1 ? Math.min(SEPARACION_PX, ANCHO_MAX_PX / (n - 1)) : 0;
  return new Map(ids.map((id, i) => [id, {
    color: COLORES_RUTA[i % COLORES_RUTA.length],
    desfase: n > 1 ? (i - (n - 1) / 2) * paso : 0,
  }]));
}
