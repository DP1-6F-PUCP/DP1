import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { Ban, Check, MapPin, Plus, RotateCcw, Trash2, Undo2, Upload, X } from 'lucide-react';
import { escenariosApi } from '../../../services/escenariosApi';
import { archivosApi } from '../../../services/archivosApi';
import { configuracionApi } from '../../../services/configuracionApi';
import { useScenarioStore } from '../../../store/scenarioStore';
import { useMapStore } from '../../../store/mapStore';
import { simulationEngine } from '../../../engine/simulationEngine';
import { SubidaArchivoModalPanel } from '../../archivos/components/SubidaArchivoModalPanel';
import { construirArchivoBloqueoManual } from '../../archivos/utils/generarArchivoManual';

interface Props {
  abierto: boolean;
  onCerrar: () => void;
  modo?: 'vivo' | 'programar';
  permitirArchivo?: boolean;
  permitirMapa?: boolean;
  onProgramado?: (mensaje: string) => void;
}

interface NodoForm {
  x: string;
  y: string;
}

const fechaSimuladaDeMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const horaSimuladaDeMs = (ms: number) => new Date(ms).toISOString().slice(11, 16);

const ahoraSimuladoMs = () => {
  const simMs = simulationEngine.getSnapshotNow().nowSimMs;
  if (simMs != null && Number.isFinite(simMs)) return simMs;
  // Fallback si aún no llegó el primer snapshot: hora local expresada en el formato naive-UTC del backend
  return Date.now() - new Date().getTimezoneOffset() * 60_000;
};

