package com.paqrap.simulador;

import com.paqrap.dominio.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class CierreEjecucionTest {

    private ContextoProblema contextoVacio() {
        return new ContextoProblema(LocalDateTime.of(2026, 1, 1, 0, 0), List.of(), List.of(), List.of(),
                List.of(), List.of(), new Ciudad(70, 50, new Nodo(0, 0), 1, true),
                new ConfiguracionOperacion(8, 7, 1, 1, 1, 0, 0.5, 2));
    }

    @Test
    void detenerInterrumpePlanificadorEnCursoYFinalizaRapido(@TempDir Path logs) throws Exception {
        var entered = new CountDownLatch(1);
        var exitedByInterrupt = new AtomicBoolean(false);
        Planificador planner = c -> {
            entered.countDown();
            try {
                Thread.sleep(10_000);
            } catch (InterruptedException e) {
                exitedByInterrupt.set(true);
                Thread.currentThread().interrupt();
            }
            return List.of();
        };
        var runner = new OrquestadorOperacion(planner, new GestorLogSimulacion(logs.toString(), false),
                1f, 0.1f, 1f, 1f, contextoVacio(), null);
        var worker = Executors.newSingleThreadExecutor();
        try {
            runner.iniciarCicloPeriodico(TipoEscenario.CINCO_DIAS);
            assertTrue(entered.await(5, TimeUnit.SECONDS));

            long inicio = System.nanoTime();
            var closed = worker.submit(runner::detener);
            closed.get(2, TimeUnit.SECONDS);
            long duracionMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - inicio);

            assertTrue(exitedByInterrupt.get(), "El planificador debió recibir la interrupción");
            assertTrue(duracionMs < 2000, "detener() no debe esperar a que termine un lote de 10s (tardó " + duracionMs + "ms)");
            assertTrue(runner.fueLoteInterrumpido());
            assertEquals(EstadoEjecucion.FINALIZADA, runner.getEjecucionActual().getEstado());
        } finally {
            runner.detener();
            worker.shutdownNow();
        }
    }

    @Test
    void detenerGarantizaExclusionMutuaAntesDeNotificarCierre(@TempDir Path logs) throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var loteActivo = new AtomicBoolean(false);
        var loteActivoAlCerrar = new AtomicBoolean(false);

        Planificador planner = c -> {
            loteActivo.set(true);
            entered.countDown();
            try {
                if (!release.await(5, TimeUnit.SECONDS)) {
                    throw new IllegalStateException("No se liberó la prueba");
                }
            } catch (InterruptedException e) {
                // Simula un planificador que tarda brevemente en limpiar antes de salir del método
                try {
                    Thread.sleep(120);
                } catch (InterruptedException ignored) {
                }
                Thread.currentThread().interrupt();
            } finally {
                loteActivo.set(false);
            }
            return List.of();
        };
        var runner = new OrquestadorOperacion(planner, new GestorLogSimulacion(logs.toString(), false),
                1f, 0.1f, 1f, 1f, contextoVacio(), null);
        runner.setAlCerrarLote(() -> {
            if (runner.getEjecucionActual() != null && runner.getEjecucionActual().getFinReal() != null) {
                loteActivoAlCerrar.set(loteActivo.get());
            }
        });
        var worker = Executors.newSingleThreadExecutor();
        try {
            runner.iniciarCicloPeriodico(TipoEscenario.CINCO_DIAS);
            assertTrue(entered.await(5, TimeUnit.SECONDS));

            var closed = worker.submit(runner::detener);
            closed.get(5, TimeUnit.SECONDS);

            assertFalse(loteActivoAlCerrar.get(), "El cierre no debe ejecutarse mientras el lote sigue activo");
            assertEquals(EstadoEjecucion.FINALIZADA, runner.getEjecucionActual().getEstado());
        } finally {
            release.countDown();
            runner.detener();
            worker.shutdownNow();
        }
    }

    @Test
    void detenerEsIdempotenteAnteLlamadasConcurrentes(@TempDir Path logs) throws Exception {
        var entered = new CountDownLatch(1);
        var cierresNotificados = new AtomicInteger(0);
        Planificador planner = c -> {
            entered.countDown();
            try {
                Thread.sleep(5_000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return List.of();
        };
        var runner = new OrquestadorOperacion(planner, new GestorLogSimulacion(logs.toString(), false),
                1f, 0.1f, 1f, 1f, contextoVacio(), null);
        runner.setAlCerrarLote(() -> {
            if (runner.getEjecucionActual() != null && runner.getEjecucionActual().getFinReal() != null) {
                cierresNotificados.incrementAndGet();
            }
        });
        var pool = Executors.newFixedThreadPool(3);
        try {
            runner.iniciarCicloPeriodico(TipoEscenario.CINCO_DIAS);
            assertTrue(entered.await(5, TimeUnit.SECONDS));

            var f1 = pool.submit(runner::detenerSiActivo);
            var f2 = pool.submit(runner::detenerSiActivo);
            var f3 = pool.submit(runner::detenerSiActivo);

            int verdaderos = (f1.get(5, TimeUnit.SECONDS) ? 1 : 0)
                    + (f2.get(5, TimeUnit.SECONDS) ? 1 : 0)
                    + (f3.get(5, TimeUnit.SECONDS) ? 1 : 0);

            assertEquals(1, verdaderos, "Solo una llamada concurrente debe ejecutar el cierre");
            assertEquals(1, cierresNotificados.get(), "Solo debe notificarse un cierre de ejecución");
        } finally {
            runner.detener();
            pool.shutdownNow();
        }
    }
}
