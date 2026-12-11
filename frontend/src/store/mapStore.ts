import { create } from 'zustand';
import { Point } from '../types';
import { FILTROS_VACIOS, FiltrosMapa, GrupoFiltro } from '../utils/filtrosMapa';

/** Ajusta (rawX, rawY) para que forme un tramo estrictamente horizontal o vertical desde `prev`. */
export function ajustarNodoOrtogonal(
  prev: { x: number; y: number } | undefined,
  rawX: number,
  rawY: number,
): { x: number; y: number } {
  if (!prev) return { x: rawX, y: rawY };
  return Math.abs(rawX - prev.x) >= Math.abs(rawY - prev.y)
    ? { x: rawX, y: prev.y }
    : { x: prev.x, y: rawY };
}

export interface MapLayersState {
  projectedRoutes: boolean;
  blockedStreets: boolean;
  coverageZones: boolean;
  orderPins: boolean;
  vehicles: boolean;
  warehouses: boolean;
}

/** Ruta elegida en el mapa: lo que el mapa necesita para resaltarla. */
export interface RutaSeleccionada {
  id: string;
  /** vehiculoId de la ruta (id o código de la unidad). */
  vehicleId: string;
  /** Pedidos en orden de entrega (los pines se numeran con este orden). */
  orderIds: string[];
  /** Camino completo de la ruta (RutaDTO.geometria). */
  path: Point[];
  /** Ya terminada o reemplazada: se dibuja punteada (camino ya recorrido). */
  terminada?: boolean;
  /** Pedido del envío elegido dentro de la ruta: se resalta solo `tramo`, el camino hasta su entrega. */
  hasta?: string;
  tramo?: Point[];
}

interface MapState {
  selectedVehicleId: string | null;
  selectedWarehouseId: string | null;
  selectedRouteId: string | null;
  /** Datos de la ruta elegida (null si no hay); selectedRouteId es su id. */
  rutaSeleccionada: RutaSeleccionada | null;
  /** Todas las rutas que siguen los productos del pedido elegido (también las ya recorridas,
   * p. ej. antes de un trasvase); las calcula el panel, que guarda las rutas vistas. */
  rutasDelPedido: RutaSeleccionada[];
  selectedOrderId: string | null;
  /** Pedido desde el que se fue a su vehículo (botón de vehículo en Pedidos o en la ficha): la
   * tarjeta del vehículo lo resalta. Se borra al seleccionar otro vehículo. */
  pedidoOrigenId: string | null;
  activeLayers: MapLayersState;
  /** Filtros que se aplican desde la leyenda (ver utils/filtrosMapa). */
  filtros: FiltrosMapa;
  /** Pedido de centrar el mapa en un punto, hecho desde otra página (p. ej. "Ver en el mapa" de
   * Pedidos); `n` cambia en cada pedido para que se atienda aunque se repita el punto. */
  solicitudCentrado: { x: number; y: number; n: number } | null;
  /** Pedido de abrir el panel de detalle en una pestaña, hecho desde otra página (p. ej. Flota
   * mientras su lista sigue en el panel); el panel lo atiende al montarse y lo limpia. */
  solicitudPanel: 'operation' | 'fleet' | 'shipments' | null;
  realtimePositions: Record<string, Point>;
  /** Modo de selección de punto en el mapa al crear un pedido o bloqueo en DIA_A_DIA. */
  modoSeleccionMapa: 'pedido' | 'bloqueo' | null;
  puntoSeleccionadoMapa: { x: number; y: number; n: number } | null;
  nodosBloqueoBorrador: Array<{ x: number; y: number }>;
  zoomLevel: number;
  panOffset: Point;
  // Acciones (siempre inmutables)
  iniciarSeleccionMapa: (modo: 'pedido' | 'bloqueo' | null) => void;
  registrarPuntoMapa: (x: number, y: number) => void;
  limpiarPuntoMapa: () => void;
  iniciarSeleccionBloqueo: (iniciales: Array<{ x: number; y: number }>) => void;
  agregarNodoBloqueoBorrador: (x: number, y: number) => void;
  deshacerNodoBloqueoBorrador: () => void;
  quitarNodoBloqueoBorrador: (index: number) => void;
  vaciarNodosBloqueoBorrador: () => void;
  limpiarBloqueoBorrador: () => void;
  setSelectedVehicleId: (id: string | null) => void;
  /** Selecciona el vehículo que lleva (o entregó) un pedido y recuerda ese pedido (pedidoOrigenId). */
  irAVehiculoDePedido: (vehicleId: string, orderId: string) => void;
  setSelectedWarehouseId: (id: string | null) => void;
  setSelectedRouteId: (id: string | null) => void;
  /** Elige una ruta en el mapa y la resalta. */
  seleccionarRuta: (ruta: RutaSeleccionada | null) => void;
  setRutasDelPedido: (rutas: RutaSeleccionada[]) => void;
  setSelectedOrderId: (id: string | null) => void;
  toggleLayer: (layer: keyof MapLayersState) => void;
  setLayer: (layer: keyof MapLayersState, active: boolean) => void;
  alternarFiltro: (grupo: GrupoFiltro, valor: string) => void;
  limpiarFiltros: () => void;
  centrarEn: (x: number, y: number) => void;
  abrirPanel: (pestana: 'operation' | 'fleet' | 'shipments') => void;
  limpiarSolicitudPanel: () => void;
  updateRealtimePosition: (vehicleId: string, position: Point) => void;
  updateBatchPositions: (positions: Record<string, Point>) => void;
  setZoomLevel: (zoom: number | ((prev: number) => number)) => void;
  setPanOffset: (offset: Point | ((prev: Point) => Point)) => void;
  resetMapTransform: () => void;
}

