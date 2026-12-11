import assert from 'node:assert/strict';
import { caminoHasta, construirEnvios, crearRutaRecorrida, estilosDeRutas } from '../src/utils/envios';

const ruta = (idRuta: string, vehiculoId: string, estado: string, secuenciaEntrega: string[], horaSalida = '2026-12-10T10:00:00') =>
  ({ idRuta, vehiculoId, estado, secuenciaEntrega, horaSalida, geometria: [], vigente: true }) as any;
const pedido = (id: string, status = 'on_time') => ({ id, status, destination: { x: 0, y: 0 } }) as any;

// Pedido repartido en tres unidades: ninguna ruta en curso se da por recorrida.
const repartido = [ruta('R1', 'TA01', 'EN_EJECUCION', ['A']), ruta('R2', 'TA02', 'EN_EJECUCION', ['A']), ruta('R3', 'TA03', 'EN_EJECUCION', ['A'])];
let recorrida = crearRutaRecorrida(repartido, [pedido('A')]);
assert.deepEqual(repartido.map(recorrida), [false, false, false]);
recorrida = crearRutaRecorrida(repartido, [pedido('A', 'delivered')]);
assert.deepEqual(repartido.map(recorrida), [true, true, true]);

// Una unidad ya dejó su parte: solo su ruta terminó.
const unaTermino = [ruta('R1', 'TA01', 'FINALIZADA', ['A']), repartido[1]];
recorrida = crearRutaRecorrida(unaTermino, [pedido('A')]);
assert.deepEqual(unaTermino.map(recorrida), [true, false]);

// FINALIZADA antes de que el mapa muestre la última entrega: sigue en curso. Reemplazada: recorrida.
const otras = [ruta('R1', 'TA01', 'FINALIZADA', ['A']), ruta('R2', 'TA02', 'REEMPLAZADA', ['B']), ruta('R3', 'TA03', 'PLANIFICADA', ['B'])];
recorrida = crearRutaRecorrida(otras, [pedido('A'), pedido('B')]);
assert.deepEqual(otras.map(recorrida), [false, true, false]);

// Lista de envíos: sin rutas vacías ni reemplazadas, y en orden en curso, por salir, terminado.
const rutas = [
  ruta('T', 'TM01', 'FINALIZADA', ['C', 'VIEJO']),
  ruta('P', 'TM02', 'PLANIFICADA', ['D']),
  ruta('E1', 'TA01', 'EN_EJECUCION', ['A', 'C', 'B'], '2026-12-10T11:00:00'),
  ruta('E2', 'TA02', 'EN_EJECUCION', ['A'], '2026-12-10T12:00:00'),
  ruta('V', 'TB01', 'PLANIFICADA', []),
  ruta('X', 'TA03', 'REEMPLAZADA', ['B']),
];
const orders = [pedido('A'), pedido('B'), pedido('C', 'delivered'), pedido('D')];
const envios = construirEnvios(rutas, orders, [{ id: 'TA01', code: 'TA01' } as any], crearRutaRecorrida(rutas, orders));
assert.deepEqual(envios.map((e) => [e.id, e.estado]), [['E2', 'en_curso'], ['E1', 'en_curso'], ['P', 'por_salir'], ['T', 'terminado']]);
const e1 = envios[1];
assert.equal(e1.vehiculo?.id, 'TA01');
assert.deepEqual(e1.paradas.map((p) => [p.id, p.repartido]), [['A', true], ['C', true], ['B', false]]);
assert.equal(e1.entregados, 1);
assert.equal(envios[3].entregados, 2); // VIEJO ya no está en memoria: entregado

// Tramo hasta una parada, aunque el camino pase dos veces por el mismo punto.
const camino = [[0, 0], [1, 0], [2, 0], [1, 0], [1, 1]].map(([x, y]) => ({ x, y }));
assert.equal(caminoHasta(camino, [{ x: 1, y: 0 }]).length, 2);
assert.equal(caminoHasta(camino, [{ x: 2, y: 0 }, { x: 1, y: 0 }]).length, 4);
assert.equal(caminoHasta(camino, [{ x: 9, y: 9 }, { x: 2, y: 0 }]).length, 3); // parada anterior al inicio del camino
assert.deepEqual(caminoHasta(camino, [{ x: 9, y: 9 }]), []);

// Una sola ruta no se desplaza; varias quedan en carriles centrados, con colores distintos y un ancho tope.
assert.equal(estilosDeRutas(['R1']).get('R1')?.desfase, 0);
const tres = [...estilosDeRutas(['R1', 'R2', 'R3']).values()];
assert.deepEqual(tres.map((e) => e.desfase), [-7, 0, 7]);
assert.equal(new Set(tres.map((e) => e.color)).size, 3);
const muchas = [...estilosDeRutas(Array.from({ length: 20 }, (_, i) => `R${i}`)).values()];
assert.ok(Math.abs(muchas[19].desfase - muchas[0].desfase - 42) < 1e-9);

console.log('OK: envíos por salida, rutas recorridas con pedidos repartidos, tramo por pedido y carriles.');
