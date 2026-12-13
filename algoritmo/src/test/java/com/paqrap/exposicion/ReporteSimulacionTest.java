package com.paqrap.exposicion;

import com.paqrap.dominio.*;
import com.paqrap.simulador.TipoEscenario;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class ReporteSimulacionTest {
    private final LocalDateTime inicio = LocalDateTime.of(2026, 1, 1, 0, 0);
    private ServicioPlanificacionImpl servicio(Path logs) {
        return new ServicioPlanificacionImpl(new Ciudad(10, 10, new Nodo(0, 0), 1, true),
                new ConfiguracionOperacion(8, 7, 1, 1, 1, 0, 0.5, 2), List.of(),
                List.of(new AlmacenCentral(new Nodo(0, 0))), new ArrayList<>(), TipoAlgoritmo.IPSO,
                Map.of(), logs.toString(), null);
    }
    private ReporteSimulacionDTO esperarReporte(ServicioPlanificacionImpl servicio, String id) throws Exception {
        long limite = System.nanoTime() + 5_000_000_000L;
        while (System.nanoTime() < limite) {
            try { return servicio.consultarReporteFinal(id); }
            catch (IllegalStateException pendiente) { Thread.sleep(10); }
        }
        throw new AssertionError("No se publicó el reporte final");
    }
    @Test void colapsoConservaElLoteEstableYElPedidoQueFallo(@TempDir Path logs) throws Exception {
        var servicio = servicio(logs);
        servicio.recibirArchivo(new ArchivoEntrada("ventas.202601.txt", "01d00h00m:4,4,c1,1,1"));
        var ejecucion = servicio.seleccionarEscenario(TipoEscenario.COLAPSO_LOGISTICO, inicio,
                .001f, .0001f, 60_000f, 1f, List.of());
        try {
            var reporte = esperarReporte(servicio, ejecucion.getIdEjecucion());
            assertEquals("COLAPSO", reporte.motivoFinalizacion());
            assertEquals(inicio.plusHours(2), reporte.finSimulado());
            assertEquals(7_200_000L, reporte.duracionSimuladaMs());
            assertEquals(inicio.plusHours(1), reporte.ultimaPlanificacionEstable().marcaTiempoActual());
            assertEquals("PENDIENTE", reporte.pedidosPlanificacionEstable().get(0).estado());
            assertEquals("INCUMPLIDA", reporte.pedidosFinales().get(0).estado());
            assertNotNull(reporte.finReal());
            assertTrue(reporte.duracionRealMs() >= 0);
        } finally { servicio.detenerEjecucion(ejecucion.getIdEjecucion()); }
    }
    @Test void pararEnDiaADiaCongelaElReporteAunqueSeInicieOtroEscenario(@TempDir Path logs) throws Exception {
        var servicio = servicio(logs);
        var ejecucion = servicio.seleccionarEscenario(TipoEscenario.DIA_A_DIA, inicio,
                1f, .1f, 1f, 1f, List.of());
        try {
            long limite = System.nanoTime() + 5_000_000_000L;
            while (!servicio.consultarEstadoOperacion().marcaTiempoActual().isAfter(inicio)
                    && System.nanoTime() < limite) Thread.sleep(10);
            assertTrue(servicio.consultarEstadoOperacion().marcaTiempoActual().isAfter(inicio));
            servicio.detenerEjecucion(ejecucion.getIdEjecucion());
            var reporte = servicio.consultarReporteFinal(ejecucion.getIdEjecucion());
            assertEquals("PARADA_MANUAL", reporte.motivoFinalizacion());
            assertEquals("DIA_A_DIA", reporte.tipoEscenario());
            assertEquals(inicio.plusMinutes(1), reporte.finSimulado());
            var otra = servicio.seleccionarEscenario(TipoEscenario.CINCO_DIAS, inicio.plusMonths(1),
                    1f, .1f, 1f, 1f, List.of());
            try { assertSame(reporte, servicio.consultarReporteFinal(ejecucion.getIdEjecucion())); }
            finally { servicio.detenerEjecucion(otra.getIdEjecucion()); }
        } finally {
            var activa = servicio.consultarEjecucionActiva();
            if (activa != null) servicio.detenerEjecucion(activa.getIdEjecucion());
        }
    }
    @Test void completarPeriodoProduceReporteSinPedidoFallido(@TempDir Path logs) throws Exception {
        var servicio = servicio(logs);
        var ejecucion = servicio.seleccionarEscenario(TipoEscenario.CINCO_DIAS, inicio,
                .001f, .0001f, 7_200_000f, 1f, List.of());
        try {
            var reporte = esperarReporte(servicio, ejecucion.getIdEjecucion());
            assertEquals("PERIODO_COMPLETADO", reporte.motivoFinalizacion());
            assertEquals(inicio.plusDays(5), reporte.finSimulado());
            assertEquals(5L * 86400_000, reporte.duracionSimuladaMs());
            assertTrue(reporte.pedidosFinales().isEmpty());
            assertNotNull(reporte.ultimaPlanificacionEstable());
        } finally { servicio.detenerEjecucion(ejecucion.getIdEjecucion()); }
    }
    @Test void diaADiaIncorporaDataManualPreviaYPermiteCrearPedidosYBloqueosEnVivo(@TempDir Path logs) throws Exception {
        var servicio = servicio(logs);
        // Carga previa manual que debe incorporarse también al iniciar DIA_A_DIA
        servicio.recibirArchivo(new ArchivoEntrada("ventas.202601.txt", "01d00h00m:4,4,c1,1,1"));
        servicio.recibirArchivo(new ArchivoEntrada("bloqueos.202601.txt", "01d00h00m-01d05h00m:2,2,2,5"));

        var ejecucion = servicio.seleccionarEscenario(TipoEscenario.DIA_A_DIA, inicio,
                1f, .1f, 1f, 1f, List.of());
        try {
            long limite = System.nanoTime() + 5_000_000_000L;
            while (servicio.consultarPedidos(null).isEmpty() && System.nanoTime() < limite) {
                Thread.sleep(10);
            }
            assertEquals(1, servicio.consultarPedidos(null).size(), "DIA_A_DIA debe incorporar pedidos manuales previos");
            assertEquals(1, servicio.consultarEstadoOperacion().bloqueos().size(), "DIA_A_DIA debe incorporar bloqueos manuales previos");

            var pedidoPriorizado = servicio.crearPedidoEnVivo(ejecucion.getIdEjecucion(), "CLI-1", 3, 4, 2, 4);
            assertEquals("CLI-1", pedidoPriorizado.idCliente());
            assertEquals(4, pedidoPriorizado.horasLimite());

            var pedidoRegular = servicio.crearPedidoEnVivo(ejecucion.getIdEjecucion(), "CLI-2", 5, 5, 1, 36);
            assertEquals(36, pedidoRegular.horasLimite());

            assertThrows(IllegalArgumentException.class,
                    () -> servicio.crearPedidoEnVivo(ejecucion.getIdEjecucion(), "CLI-3", 5, 5, 1, 10));

            var bloqueo = servicio.crearBloqueoEnVivo(ejecucion.getIdEjecucion(),
                    List.of(new Nodo(1, 1), new Nodo(1, 4)), null, inicio.plusHours(3));
            assertEquals(4, bloqueo.secuenciaNodos().size());
        } finally {
            servicio.detenerEjecucion(ejecucion.getIdEjecucion());
        }
    }

    @Test void flujosDeArchivosManualesYEnCalienteFuncionanEnDiaADiaYCincoDias(@TempDir Path logs) throws Exception {
        var servicio = servicio(logs);
        LocalDateTime fechaDic = LocalDateTime.of(2026, 12, 12, 14, 0);

        // 1. Pantalla inicial: pedido y bloqueo programados con el formato exacto de generarArchivoManual.ts
        servicio.recibirArchivo(
                new ArchivoEntrada("pedido-manual-202612-12d14h35m-CLI-99.txt", "12d14h35m:5,5,CLI-99,3,8\n"),
                TipoArchivo.PEDIDOS);
        servicio.recibirArchivo(
                new ArchivoEntrada("bloqueo-manual-202612-12d14h00m.txt", "12d14h00m-12d18h00m:2,2,2,6\n"),
                TipoArchivo.BLOQUEOS);

        var diaADia = servicio.seleccionarEscenario(TipoEscenario.DIA_A_DIA, fechaDic, 1f, .1f, 1f, 1f, List.of());
        try {
            long limite = System.nanoTime() + 5_000_000_000L;
            while (servicio.consultarEstadoOperacion().bloqueos().isEmpty() && System.nanoTime() < limite) {
                Thread.sleep(10);
            }
            assertEquals(1, servicio.consultarEstadoOperacion().bloqueos().size(),
                    "El bloqueo programado antes del inicio debe entrar en DIA_A_DIA");

            // 2. En caliente (DIA_A_DIA): subir archivo desde modal (pedido futuro + pedido vencido + bloqueo nuevo)
            var resumenPedidos = servicio.recibirArchivoConResumen(
                    new ArchivoEntrada("ventas.202612.txt",
                            "12d14h10m:4,4,CLI-VIVO,2,4\n12d01h00m:1,1,CLI-OLD,1,4\n"),
                    TipoArchivo.PEDIDOS);
            assertNotNull(resumenPedidos);
            assertEquals(1, resumenPedidos.programados());
            assertEquals(1, resumenPedidos.anterioresAlInicio());

            var resumenBloqueos = servicio.recibirArchivoConResumen(
                    new ArchivoEntrada("202612.bloqueadas.txt", "12d14h00m-12d20h00m:3,1,3,5\n"),
                    TipoArchivo.BLOQUEOS);
            assertNotNull(resumenBloqueos);
        } finally {
            servicio.detenerEjecucion(diaADia.getIdEjecucion());
        }

        // 2b. Si DIA_A_DIA arrancó con segundos (ej. 14:00:35), un pedido del mismo minuto (14:00:00)
        // debe incorporarse y no descartarse como anterior al inicio.
        var diaADiaConSegundos = servicio.seleccionarEscenario(TipoEscenario.DIA_A_DIA,
                LocalDateTime.of(2026, 12, 13, 9, 54, 32), 1f, .1f, 1f, 1f, List.of());
        try {
            var resMismoMinuto = servicio.recibirArchivoConResumen(
                    new ArchivoEntrada("ventas.202612.txt", "13d09h54m:6,6,CLI-MIN,1,4\n"),
                    TipoArchivo.PEDIDOS);
            assertNotNull(resMismoMinuto);
            assertEquals(1, resMismoMinuto.incorporados(), "El pedido del mismo minuto de inicio debe incorporarse");
            assertEquals(0, resMismoMinuto.anterioresAlInicio());
        } finally {
            servicio.detenerEjecucion(diaADiaConSegundos.getIdEjecucion());
        }

        // 3. Los datos manuales previos también siguen disponibles al iniciar CINCO_DIAS
        var cincoDias = servicio.seleccionarEscenario(TipoEscenario.CINCO_DIAS, fechaDic, 1f, .1f, 1f, 1f, List.of());
        try {
            long limite = System.nanoTime() + 5_000_000_000L;
            while (servicio.consultarEstadoOperacion().bloqueos().isEmpty() && System.nanoTime() < limite) {
                Thread.sleep(10);
            }
            assertTrue(servicio.consultarEstadoOperacion().bloqueos().size() >= 1);
        } finally {
            servicio.detenerEjecucion(cincoDias.getIdEjecucion());
        }
    }
}
