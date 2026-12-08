package com.paqrap.simulador;

import com.paqrap.dominio.*;
import com.paqrap.ipso.PlanificadorIPSO;
import com.paqrap.ipso.nucleo.IPSOConfig;
import com.paqrap.ipso.nucleo.IPSOOptimizador;
import com.paqrap.ipso.nucleo.ResultadoIPSO;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

import static org.junit.jupiter.api.Assertions.*;

class OptimizacionPlanificadorTest {

    @Test
    void calculadorDistanciaEquivalenciaConBloqueosEnL() {
        Ciudad ciudad = new Ciudad(20, 20, new Nodo(0, 0), 1, true);
        LocalDateTime ahora = LocalDateTime.of(2026, 6, 1, 10, 0);
        Bloqueo b1 = new Bloqueo(List.of(new Nodo(4, 3), new Nodo(10, 3), new Nodo(10, 9)),
                ahora.minusHours(1), ahora.plusHours(2));
        Bloqueo b2 = new Bloqueo(List.of(new Nodo(2, 12), new Nodo(14, 12)),
                ahora.minusHours(1), ahora.plusHours(2));
        List<Bloqueo> bloqueos = List.of(b1, b2);

        // Camino directo libre (Y->X o X->Y)
        assertEquals(6.0, CalculadorDistancia.distanciaKm(ciudad, bloqueos, ahora, new Nodo(1, 1), new Nodo(4, 4)));

        // Rodea bloqueo horizontal
        double rodeo = CalculadorDistancia.distanciaKm(ciudad, bloqueos, ahora, new Nodo(7, 1), new Nodo(7, 5));
        assertTrue(rodeo > 4.0, "Debe rodear el bloqueo en y=3");
        List<Nodo> camino = CalculadorDistancia.caminoMasCorto(ciudad, bloqueos, ahora, new Nodo(7, 1), new Nodo(7, 5));
        assertEquals((camino.size() - 1) * 1.0, rodeo);

        // Destino en esquina/nodo bloqueado solo entra perpendicularmente
        List<Nodo> acceso = CalculadorDistancia.caminoMasCorto(ciudad, bloqueos, ahora, new Nodo(2, 3), new Nodo(7, 3));
        Nodo previo = acceso.get(acceso.size() - 2);
        assertEquals(7, previo.x());
        assertNotEquals(3, previo.y());
    }

    @Test
    void ipsoExactoParaRutasPequenasEncuentraOptimoGlobal() {
        Ciudad ciudad = new Ciudad(70, 50, new Nodo(0, 0), 1, true);
        LocalDateTime ahora = LocalDateTime.of(2026, 6, 1, 8, 0);
        ConfiguracionOperacion op = new ConfiguracionOperacion(8, 7, 1, 1, 1, 0, 0.5, 2);
        TipoVehiculo auto = new TipoVehiculo("AUTO", "Auto", 24, 40.0, 8.0, 1, 48);
        UnidadTransporte unidad = new UnidadTransporte("TA01", auto, new Nodo(27, 14), ahora.minusHours(1));

        List<Pedido> pedidos = List.of(
                new Pedido("P1", "C1", new Nodo(50, 40), 2, 12, ahora),
                new Pedido("P2", "C2", new Nodo(28, 15), 2, 4, ahora),
                new Pedido("P3", "C3", new Nodo(35, 20), 2, 8, ahora),
                new Pedido("P4", "C4", new Nodo(40, 30), 2, 10, ahora)
        );
        IPSOOptimizador opt = new IPSOOptimizador(pedidos, new Nodo(27, 14), unidad, ciudad, List.of(),
                new IPSOConfig(), ahora, op);
        ResultadoIPSO res = opt.ejecutar();
        assertEquals(4, res.secuenciaOptima().size());
        assertTrue(res.cumplePlazos());
    }

