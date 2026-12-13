export interface DatosPedidoManual {
  idCliente: string;
  posX: number;
  posY: number;
  cantidadSolicitada: number;
  horasLimite: number;
  /** Formato YYYY-MM-DD */
  fechaIngreso: string;
  /** Formato HH:mm */
  horaIngreso: string;
}

export interface DatosBloqueoManual {
  nodos: { x: number; y: number }[];
  /** Formato YYYY-MM-DD */
  fechaInicio: string;
  /** Formato HH:mm */
  horaInicio: string;
  /** Formato YYYY-MM-DD */
  fechaFin: string;
  /** Formato HH:mm */
  horaFin: string;
}

function parsearFechaHora(fecha: string, hora: string, etiqueta: string) {
  const mFecha = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha.trim());
  if (!mFecha) {
    throw new Error(`La fecha de ${etiqueta} es inválida.`);
  }
  const mHora = /^(\d{2}):(\d{2})$/.exec((hora || '00:00').trim());
  if (!mHora) {
    throw new Error(`La hora de ${etiqueta} es inválida.`);
  }
  const [, anio, mes, dia] = mFecha;
  const [, hh, mm] = mHora;
  const ms = Date.UTC(Number(anio), Number(mes) - 1, Number(dia), Number(hh), Number(mm));
  return { anio, mes, dia, hh, mm, yyyymm: `${anio}${mes}`, ms };
}

/**
 * Construye un archivo .txt compatible con {@code CargaArchivo} (formato {@code ##d##h##m:x,y,cliente,cant,horas})
 * cuyo nombre incluye {@code YYYYMM} para que el backend infiera el período exacto.
 */
export function construirArchivoPedidoManual(datos: DatosPedidoManual): File {
  const cliente = datos.idCliente.trim();
  if (!cliente) {
    throw new Error('El identificador del cliente es obligatorio.');
  }
  if (cliente.includes(',') || cliente.includes(':')) {
    throw new Error('El identificador del cliente no puede contener comas ni dos puntos.');
  }
  const f = parsearFechaHora(datos.fechaIngreso, datos.horaIngreso, 'ingreso');
  const linea = `${f.dia}d${f.hh}h${f.mm}m:${datos.posX},${datos.posY},${cliente},${datos.cantidadSolicitada},${datos.horasLimite}`;
  const clienteSeguro = cliente.replace(/[^A-Za-z0-9_-]/g, '_');
  const nombreArchivo = `pedido-manual-${f.yyyymm}-${f.dia}d${f.hh}h${f.mm}m-${clienteSeguro}.txt`;
  return new File([`${linea}\n`], nombreArchivo, { type: 'text/plain;charset=utf-8' });
}

/**
 * Construye un archivo .txt compatible con {@code CargaArchivo} (formato {@code ##d##h##m-##d##h##m:x1,y1,x2,y2,...})
 * cuyo nombre incluye {@code YYYYMM} del inicio para que el backend infiera el período exacto.
 */
export function construirArchivoBloqueoManual(datos: DatosBloqueoManual): File {
  if (datos.nodos.length < 2) {
    throw new Error('El bloqueo debe tener al menos 2 esquinas.');
  }
  const ini = parsearFechaHora(datos.fechaInicio, datos.horaInicio, 'inicio');
  const fin = parsearFechaHora(datos.fechaFin, datos.horaFin, 'fin');
  if (fin.ms <= ini.ms) {
    throw new Error('La fecha y hora de fin debe ser posterior al inicio.');
  }
  const diffMeses = (Number(fin.anio) - Number(ini.anio)) * 12 + (Number(fin.mes) - Number(ini.mes));
  if (diffMeses < 0 || diffMeses > 1 || (diffMeses === 1 && Number(fin.dia) >= Number(ini.dia))) {
    throw new Error('Un bloqueo programado por archivo debe iniciar y terminar dentro del mismo mes o cruzar como máximo al mes siguiente.');
  }
  const coords = datos.nodos.map((n) => `${n.x},${n.y}`).join(',');
  const linea = `${ini.dia}d${ini.hh}h${ini.mm}m-${fin.dia}d${fin.hh}h${fin.mm}m:${coords}`;
  const nombreArchivo = `bloqueo-manual-${ini.yyyymm}-${ini.dia}d${ini.hh}h${ini.mm}m.txt`;
  return new File([`${linea}\n`], nombreArchivo, { type: 'text/plain;charset=utf-8' });
}
