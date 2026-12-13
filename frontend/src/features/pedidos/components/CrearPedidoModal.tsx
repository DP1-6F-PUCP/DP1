import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { MapPin, PackagePlus, Upload, X } from 'lucide-react';
import { escenariosApi } from '../../../services/escenariosApi';
import { archivosApi } from '../../../services/archivosApi';
import { configuracionApi } from '../../../services/configuracionApi';
import { useScenarioStore } from '../../../store/scenarioStore';
import { useMapStore } from '../../../store/mapStore';
import { SubidaArchivoModalPanel } from '../../archivos/components/SubidaArchivoModalPanel';
import { construirArchivoPedidoManual } from '../../archivos/utils/generarArchivoManual';

interface Props {
  abierto: boolean;
  onCerrar: () => void;
  modo?: 'vivo' | 'programar';
  permitirArchivo?: boolean;
  permitirMapa?: boolean;
  onProgramado?: (mensaje: string) => void;
}

const PLAZOS_ENTREGA = [
  { horas: 4, etiqueta: '4 h', tipo: 'Priorizada' },
  { horas: 8, etiqueta: '8 h', tipo: 'Priorizada' },
  { horas: 12, etiqueta: '12 h', tipo: 'Priorizada' },
  { horas: 18, etiqueta: '18 h', tipo: 'Priorizada' },
  { horas: 36, etiqueta: '36 h', tipo: 'Regular' },
] as const;

type PlazoHoras = (typeof PLAZOS_ENTREGA)[number]['horas'];

const fechaLocalHoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const horaLocalAhora = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const CrearPedidoModal: React.FC<Props> = ({
  abierto,
  onCerrar,
  modo = 'vivo',
  permitirArchivo = modo === 'vivo',
  permitirMapa = modo === 'vivo',
  onProgramado,
}) => {
  const esProgramar = modo === 'programar';
  const ejecucion = useScenarioStore((s) => s.ejecucion);
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const { data: config } = useQuery({
    queryKey: ['configuracion'],
    queryFn: ({ signal }) => configuracionApi.getConfiguracion(signal),
    enabled: abierto,
    staleTime: 60_000,
  });
  const maxX = config?.ciudad?.ancho ?? 70;
  const maxY = config?.ciudad?.alto ?? 50;

  const modoSeleccionMapa = useMapStore((s) => s.modoSeleccionMapa);
  const puntoSeleccionadoMapa = useMapStore((s) => s.puntoSeleccionadoMapa);
  const iniciarSeleccionMapa = useMapStore((s) => s.iniciarSeleccionMapa);
  const limpiarPuntoMapa = useMapStore((s) => s.limpiarPuntoMapa);

  const [idCliente, setIdCliente] = useState('CLI-001');
  const [posX, setPosX] = useState('10');
  const [posY, setPosY] = useState('10');
  const [cantidadSolicitada, setCantidadSolicitada] = useState('1');
  const [horasLimite, setHorasLimite] = useState<PlazoHoras>(36);
  const [fechaIngreso, setFechaIngreso] = useState(fechaLocalHoy);
  const [horaIngreso, setHoraIngreso] = useState(horaLocalAhora);
  const [pestana, setPestana] = useState<'manual' | 'archivo'>('manual');
  const [errorLocal, setErrorLocal] = useState<string | null>(null);

  const eligiendoEnMapa = abierto && permitirMapa && modoSeleccionMapa === 'pedido';

  useEffect(() => {
    if (!abierto) {
      if (useMapStore.getState().modoSeleccionMapa === 'pedido') {
        limpiarPuntoMapa();
      }
      setErrorLocal(null);
      setPestana('manual');
    } else if (esProgramar) {
      setFechaIngreso(fechaLocalHoy());
      setHoraIngreso(horaLocalAhora());
    }
  }, [abierto, esProgramar, limpiarPuntoMapa]);

  useEffect(() => {
    if (!abierto) return;
    const alTecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onCerrar();
      }
    };
    window.addEventListener('keydown', alTecla, true);
    return () => window.removeEventListener('keydown', alTecla, true);
  }, [abierto, onCerrar]);

  useEffect(() => {
    if (!eligiendoEnMapa || !puntoSeleccionadoMapa) return;
    setPosX(String(puntoSeleccionadoMapa.x));
    setPosY(String(puntoSeleccionadoMapa.y));
    limpiarPuntoMapa();
  }, [eligiendoEnMapa, puntoSeleccionadoMapa, limpiarPuntoMapa]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (esProgramar) {
        const archivo = construirArchivoPedidoManual({
          idCliente: idCliente.trim(),
          posX: Number(posX),
          posY: Number(posY),
          cantidadSolicitada: Number(cantidadSolicitada),
          horasLimite,
          fechaIngreso,
          horaIngreso,
        });
        return archivosApi.cargarPedidos(archivo);
      }
      if (!ejecucion) throw new Error('No hay una ejecución activa.');
      return escenariosApi.crearPedido(ejecucion.idEjecucion, {
        idCliente: idCliente.trim(),
        posX: Number(posX),
        posY: Number(posY),
        cantidadSolicitada: Number(cantidadSolicitada),
        horasLimite,
      });
    },
    onSuccess: () => {
      if (esProgramar) {
        void queryClient.invalidateQueries({ queryKey: ['archivos-cargados'] });
        onProgramado?.(`Pedido programado para ${fechaIngreso} ${horaIngreso || '00:00'} (${idCliente.trim()}).`);
      } else {
        void queryClient.invalidateQueries({ queryKey: ['pedidos'] });
        void queryClient.invalidateQueries({ queryKey: ['estado-operacion'] });
      }
      onCerrar();
    },
  });

  if (!abierto) return null;

  if (eligiendoEnMapa) {
    return (
      <div className="pointer-events-none fixed inset-x-0 top-16 z-[2200] flex justify-center px-4">
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-cyan-500/60 bg-slate-900/95 px-4 py-2.5 text-sm text-white shadow-xl backdrop-blur">
          <MapPin className="h-4 w-4 text-cyan-400" aria-hidden />
          <span>Haz clic en el mapa para seleccionar el destino del pedido</span>
          <button
            type="button"
            onClick={() => limpiarPuntoMapa()}
            className="rounded-lg border border-slate-600 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorLocal(null);
    const x = Number(posX);
    const y = Number(posY);
    const cant = Number(cantidadSolicitada);

    if (!idCliente.trim()) {
      setErrorLocal('El identificador del cliente es obligatorio.');
      return;
    }
    if (!Number.isInteger(x) || x < 0 || x > maxX || !Number.isInteger(y) || y < 0 || y > maxY) {
      setErrorLocal(`Las coordenadas deben ser enteros entre (0, 0) y (${maxX}, ${maxY}).`);
      return;
    }
    if (!Number.isInteger(cant) || cant < 1) {
      setErrorLocal('La cantidad solicitada debe ser al menos 1.');
      return;
    }
    mutation.mutate();
  };

  const campo =
    'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100';
  const errorMensaje = errorLocal || (mutation.error instanceof Error ? mutation.error.message : null);

  return (
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/60 px-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-crear-pedido"
      onClick={(e) => {
        if (e.target === e.currentTarget && !mutation.isPending) onCerrar();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <h2 id="titulo-crear-pedido" className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-white">
            <PackagePlus className="h-5 w-5 text-cyan-600 dark:text-cyan-400" aria-hidden />
            {esProgramar ? 'Programar pedido' : 'Crear pedido'}
          </h2>
          <button
            type="button"
            onClick={onCerrar}
            disabled={mutation.isPending}
            aria-label="Cerrar"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {permitirArchivo && (
          <div role="tablist" aria-label="Modo de registro de pedido" className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/80">
            <button
              type="button"
              role="tab"
              aria-selected={pestana === 'manual'}
              onClick={() => setPestana('manual')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                pestana === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <PackagePlus className="h-3.5 w-3.5" aria-hidden />
              Manual
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={pestana === 'archivo'}
              onClick={() => setPestana('archivo')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                pestana === 'archivo'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden />
              Subir archivo
            </button>
          </div>
        )}

        {pestana === 'archivo' && permitirArchivo ? (
          <div className="mt-4 space-y-4">
            <SubidaArchivoModalPanel categoria="orders" acento="cyan" />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onCerrar}
                className="h-9 rounded-lg border border-slate-300 px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cerrar
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={enviar} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="pedido-cliente" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                ID Cliente
              </label>
              <input
                id="pedido-cliente"
                type="text"
                value={idCliente}
                onChange={(e) => setIdCliente(e.target.value)}
                placeholder="CLI-001"
                className={campo}
              />
            </div>
            <div>
              <label htmlFor="pedido-cantidad" className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Cantidad (paquetes)
              </label>
              <input
                id="pedido-cantidad"
                type="number"
                min={1}
                step={1}
                value={cantidadSolicitada}
                onChange={(e) => setCantidadSolicitada(e.target.value)}
                className={campo}
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Destino (0–{maxX}, 0–{maxY})
              </span>
              {permitirMapa && (
                <button
                  type="button"
                  onClick={() => {
                    if (pathname !== '/') navigate('/');
                    iniciarSeleccionMapa('pedido');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-cyan-700 hover:text-cyan-600 dark:text-cyan-400 dark:hover:text-cyan-300"
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  Elegir en el mapa
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="sr-only">Coordenada X</span>
                <input
                  type="number"
                  min={0}
                  max={maxX}
                  step={1}
                  value={posX}
                  onChange={(e) => setPosX(e.target.value)}
                  placeholder="X"
                  className={campo}
                />
              </label>
              <label className="block">
                <span className="sr-only">Coordenada Y</span>
                <input
                  type="number"
                  min={0}
                  max={maxY}
                  step={1}
                  value={posY}
                  onChange={(e) => setPosY(e.target.value)}
                  placeholder="Y"
                  className={campo}
                />
              </label>
            </div>
          </div>

          <fieldset>
            <legend className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Plazo de entrega comprometido
            </legend>
            <div role="radiogroup" className="grid grid-cols-5 gap-1.5">
              {PLAZOS_ENTREGA.map(({ horas, etiqueta, tipo }) => {
                const seleccionado = horasLimite === horas;
                return (
                  <button
                    key={horas}
                    type="button"
                    role="radio"
                    aria-checked={seleccionado}
                    onClick={() => setHorasLimite(horas)}
                    className={`flex flex-col items-center rounded-lg border px-2 py-2 text-center transition ${
                      seleccionado
                        ? 'border-cyan-600 bg-cyan-50 text-cyan-900 dark:border-cyan-500 dark:bg-cyan-500/15 dark:text-cyan-200'
                        : 'border-slate-200 text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 dark:hover:border-slate-500'
                    }`}
                  >
                    <span className="font-mono-code text-sm font-semibold">{etiqueta}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">{tipo}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {esProgramar && (
            <div>
              <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Fecha y hora de ingreso programada
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="date"
                  min="2026-01-01"
                  max="2028-12-31"
                  value={fechaIngreso}
                  onChange={(e) => setFechaIngreso(e.target.value)}
                  aria-label="Fecha de ingreso"
                  className={campo}
                />
                <input
                  type="time"
                  value={horaIngreso}
                  onChange={(e) => setHoraIngreso(e.target.value)}
                  aria-label="Hora de ingreso"
                  className={campo}
                />
              </div>
            </div>
          )}

          {errorMensaje && (
            <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {errorMensaje}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onCerrar}
              disabled={mutation.isPending}
              className="h-9 rounded-lg border border-slate-300 px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="h-9 rounded-lg bg-cyan-600 px-4 text-sm font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              {mutation.isPending ? (esProgramar ? 'Programando…' : 'Creando…') : (esProgramar ? 'Programar pedido' : 'Crear pedido')}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};
