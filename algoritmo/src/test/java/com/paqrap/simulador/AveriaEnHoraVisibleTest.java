package com.paqrap.simulador;

import com.paqrap.dominio.AlmacenCentral;
import com.paqrap.dominio.Ciudad;
import com.paqrap.dominio.ConfiguracionOperacion;
import com.paqrap.dominio.ContextoProblema;
import com.paqrap.dominio.EstadoPedido;
import com.paqrap.dominio.EstadoUnidad;
import com.paqrap.dominio.Nodo;
import com.paqrap.dominio.ParadaPlanificada;
import com.paqrap.dominio.Pedido;
import com.paqrap.dominio.TipoVehiculo;
import com.paqrap.dominio.UnidadTransporte;
import com.paqrap.ipso.PlanificadorIPSO;
import com.paqrap.ipso.nucleo.IPSOConfig;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * La avería se aplica en la hora que veía el operador (detrás del backend): la unidad vuelve a su
 * posición de ese instante y se deshace lo que hizo después (entrega, km y costo).
 */
class AveriaEnHoraVisibleTest {
    private final LocalDateTime inicio = LocalDateTime.of(2026, 9, 1, 7, 0);
    private final Ciudad ciudad = new Ciudad(70, 50, new Nodo(0, 0), 1, true);
    /** Servicio de 6 min: la entrega termina dentro del segundo lote. */
    private final ConfiguracionOperacion op = new ConfiguracionOperacion(8, 7, 0.1, 1, 1, 0, 0.5, 2);
    private final TipoVehiculo auto = new TipoVehiculo("AUTO", "Auto", 24, 40.0, 8.0, 2, 48);
    private final AlmacenCentral central = new AlmacenCentral(new Nodo(27, 14));

    /** sa enorme: el ciclo automático no dispara solo; k da lotes de 12 min simulados. */
    private OrquestadorOperacion orquestador(Path logs, UnidadTransporte unidad, Pedido pedido) {
        return new OrquestadorOperacion(new PlanificadorIPSO(IPSOConfig.cargarDesde(Map.of())),
                new GestorLogSimulacion(logs.toString(), false), 1000f, 0.1f, 0.012f, 1f,
                new ContextoProblema(inicio, List.of(pedido), List.of(), List.of(), List.of(central),
                        List.of(unidad), ciudad, op), null);
    }

    private static int cuadrasDesde(Nodo a, Nodo b) {
        return Math.abs(a.x() - b.x()) + Math.abs(a.y() - b.y());
    }

    @Test void averiaAntesDeEntregarDeshaceLaEntregaYElRecorrido(@TempDir Path logs) {
        UnidadTransporte unidad = new UnidadTransporte("TA01", auto, central.getPosicion(), inicio);
        Pedido pedido = new Pedido("P1", "C1", new Nodo(37, 14), 2, 24, inicio); // a 10 km: llega 07:15
        OrquestadorOperacion orq = orquestador(logs, unidad, pedido);
        LocalDateTime clic = inicio.plusMinutes(6);
        try {
            orq.iniciarCicloPeriodico(TipoEscenario.CINCO_DIAS);
            while (orq.getContextoProblema().marcaTiempoActual().isBefore(inicio.plusMinutes(36))) {
                orq.ejecutarSiguienteLote();
            }
            // El backend ya entregó y volvió: va adelante de la hora del clic.
            assertEquals(EstadoPedido.ENTREGADA, pedido.getEstado());
            assertTrue(pedido.getEntregasParciales().get(0).getFechaEntregada().isAfter(clic));
            assertEquals(1, orq.getReporte().getContadorEntregados());

            orq.encolarSolicitud(new SolicitudOperacion(clic, TipoSolicitud.AVERIA, "TA01", "TIPO_1"));
            orq.ejecutarSiguienteLote();
        } finally {
            orq.detener();
        }

        assertEquals(EstadoUnidad.AVERIADO, unidad.getEstado());
        assertEquals(clic, unidad.getAveriaActual().fechaInicio(), "la avería empieza en la hora del clic");
        int cuadras = cuadrasDesde(central.getPosicion(), unidad.getPosicion());
        assertTrue(cuadras >= 3 && cuadras <= 5, "quedó donde iba a las 07:06 (~4 cuadras), no en el central: " + unidad.getPosicion());
        assertEquals(EstadoPedido.PENDIENTE, pedido.getEstado(), "la entrega posterior se deshizo");
        assertTrue(pedido.getEntregasParciales().isEmpty());
        assertEquals(0, orq.getReporte().getContadorEntregados());
        assertEquals(cuadras * 8.0, orq.getReporte().getCostoTotalAcumulado(), 1e-3,
                "solo cuesta lo recorrido hasta la avería");
        assertTrue(unidad.getCargaVarada().stream().map(ParadaPlanificada::getPedido).anyMatch(pedido::equals),
                "lo que llevaba queda a bordo para un trasvase");
    }

    @Test void sinHistorialDeEseMomentoSeAplicaEnLaHoraActual(@TempDir Path logs) {
        UnidadTransporte unidad = new UnidadTransporte("TA01", auto, central.getPosicion(), inicio);
        Pedido pedido = new Pedido("P1", "C1", new Nodo(60, 40), 2, 24, inicio);
        OrquestadorOperacion orq = orquestador(logs, unidad, pedido);
        LocalDateTime marca;
        try {
            orq.iniciarCicloPeriodico(TipoEscenario.CINCO_DIAS);
            while (orq.getContextoProblema().marcaTiempoActual().isBefore(inicio.plusHours(2))) {
                orq.ejecutarSiguienteLote();
            }
            marca = orq.getContextoProblema().marcaTiempoActual();
            // Más viejo que los lotes que se guardan: no se puede volver ahí.
            orq.encolarSolicitud(new SolicitudOperacion(inicio.plusMinutes(1), TipoSolicitud.AVERIA, "TA01", "TIPO_1"));
            orq.ejecutarSiguienteLote();
        } finally {
            orq.detener();
        }
        assertEquals(EstadoUnidad.AVERIADO, unidad.getEstado());
        // El lote inicial corre en otro hilo y puede colarse antes: basta con que no sea en el pasado.
        assertFalse(unidad.getAveriaActual().fechaInicio().isBefore(marca));
    }

    @Test void elRelojArrancaConElColchonYSeDetieneAlPausar(@TempDir Path logs) {
        UnidadTransporte unidad = new UnidadTransporte("TA01", auto, central.getPosicion(), inicio);
        Pedido pedido = new Pedido("P1", "C1", new Nodo(37, 14), 2, 24, inicio);
        OrquestadorOperacion orq = orquestador(logs, unidad, pedido);
        try {
            orq.iniciarCicloPeriodico(TipoEscenario.CINCO_DIAS);
            orq.ejecutarSiguienteLote();
            RelojVisual corriendo = orq.getReloj();
            assertTrue(corriendo.corriendo());
            assertFalse(orq.instanteVisible().isAfter(orq.getContextoProblema().marcaTiempoActual()),
                    "la hora del mapa nunca pasa lo calculado");

            orq.pausar();
            RelojVisual pausado = orq.getReloj();
            assertFalse(pausado.corriendo());
            assertTrue(pausado.version() > corriendo.version());
            assertEquals(pausado.anclaSimulada(), orq.instanteVisible());

            orq.reanudar();
            assertTrue(orq.getReloj().corriendo());
            assertEquals(pausado.anclaSimulada(), orq.getReloj().anclaSimulada(), "sigue desde donde se pausó");
        } finally {
            orq.detener();
        }
    }
}
