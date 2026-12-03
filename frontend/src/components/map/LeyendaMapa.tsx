import React from 'react';
import type { BreakdownType } from '../../types';
import { WAREHOUSE_STOCK_COLORS } from '../../utils/warehouseStock';
import { HEX_AVERIA_TIPO } from '../../utils/vehicleBreakdown';
import { SEMAFORO_CARGA } from '../../utils/filtrosMapa';

/*
 * Colores y símbolos de lo que se dibuja en el mapa (tomados de LeafletManhattanMap y de
 * warehouseStock: si cambian allá, hay que actualizarlos aquí). Los usa el panel de filtros
 * (PanelFiltrosMapa) y las listas del panel de detalle.
 */
// Semáforo de capacidad del vehículo (color del ícono en el mapa, ver SEMAFORO_CARGA): las barras
// dicen cuánto lleva y el color, cuánta capacidad le queda (verde libre, rojo lleno).
export const CARGA = (['baja', 'media', 'alta'] as const).map((valor, i) => ({
  valor, barras: i + 1, hex: SEMAFORO_CARGA[valor].hex, label: SEMAFORO_CARGA[valor].label,
}));
export const GRIS_ALMACEN = '#6B7280';
// Descripción de cada tipo para la ayuda al pasar el mouse (mismas reglas que
// utils/vehicleBreakdown.BREAKDOWN_LEVEL_CONFIGS, en versión corta).
export const AVERIAS: Array<{
  tipo: BreakdownType;
  valor: string;
  hex: string;
  label: string;
  titulo: string;
  lineas: string[];
}> = [
  {
    tipo: 1, valor: 'averia1', hex: HEX_AVERIA_TIPO[1], label: 'Tipo 1', titulo: 'Avería tipo 1 · menor',
    lineas: ['Se repara en el lugar: 2 h detenido', 'Luego sigue con su ruta'],
  },
  {
    tipo: 2, valor: 'averia2', hex: HEX_AVERIA_TIPO[2], label: 'Tipo 2', titulo: 'Avería tipo 2 · intermedia',
    lineas: ['Hasta 4 h en el lugar; luego pasa al almacén central',
      'Vuelve al final del siguiente turno'],
  },
  {
    tipo: 3, valor: 'averia3', hex: HEX_AVERIA_TIPO[3], label: 'Tipo 3', titulo: 'Avería tipo 3 · mayor',
    lineas: ['4 h en el lugar; luego pasa al almacén central',
      'Fuera de servicio al menos 2 días'],
  },
];
export const PEDIDOS = [
  { valor: 'on_time', hex: '#10B981', label: 'A tiempo' },
  { valor: 'at_risk', hex: '#F59E0B', label: 'En riesgo' },
  { valor: 'delayed', hex: '#F43F5E', label: 'Retrasado' },
  { valor: 'collapsed', hex: '#991B1B', label: 'Colapsado' },
];
export const ALMACENES = (['high', 'medium', 'low', 'empty'] as const).map((nivel) => ({ valor: nivel, ...WAREHOUSE_STOCK_COLORS[nivel] }));

export const Punto: React.FC<{ hex: string }> = ({ hex }) => (
  <span className="block h-3 w-3 rounded-[3px]" style={{ backgroundColor: hex }} />
);

/** Nivel de carga como 3 barras ascendentes (las llenas = cuánto lleva), con el color del semáforo. */
export const NivelCarga: React.FC<{ barras: number; hex: string }> = ({ barras, hex }) => (
  <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden>
    {[0, 1, 2].map((i) => (
      <rect key={i} x={1 + i * 4.5} y={8 - i * 3} width="3" height={4 + i * 3} rx="0.8"
        fill={i < barras ? hex : 'none'} stroke={hex} strokeWidth="0.8" />
    ))}
  </svg>
);

export const contar = <T,>(lista: T[], clave: (x: T) => string): Record<string, number> => {
  const c: Record<string, number> = {};
  for (const x of lista) { const k = clave(x); c[k] = (c[k] ?? 0) + 1; }
  return c;
};