export const useMapStore = create<MapState>((set) => ({
  selectedVehicleId: null,
  selectedWarehouseId: null,
  selectedRouteId: null,
  rutaSeleccionada: null,
  rutasDelPedido: [],
  selectedOrderId: null,
  pedidoOrigenId: null,
  activeLayers: {
    projectedRoutes: true,
    blockedStreets: true,
    coverageZones: true,
    orderPins: true,
    vehicles: true,
    warehouses: true,
  },
  filtros: FILTROS_VACIOS,
  solicitudCentrado: null,
  solicitudPanel: null,
  realtimePositions: {},
  modoSeleccionMapa: null,
  puntoSeleccionadoMapa: null,
  nodosBloqueoBorrador: [],
  zoomLevel: 1,
  panOffset: { x: 0, y: 0 },
  iniciarSeleccionMapa: (modo) => set({ modoSeleccionMapa: modo }),
  registrarPuntoMapa: (x, y) =>
    set((state) => ({
      puntoSeleccionadoMapa: { x, y, n: (state.puntoSeleccionadoMapa?.n ?? 0) + 1 },
    })),
  limpiarPuntoMapa: () => set({ modoSeleccionMapa: null, puntoSeleccionadoMapa: null }),
  iniciarSeleccionBloqueo: (iniciales) =>
    set({ modoSeleccionMapa: 'bloqueo', nodosBloqueoBorrador: iniciales }),
  agregarNodoBloqueoBorrador: (rawX, rawY) =>
    set((state) => {
      const lista = state.nodosBloqueoBorrador;
      const ultimo = lista[lista.length - 1];
      const ajustado = ajustarNodoOrtogonal(ultimo, rawX, rawY);
      if (ultimo && ultimo.x === ajustado.x && ultimo.y === ajustado.y) return state;
      // Polilínea abierta: el último nodo no puede coincidir con el primero
      if (lista.length >= 2 && lista[0].x === ajustado.x && lista[0].y === ajustado.y) return state;
      // Si continúa sobre el mismo eje que el tramo anterior, fusiona la esquina intermedia
      if (lista.length >= 2) {
        const penultimo = lista[lista.length - 2];
        const mismoEjeX = penultimo.x === ultimo.x && ultimo.x === ajustado.x;
        const mismoEjeY = penultimo.y === ultimo.y && ultimo.y === ajustado.y;
        if (mismoEjeX || mismoEjeY) {
          if (penultimo.x === ajustado.x && penultimo.y === ajustado.y) {
            return { nodosBloqueoBorrador: lista.slice(0, -1) };
          }
          return { nodosBloqueoBorrador: [...lista.slice(0, -1), ajustado] };
        }
      }
      return { nodosBloqueoBorrador: [...lista, ajustado] };
    }),
  deshacerNodoBloqueoBorrador: () =>
    set((state) => ({
      nodosBloqueoBorrador: state.nodosBloqueoBorrador.slice(0, -1),
    })),
  quitarNodoBloqueoBorrador: (index) =>
    set((state) => ({
      // Trunca desde el nodo pulsado en adelante para no dejar nunca una diagonal intermedia
      nodosBloqueoBorrador: state.nodosBloqueoBorrador.slice(0, index),
    })),
  vaciarNodosBloqueoBorrador: () => set({ nodosBloqueoBorrador: [] }),
  limpiarBloqueoBorrador: () => set({ modoSeleccionMapa: null, nodosBloqueoBorrador: [] }),
  setSelectedVehicleId: (id) =>
    set((state) => ({
      selectedVehicleId: id,
      selectedWarehouseId: id ? null : state.selectedWarehouseId,
      selectedOrderId: id ? null : state.selectedOrderId,
      selectedRouteId: id ? null : state.selectedRouteId,
      rutaSeleccionada: id ? null : state.rutaSeleccionada,
      pedidoOrigenId: id === state.selectedVehicleId ? state.pedidoOrigenId : null,
    })),

  irAVehiculoDePedido: (vehicleId, orderId) =>
    set({ selectedVehicleId: vehicleId, selectedWarehouseId: null, selectedOrderId: null, selectedRouteId: null,
      rutaSeleccionada: null, pedidoOrigenId: orderId }),

  setSelectedWarehouseId: (id) =>
    set((state) => ({
      selectedWarehouseId: id,
      selectedVehicleId: id ? null : state.selectedVehicleId,
      selectedOrderId: id ? null : state.selectedOrderId,
      selectedRouteId: id ? null : state.selectedRouteId,
      rutaSeleccionada: id ? null : state.rutaSeleccionada,
    })),

  setSelectedOrderId: (id) =>
    set((state) => {
      // Con solo un tramo resaltado (pedido elegido dentro de un envío) se suelta la ruta.
      const sigueRuta = !id || (!state.rutaSeleccionada?.hasta && (state.rutaSeleccionada?.orderIds.includes(id) ?? false));
      return {
        selectedOrderId: id,
        selectedVehicleId: id ? null : state.selectedVehicleId,
        selectedWarehouseId: id ? null : state.selectedWarehouseId,
        selectedRouteId: sigueRuta ? state.selectedRouteId : null,
        rutaSeleccionada: sigueRuta ? state.rutaSeleccionada : null,
      };
    }),

  setSelectedRouteId: (id) =>
    set((state) => (id === state.selectedRouteId ? state : { selectedRouteId: id, rutaSeleccionada: id ? state.rutaSeleccionada : null })),

  setRutasDelPedido: (rutas) => set({ rutasDelPedido: rutas }),

  seleccionarRuta: (ruta) =>
    set((state) => ({
      selectedRouteId: ruta?.id ?? null,
      rutaSeleccionada: ruta,
      selectedVehicleId: ruta ? null : state.selectedVehicleId,
      selectedWarehouseId: ruta ? null : state.selectedWarehouseId,
      // El pedido elegido se conserva si es de la ruta (se ve su ficha dentro de ella).
      selectedOrderId: ruta && state.selectedOrderId && !ruta.orderIds.includes(state.selectedOrderId)
        ? null
        : state.selectedOrderId,
    })),

  toggleLayer: (layer) =>
    set((state) => ({
      activeLayers: {
        ...state.activeLayers,
        [layer]: !state.activeLayers[layer],
      },
    })),

  setLayer: (layer, active) =>
    set((state) => ({
      activeLayers: {
        ...state.activeLayers,
        [layer]: active,
      },
    })),

  alternarFiltro: (grupo, valor) =>
    set((state) => {
      const actuales = state.filtros[grupo];
      const valores = actuales.includes(valor) ? actuales.filter((v) => v !== valor) : [...actuales, valor];
      return { filtros: { ...state.filtros, [grupo]: valores } };
    }),

  limpiarFiltros: () =>
    set((state) => ({
      filtros: FILTROS_VACIOS,
      activeLayers: { ...state.activeLayers, projectedRoutes: true, blockedStreets: true, orderPins: true, vehicles: true, warehouses: true },
    })),

  abrirPanel: (pestana) => set({ solicitudPanel: pestana }),
  limpiarSolicitudPanel: () => set({ solicitudPanel: null }),

  centrarEn: (x, y) =>
    set((state) => ({ solicitudCentrado: { x, y, n: (state.solicitudCentrado?.n ?? 0) + 1 } })),

  updateRealtimePosition: (vehicleId, position) =>
    set((state) => ({
      realtimePositions: {
        ...state.realtimePositions,
        [vehicleId]: position,
      },
    })),

  updateBatchPositions: (positions) =>
    set((state) => ({
      realtimePositions: {
        ...state.realtimePositions,
        ...positions,
      },
    })),

  setZoomLevel: (zoomOrUpdater) =>
    set((state) => ({
      zoomLevel:
        typeof zoomOrUpdater === 'function' ? zoomOrUpdater(state.zoomLevel) : zoomOrUpdater,
    })),

  setPanOffset: (offsetOrUpdater) =>
    set((state) => ({
      panOffset:
        typeof offsetOrUpdater === 'function'
          ? offsetOrUpdater(state.panOffset)
          : offsetOrUpdater,
    })),

  resetMapTransform: () => set({ zoomLevel: 1, panOffset: { x: 0, y: 0 } }),
}));