    @Test
    void planificadorIpsoCon140Pedidos144VehiculosYBloqueosCumplePresupuesto() {
        Ciudad ciudad = new Ciudad(70, 50, new Nodo(0, 0), 1, true);
        LocalDateTime ahora = LocalDateTime.of(2026, 12, 8, 10, 0);
        ConfiguracionOperacion op = new ConfiguracionOperacion(8, 7, 1, 1, 1, 0, 0.5, 2);

        TipoVehiculo auto = new TipoVehiculo("AUTO", "Auto", 24, 40.0, 8.0, 28, 48);
        TipoVehiculo moto = new TipoVehiculo("MOTO", "Moto", 8, 25.0, 6.0, 52, 24);
        TipoVehiculo bici = new TipoVehiculo("BICI", "Bicicleta", 4, 12.0, 3.0, 64, 8);

        List<Almacen> almacenes = List.of(
                new AlmacenCentral(new Nodo(27, 14)),
                new AlmacenIntermedio(new Nodo(12, 38), "Nor-Oeste", 1000, 1000),
                new AlmacenIntermedio(new Nodo(57, 27), "Este", 1000, 1000)
        );

        List<UnidadTransporte> flota = new ArrayList<>();
        for (int i = 0; i < 28; i++) flota.add(new UnidadTransporte("TA" + i, auto, new Nodo(27, 14), ahora.minusHours(1)));
        for (int i = 0; i < 52; i++) flota.add(new UnidadTransporte("TM" + i, moto, new Nodo(27, 14), ahora.minusHours(1)));
        for (int i = 0; i < 64; i++) flota.add(new UnidadTransporte("TB" + i, bici, new Nodo(27, 14), ahora.minusHours(1)));

        Random rnd = new Random(123);
        List<Pedido> pedidos = new ArrayList<>();
        for (int i = 0; i < 140; i++) {
            pedidos.add(new Pedido("PED-" + i, "CLI-" + i, new Nodo(rnd.nextInt(71), rnd.nextInt(51)),
                    1 + rnd.nextInt(4), 4 + rnd.nextInt(5), ahora.minusMinutes(rnd.nextInt(30))));
        }

        List<Bloqueo> bloqueos = List.of(
                new Bloqueo(List.of(new Nodo(20, 10), new Nodo(35, 10)), ahora.minusHours(1), ahora.plusHours(4)),
                new Bloqueo(List.of(new Nodo(15, 25), new Nodo(15, 40), new Nodo(30, 40)), ahora.minusHours(1), ahora.plusHours(4)),
                new Bloqueo(List.of(new Nodo(45, 20), new Nodo(60, 20)), ahora.minusHours(1), ahora.plusHours(4))
        );

        ContextoProblema ctx = new ContextoProblema(ahora, pedidos, bloqueos, List.of(), almacenes, flota, ciudad, op);
        IPSOConfig config = new IPSOConfig().setPresupuestoSegundos(2.0);
        PlanificadorIPSO planificador = new PlanificadorIPSO(config);

        long inicioNs = System.nanoTime();
        List<Ruta> rutas = planificador.planificarRutas(ctx);
        double segundos = (System.nanoTime() - inicioNs) / 1_000_000_000.0;

        assertFalse(rutas.isEmpty());
        assertTrue(segundos < 2.0, "La planificación con 140 pedidos y 144 vehículos tomó " + segundos + "s (> 2.0s)");
    }

