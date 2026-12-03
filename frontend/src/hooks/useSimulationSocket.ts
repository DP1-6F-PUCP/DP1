import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { simulationSocket } from '../services/simulationSocket';
import { ingerirLote, ponerseAlDia } from '../services/ingestaLotes';
import { useScenarioStore } from '../store/scenarioStore';
import { simulationEngine } from '../engine/simulationEngine';
import { parseBackendSimulatedTime } from '../utils/backendTime';

/** Sin socket, cada cuánto se piden los lotes nuevos (antes 3 s con la instantánea completa). */
const POLL_LOTES_SIN_SOCKET_MS = 1_000;

function contextoActual(id: string) {
  const store = useScenarioStore.getState();
  const estado = store.ejecucion?.estado;
  return {
    idEjecucion: id,
    sa: store.ejecucion?.sa,
    k: store.ejecucion?.k ?? 0,
    scenarioStartMs: store.scenarioStartMs(),
    avanzando: estado === 'EN_CURSO' || estado === 'INICIADA',
  };
}

/**
 * Suscribe una sola vez (en el layout raíz) al WS real. Cada lote empujado entra directo al motor
 * y en orden (ver services/ingestaLotes): si falta alguno se recupera por número de secuencia, y
 * los pedidos llegan como cambios que se mezclan con la caché, sin descargar la lista completa.
 * Al reconectar, y mientras el socket está caído, se piden los lotes nuevos cada segundo.
 */
export function useSimulationSocket() {
  const queryClient = useQueryClient();
  const ejecucion = useScenarioStore((s) => s.ejecucion);
  const transicion = useScenarioStore((s) => s.transicion);
  const id = ejecucion && ['INICIADA', 'EN_CURSO', 'PAUSADA'].includes(ejecucion.estado) ? ejecucion.idEjecucion : null;

  useEffect(() => {
    if (!id || transicion) return;
    simulationSocket.connect();
    const unsubscribe = simulationSocket.subscribe((tick) => {
      if (tick.servidorMs) simulationEngine.registrarHoraServidor(tick.servidorMs);
      const current = useScenarioStore.getState();
      if (current.transicion || current.ejecucion?.idEjecucion !== id) return;
      if (tick.event === 'LOTE_ACTUALIZADO') {
        if (tick.estado?.idEjecucion === id) void ingerirLote(queryClient, tick.estado, contextoActual(id));
        return;
      }
      const aviso = tick.aviso;
      if (!aviso || aviso.idEjecucion !== id) return;
      if (aviso.tipo === 'RELOJ' && aviso.reloj) {
        // Pausa o reanudación desde cualquier navegador: todos se detienen o siguen en la misma hora.
        simulationEngine.actualizarReloj(aviso.reloj);
        const ejecucion = current.ejecucion;
        const estado = aviso.reloj.corriendo ? 'EN_CURSO' : 'PAUSADA';
        if (ejecucion && ['EN_CURSO', 'PAUSADA'].includes(ejecucion.estado) && ejecucion.estado !== estado) {
          current.setEjecucion({ ...ejecucion, estado });
        }
      } else if (aviso.tipo === 'AVERIA' && aviso.idUnidad && aviso.instante) {
        simulationEngine.congelarVehiculo(aviso.idUnidad, parseBackendSimulatedTime(aviso.instante));
      }
    });
    // Al (re)conectar se recupera lo publicado mientras no había socket.
    const unsubscribeEstado = simulationSocket.subscribeEstado(() => {
      if (simulationSocket.isConectado()) void ponerseAlDia(queryClient, contextoActual(id)).catch(() => undefined);
    });
    const respaldo = setInterval(() => {
      if (!simulationSocket.isConectado() && !useScenarioStore.getState().transicion) {
        void ponerseAlDia(queryClient, contextoActual(id)).catch(() => undefined);
      }
    }, POLL_LOTES_SIN_SOCKET_MS);
    void ponerseAlDia(queryClient, contextoActual(id)).catch(() => undefined);

    return () => {
      unsubscribe();
      unsubscribeEstado();
      clearInterval(respaldo);
      simulationSocket.disconnect();
    };
  }, [queryClient, id, transicion]);
}

/** true mientras el WebSocket de simulacion esta abierto. */
export function useSocketConectado(): boolean {
  return useSyncExternalStore(simulationSocket.subscribeEstado, simulationSocket.isConectado);
}
