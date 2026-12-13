import assert from 'node:assert/strict';
import {
  construirArchivoBloqueoManual,
  construirArchivoPedidoManual,
} from '../src/features/archivos/utils/generarArchivoManual.ts';

async function run() {
  const pedido = construirArchivoPedidoManual({
    idCliente: 'CLI-99',
    posX: 15,
    posY: 22,
    cantidadSolicitada: 3,
    horasLimite: 8,
    fechaIngreso: '2026-12-12',
    horaIngreso: '14:35',
  });
  assert.equal(pedido.name, 'pedido-manual-202612-12d14h35m-CLI-99.txt');
  assert.equal(await pedido.text(), '12d14h35m:15,22,CLI-99,3,8\n');

  assert.throws(() =>
    construirArchivoPedidoManual({
      idCliente: 'CLI,BAD',
      posX: 10,
      posY: 10,
      cantidadSolicitada: 1,
      horasLimite: 4,
      fechaIngreso: '2026-12-12',
      horaIngreso: '10:00',
    }),
  );

  const bloqueo = construirArchivoBloqueoManual({
    nodos: [
      { x: 10, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: 18 },
    ],
    fechaInicio: '2026-12-31',
    horaInicio: '22:00',
    fechaFin: '2027-01-01',
    horaFin: '04:30',
  });
  assert.equal(bloqueo.name, 'bloqueo-manual-202612-31d22h00m.txt');
  assert.equal(await bloqueo.text(), '31d22h00m-01d04h30m:10,10,20,10,20,18\n');

  assert.throws(() =>
    construirArchivoBloqueoManual({
      nodos: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
      ],
      fechaInicio: '2026-12-12',
      horaInicio: '14:00',
      fechaFin: '2026-12-12',
      horaFin: '12:00',
    }),
  );

  assert.throws(() =>
    construirArchivoBloqueoManual({
      nodos: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
      ],
      fechaInicio: '2026-12-05',
      horaInicio: '10:00',
      fechaFin: '2027-01-10',
      horaFin: '10:00',
    }),
  );
}

await run();