    @Test
    void comparacionCalidadAntesVsDespuesEnRutasGrandes() {
        Ciudad ciudad = new Ciudad(70, 50, new Nodo(0, 0), 1, true);
        LocalDateTime ahora = LocalDateTime.of(2026, 12, 8, 10, 0);
        ConfiguracionOperacion op = new ConfiguracionOperacion(8, 7, 1, 1, 1, 0, 0.5, 10);
        TipoVehiculo auto = new TipoVehiculo("AUTO", "Auto", 24, 40.0, 8.0, 28, 48);

        List<Almacen> almacenes = List.of(
                new AlmacenCentral(new Nodo(27, 14)),
                new AlmacenIntermedio(new Nodo(12, 38), "Nor-Oeste", 1000, 1000),
                new AlmacenIntermedio(new Nodo(57, 27), "Este", 1000, 1000)
        );
        List<Bloqueo> bloqueos = List.of(
                new Bloqueo(List.of(new Nodo(20, 10), new Nodo(35, 10)), ahora.minusHours(1), ahora.plusHours(4)),
                new Bloqueo(List.of(new Nodo(15, 25), new Nodo(15, 40), new Nodo(30, 40)), ahora.minusHours(1), ahora.plusHours(4))
        );

        // 1) Comparación directa en 20 rutas de 6 a 10 paradas (donde corre el bucle PSO)
        Random rnd = new Random(42);
        double sumaCosto300 = 0.0;
        double sumaCostoOpt = 0.0;
        long ns300 = 0;
        long nsOpt = 0;
        int peores = 0;

        for (int instancia = 0; instancia < 20; instancia++) {
            int n = 6 + (instancia % 5); // 6..10 paradas
            List<Pedido> lote = new ArrayList<>();
            for (int i = 0; i < n; i++) {
                lote.add(new Pedido("P-" + instancia + "-" + i, "C-" + i,
                        new Nodo(rnd.nextInt(71), rnd.nextInt(51)), 2, 12 + rnd.nextInt(12), ahora));
            }
            UnidadTransporte u = new UnidadTransporte("TA01", auto, new Nodo(27, 14), ahora.minusHours(1));

            IPSOConfig cfgSinLimite = new IPSOConfig().setSemillaAleatoria(42).setMaxSinMejora(0).setPresupuestoSegundos(0.0);
            IPSOConfig cfgOptimizada = new IPSOConfig().setSemillaAleatoria(42).setMaxSinMejora(40).setPresupuestoSegundos(2.0);

            long t0 = System.nanoTime();
            ResultadoIPSO r300 = new IPSOOptimizador(lote, new Nodo(27, 14), u, ciudad, bloqueos, cfgSinLimite, ahora, op).ejecutar();
            ns300 += System.nanoTime() - t0;

            long t1 = System.nanoTime();
            ResultadoIPSO rOpt = new IPSOOptimizador(lote, new Nodo(27, 14), u, ciudad, bloqueos, cfgOptimizada, ahora, op).ejecutar();
            nsOpt += System.nanoTime() - t1;

            sumaCosto300 += r300.costoTotal();
            sumaCostoOpt += rOpt.costoTotal();
            if (rOpt.costoTotal() > r300.costoTotal() + 1e-6) {
                peores++;
            }
        }

        // 2) Comparación de planificarRutas completo (140 pedidos, 144 vehículos)
        List<UnidadTransporte> flotaA = new ArrayList<>();
        List<UnidadTransporte> flotaB = new ArrayList<>();
        TipoVehiculo moto = new TipoVehiculo("MOTO", "Moto", 8, 25.0, 6.0, 52, 24);
        TipoVehiculo bici = new TipoVehiculo("BICI", "Bicicleta", 4, 12.0, 3.0, 64, 8);
        for (int i = 0; i < 28; i++) {
            flotaA.add(new UnidadTransporte("TA" + i, auto, new Nodo(27, 14), ahora.minusHours(1)));
            flotaB.add(new UnidadTransporte("TA" + i, auto, new Nodo(27, 14), ahora.minusHours(1)));
        }
        for (int i = 0; i < 52; i++) {
            flotaA.add(new UnidadTransporte("TM" + i, moto, new Nodo(27, 14), ahora.minusHours(1)));
            flotaB.add(new UnidadTransporte("TM" + i, moto, new Nodo(27, 14), ahora.minusHours(1)));
        }
        for (int i = 0; i < 64; i++) {
            flotaA.add(new UnidadTransporte("TB" + i, bici, new Nodo(27, 14), ahora.minusHours(1)));
            flotaB.add(new UnidadTransporte("TB" + i, bici, new Nodo(27, 14), ahora.minusHours(1)));
        }
        List<Pedido> pedidosA = new ArrayList<>();
        List<Pedido> pedidosB = new ArrayList<>();
        Random rndLote = new Random(123);
        for (int i = 0; i < 140; i++) {
            Nodo dest = new Nodo(rndLote.nextInt(71), rndLote.nextInt(51));
            int cant = 1 + rndLote.nextInt(4);
            int horas = 4 + rndLote.nextInt(5);
            LocalDateTime ing = ahora.minusMinutes(rndLote.nextInt(30));
            pedidosA.add(new Pedido("PED-" + i, "CLI-" + i, dest, cant, horas, ing));
            pedidosB.add(new Pedido("PED-" + i, "CLI-" + i, dest, cant, horas, ing));
        }
        List<Almacen> almacenesB = List.of(
                new AlmacenCentral(new Nodo(27, 14)),
                new AlmacenIntermedio(new Nodo(12, 38), "Nor-Oeste", 1000, 1000),
                new AlmacenIntermedio(new Nodo(57, 27), "Este", 1000, 1000)
        );

        long tA = System.nanoTime();
        List<Ruta> rutasA = new PlanificadorIPSO(new IPSOConfig().setSemillaAleatoria(42).setMaxSinMejora(0).setPresupuestoSegundos(0.0))
                .planificarRutas(new ContextoProblema(ahora, pedidosA, bloqueos, List.of(), almacenes, flotaA, ciudad, op));
        double msA = (System.nanoTime() - tA) / 1_000_000.0;

        long tB = System.nanoTime();
        List<Ruta> rutasB = new PlanificadorIPSO(new IPSOConfig().setSemillaAleatoria(42).setMaxSinMejora(40).setPresupuestoSegundos(2.0))
                .planificarRutas(new ContextoProblema(ahora, pedidosB, bloqueos, List.of(), almacenesB, flotaB, ciudad, op));
        double msB = (System.nanoTime() - tB) / 1_000_000.0;

        double costoLoteA = rutasA.stream().mapToDouble(Ruta::getCostoEstimado).sum();
        double costoLoteB = rutasB.stream().mapToDouble(Ruta::getCostoEstimado).sum();
        int paradasA = rutasA.stream().mapToInt(r -> r.getSecuenciaParadas().size()).sum();
        int paradasB = rutasB.stream().mapToInt(r -> r.getSecuenciaParadas().size()).sum();

        System.out.printf("AB_RUTAS_6_10: costo300=%.2f costoOpt=%.2f diff=%.3f%% peores=%d/20 tiempo300=%.2fms tiempoOpt=%.2fms%n",
                sumaCosto300, sumaCostoOpt, ((sumaCostoOpt - sumaCosto300) / sumaCosto300) * 100.0,
                peores, ns300 / 1_000_000.0, nsOpt / 1_000_000.0);
        System.out.printf("AB_LOTE_140: costoA=%.2f costoB=%.2f paradasA=%d paradasB=%d tiempoA=%.2fms tiempoB=%.2fms%n",
                costoLoteA, costoLoteB, paradasA, paradasB, msA, msB);

        assertEquals(paradasA, paradasB, "Debe asignar exactamente la misma cantidad de paradas");
        assertTrue(sumaCostoOpt <= sumaCosto300 * 1.02, "Degradación de costo > 2% en rutas de 6-10 paradas");
        assertEquals(costoLoteA, costoLoteB, 1e-6, "El costo del lote completo debe ser equivalente");
    }
}