export const CrearBloqueoModal: React.FC<Props> = ({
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
  const nodosBloqueoBorrador = useMapStore((s) => s.nodosBloqueoBorrador);
  const iniciarSeleccionBloqueo = useMapStore((s) => s.iniciarSeleccionBloqueo);
  const deshacerNodoBloqueoBorrador = useMapStore((s) => s.deshacerNodoBloqueoBorrador);
  const vaciarNodosBloqueoBorrador = useMapStore((s) => s.vaciarNodosBloqueoBorrador);
  const limpiarBloqueoBorrador = useMapStore((s) => s.limpiarBloqueoBorrador);

  const [nodos, setNodos] = useState<NodoForm[]>([]);
  const [programarInicio, setProgramarInicio] = useState(false);
  const [fechaInicio, setFechaInicio] = useState(() => fechaSimuladaDeMs(ahoraSimuladoMs()));
  const [horaInicio, setHoraInicio] = useState(() => horaSimuladaDeMs(ahoraSimuladoMs()));
  const [fechaFin, setFechaFin] = useState(() => fechaSimuladaDeMs(ahoraSimuladoMs() + 2 * 3_600_000));
  const [horaFin, setHoraFin] = useState(() => horaSimuladaDeMs(ahoraSimuladoMs() + 2 * 3_600_000));
  const [pestana, setPestana] = useState<'manual' | 'archivo'>('manual');
  const [errorLocal, setErrorLocal] = useState<string | null>(null);

  const eligiendoEnMapa = abierto && permitirMapa && modoSeleccionMapa === 'bloqueo';

  useEffect(() => {
    if (!abierto) {
      if (useMapStore.getState().modoSeleccionMapa === 'bloqueo') {
        limpiarBloqueoBorrador();
      }
      setErrorLocal(null);
      setPestana('manual');
      return;
    }
    const baseMs = ahoraSimuladoMs();
    const finMs = baseMs + 2 * 3_600_000;
    setFechaInicio(fechaSimuladaDeMs(baseMs));
    setHoraInicio(horaSimuladaDeMs(baseMs));
    setFechaFin(fechaSimuladaDeMs(finMs));
    setHoraFin(horaSimuladaDeMs(finMs));
    if (esProgramar) {
      setNodos((prev) => (prev.length >= 2 ? prev : [{ x: '10', y: '10' }, { x: '20', y: '10' }]));
    }
  }, [abierto, esProgramar, limpiarBloqueoBorrador]);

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

  const mutation = useMutation({
    mutationFn: async () => {
      const nodosParsed = nodos.map((n) => ({ x: Number(n.x), y: Number(n.y) }));
      if (esProgramar) {
        const archivo = construirArchivoBloqueoManual({
          nodos: nodosParsed,
          fechaInicio,
          horaInicio,
          fechaFin,
          horaFin,
        });
        return archivosApi.cargarBloqueos(archivo);
      }
      if (!ejecucion) throw new Error('No hay una ejecución activa.');
      const inicioIso = programarInicio ? `${fechaInicio}T${horaInicio || '00:00'}:00Z` : undefined;
      const finIso = `${fechaFin}T${horaFin || '00:00'}:00Z`;
      return escenariosApi.crearBloqueo(ejecucion.idEjecucion, {
        nodos: nodosParsed,
        fechaInicio: inicioIso,
        fechaFin: finIso,
      });
    },
    onSuccess: () => {
      if (esProgramar) {
        void queryClient.invalidateQueries({ queryKey: ['archivos-cargados'] });
        onProgramado?.(`Bloqueo vial programado (${fechaInicio} ${horaInicio || '00:00'} → ${fechaFin} ${horaFin || '00:00'}).`);
      } else {
        void queryClient.invalidateQueries({ queryKey: ['estado-operacion'] });
      }
      setNodos([]);
      onCerrar();
    },
  });

  if (!abierto) return null;

  const abrirSeleccionEnMapa = () => {
    if (pathname !== '/') navigate('/');
    const validos = nodos
      .map((n) => ({ x: Number(n.x), y: Number(n.y) }))
      .filter((n) => Number.isInteger(n.x) && n.x >= 0 && n.x <= maxX && Number.isInteger(n.y) && n.y >= 0 && n.y <= maxY);
    setErrorLocal(null);
    iniciarSeleccionBloqueo(validos);
  };

  const aceptarSeleccionEnMapa = () => {
    setNodos(nodosBloqueoBorrador.map((n) => ({ x: String(n.x), y: String(n.y) })));
    limpiarBloqueoBorrador();
  };

  if (eligiendoEnMapa) {
    const tramos = Math.max(0, nodosBloqueoBorrador.length - 1);
    return (
      <div className="pointer-events-none fixed inset-x-0 top-16 z-[2200] flex justify-center px-4">
        <div className="pointer-events-auto flex max-w-3xl flex-wrap items-center gap-2.5 rounded-xl border border-amber-500/60 bg-slate-900/95 px-4 py-2.5 text-sm text-white shadow-xl backdrop-blur">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-amber-400" aria-hidden />
            <span>
              {nodosBloqueoBorrador.length === 0
                ? 'Haz clic en el mapa para fijar la esquina inicial del bloqueo'
                : 'Haz clic para añadir el siguiente tramo recto (se ajusta en H/V automáticamente)'}
            </span>
          </div>

          {nodosBloqueoBorrador.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 text-xs text-amber-200">
              {nodosBloqueoBorrador.map((n, idx) => (
                <React.Fragment key={`${n.x}-${n.y}-${idx}`}>
                  {idx > 0 && <span className="text-slate-500" aria-hidden>→</span>}
                  <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono-code">
                    ({n.x}, {n.y})
                  </span>
                </React.Fragment>
              ))}
            </div>
          )}

          <div className="ml-auto flex items-center gap-1.5">
            {nodosBloqueoBorrador.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={deshacerNodoBloqueoBorrador}
                  title="Quitar el último punto"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-600 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden />
                  Deshacer
                </button>
                <button
                  type="button"
                  onClick={vaciarNodosBloqueoBorrador}
                  title="Borrar todos los puntos"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-600 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                  Limpiar
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => limpiarBloqueoBorrador()}
              className="rounded-lg border border-slate-600 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={nodosBloqueoBorrador.length < 2}
              onClick={aceptarSeleccionEnMapa}
              title={nodosBloqueoBorrador.length < 2 ? 'Selecciona al menos 2 esquinas (1 tramo)' : undefined}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" aria-hidden />
              Aceptar ({tramos} {tramos === 1 ? 'tramo' : 'tramos'})
            </button>
          </div>
        </div>
      </div>
    );
  }

  const agregarNodoManual = () => {
    setNodos((prev) => {
      if (prev.length === 0) {
        return [
          { x: '10', y: '10' },
          { x: '20', y: '10' },
        ];
      }
      const ult = prev[prev.length - 1];
      const ux = Number(ult.x);
      const uy = Number(ult.y);
      const nuevoX = Number.isInteger(ux) ? Math.min(maxX, ux + 5) : 10;
      const nuevoY = Number.isInteger(uy) ? uy : 10;
      return [...prev, { x: String(nuevoX === ux ? Math.max(0, ux - 5) : nuevoX), y: String(nuevoY) }];
    });
  };

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorLocal(null);
    if (nodos.length < 2) {
      setErrorLocal('Selecciona al menos un tramo (2 esquinas) en el mapa o añade nodos manualmente.');
      return;
    }
    const parsed = nodos.map((n) => ({ x: Number(n.x), y: Number(n.y) }));
    for (const n of parsed) {
      if (!Number.isInteger(n.x) || n.x < 0 || n.x > maxX || !Number.isInteger(n.y) || n.y < 0 || n.y > maxY) {
        setErrorLocal(`Todos los nodos deben estar entre (0, 0) y (${maxX}, ${maxY}).`);
        return;
      }
    }
    const primero = parsed[0];
    const ultimo = parsed[parsed.length - 1];
    if (primero.x === ultimo.x && primero.y === ultimo.y) {
      setErrorLocal('El bloqueo debe ser una polilínea abierta (primer y último nodo distintos).');
      return;
    }
    for (let i = 0; i < parsed.length - 1; i++) {
      const a = parsed[i];
      const b = parsed[i + 1];
      if ((a.x === b.x && a.y === b.y) || (a.x !== b.x && a.y !== b.y)) {
        setErrorLocal(`El tramo ${i + 1}→${i + 2} debe ser recto (misma X o misma Y) y no nulo.`);
        return;
      }
    }
    if (!fechaFin) {
      setErrorLocal('Indica la fecha de fin del bloqueo.');
      return;
    }
    mutation.mutate();
  };

  const campo =
    'h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100';
  const errorMensaje = errorLocal || (mutation.error instanceof Error ? mutation.error.message : null);

  return (
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/60 px-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-crear-bloqueo"
      onClick={(e) => {
        if (e.target === e.currentTarget && !mutation.isPending) onCerrar();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <h2 id="titulo-crear-bloqueo" className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-white">
            <Ban className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden />
            {esProgramar ? 'Programar bloqueo vial' : 'Crear bloqueo vial'}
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
          <div role="tablist" aria-label="Modo de registro de bloqueo" className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/80">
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
              <Ban className="h-3.5 w-3.5" aria-hidden />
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
            <SubidaArchivoModalPanel categoria="blockages" acento="amber" />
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
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Tramos bloqueados (0–{maxX}, 0–{maxY})
              </span>
              <div className="flex items-center gap-2">
                {nodos.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNodos([])}
                    className="text-xs text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
                  >
                    Limpiar
                  </button>
                )}
                <button
                  type="button"
                  onClick={agregarNodoManual}
                  className="inline-flex items-center gap-1 text-xs font-medium text-cyan-700 hover:text-cyan-600 dark:text-cyan-400"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  {nodos.length === 0 ? 'Ingresar manual' : 'Esquina'}
                </button>
              </div>
            </div>

            {permitirMapa && (
              <button
                type="button"
                onClick={abrirSeleccionEnMapa}
                className="mb-2.5 flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-amber-500/60 bg-amber-500/10 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-500/20 dark:text-amber-300"
              >
                <MapPin className="h-4 w-4" aria-hidden />
                {nodos.length === 0 ? 'Dibujar tramos en el mapa' : `Editar tramos en el mapa (${Math.max(0, nodos.length - 1)} tramos)`}
              </button>
            )}

            {nodos.length > 0 && (
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {nodos.map((n, idx) => {
                  const prev = idx > 0 ? nodos[idx - 1] : null;
                  const diagonal =
                    prev !== null &&
                    Number(prev.x) !== Number(n.x) &&
                    Number(prev.y) !== Number(n.y);
                  return (
                    <div key={idx} className="space-y-1">
                      {prev && (
                        <div className={`pl-6 text-[11px] ${diagonal ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-400'}`}>
                          {diagonal
                            ? '⚠ Diagonal inválida (iguala X o Y con la esquina anterior)'
                            : Number(prev.x) === Number(n.x)
                              ? `↕ Vertical (${Math.abs(Number(n.y) - Number(prev.y))} km)`
                              : `↔ Horizontal (${Math.abs(Number(n.x) - Number(prev.x))} km)`}
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <span className="w-5 text-right font-mono-code text-xs text-slate-400">{idx + 1}.</span>
                        <input
                          type="number"
                          min={0}
                          max={maxX}
                          step={1}
                          value={n.x}
                          onChange={(e) => setNodos((prevList) => prevList.map((item, i) => (i === idx ? { ...item, x: e.target.value } : item)))}
                          aria-label={`Esquina ${idx + 1} X`}
                          className={campo}
                        />
                        <input
                          type="number"
                          min={0}
                          max={maxY}
                          step={1}
                          value={n.y}
                          onChange={(e) => setNodos((prevList) => prevList.map((item, i) => (i === idx ? { ...item, y: e.target.value } : item)))}
                          aria-label={`Esquina ${idx + 1} Y`}
                          className={campo}
                        />
                        <button
                          type="button"
                          onClick={() => setNodos((prevList) => prevList.filter((_, i) => i !== idx))}
                          aria-label={`Quitar esquina ${idx + 1}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {esProgramar ? (
            <div>
              <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Inicio del bloqueo
              </span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  min="2026-01-01"
                  max="2028-12-31"
                  value={fechaInicio}
                  onChange={(e) => setFechaInicio(e.target.value)}
                  aria-label="Fecha de inicio"
                  className={campo}
                />
                <input
                  type="time"
                  value={horaInicio}
                  onChange={(e) => setHoraInicio(e.target.value)}
                  aria-label="Hora de inicio"
                  className={campo}
                />
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/40">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={programarInicio}
                  onChange={(e) => setProgramarInicio(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                Programar inicio del bloqueo (si no, inicia ahora)
              </label>
              {programarInicio && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={fechaInicio}
                    onChange={(e) => setFechaInicio(e.target.value)}
                    aria-label="Fecha de inicio"
                    className={campo}
                  />
                  <input
                    type="time"
                    value={horaInicio}
                    onChange={(e) => setHoraInicio(e.target.value)}
                    aria-label="Hora de inicio"
                    className={campo}
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Fin del bloqueo
            </span>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={fechaFin}
                onChange={(e) => setFechaFin(e.target.value)}
                aria-label="Fecha de fin"
                className={campo}
              />
              <input
                type="time"
                value={horaFin}
                onChange={(e) => setHoraFin(e.target.value)}
                aria-label="Hora de fin"
                className={campo}
              />
            </div>
          </div>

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
              className="h-9 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
            >
              {mutation.isPending ? (esProgramar ? 'Programando…' : 'Creando…') : (esProgramar ? 'Programar bloqueo' : 'Crear bloqueo')}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};
