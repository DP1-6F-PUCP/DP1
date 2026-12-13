package com.paqrap.backend.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.paqrap.backend.persistence.CatalogoPersistenceService;
import com.paqrap.backend.persistence.PostgresCargadorRecursos;
import com.paqrap.dominio.Almacen;
import com.paqrap.dominio.AlmacenCentral;
import com.paqrap.dominio.AlmacenIntermedio;
import com.paqrap.dominio.Ciudad;
import com.paqrap.dominio.ConfiguracionOperacion;
import com.paqrap.dominio.Nodo;
import com.paqrap.dominio.TipoAlgoritmo;
import com.paqrap.dominio.TipoVehiculo;
import com.paqrap.dominio.UnidadTransporte;
import com.paqrap.entrada.CargadorRecursos;
import com.paqrap.exposicion.RepositorioOperacion;
import com.paqrap.exposicion.ServicioPlanificacion;
import com.paqrap.exposicion.ServicioPlanificacionImpl;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Raíz de composición del dominio: arma la ciudad, almacenes y flota con los valores oficiales
 * del curso (ver [[project-paqrap-domain]] / CSV Preguntas &amp; Respuestas -- capacidades 24/8/4,
 * velocidades 40/25/12 km/h, almacén central (27,14), intermedios (12,38) y (57,27) con 1000 de
 * capacidad cada uno), y expone {@link ServicioPlanificacion} como bean único de Spring, respaldado
 * por la implementación de referencia que ya construimos en {@code algoritmo/} sin dependencia de
 * Spring.
 */
@Configuration
public class PaqRapConfig {

    public Ciudad ciudad() {
        return new Ciudad(70, 50, new Nodo(0, 0), 1, true);
    }

    @Bean
    public Ciudad ciudadBean(ObjectProvider<CatalogoPersistenceService> catalogoProvider) {
        CatalogoPersistenceService catalogo = catalogoProvider.getIfAvailable();
        return catalogo != null ? catalogo.cargarCiudad() : ciudad();
    }

    public ConfiguracionOperacion configuracionOperacion() {
        // (duracionTurnoHoras, horaInicioTurno, tiempoServicioClienteHoras, duracionRefrigerioHoras,
        //  margenRefrigerioHoras, tiempoCargaAlmacenHoras, tiempoTrasvaseHoras, maxParadasPorRuta)
        // maxParadasPorRuta=2 -- calibrado empíricamente (ver [[project-paqrap-experimentacion]] /
        // hallazgo de empaquetado a capacidad completa): 1 y 2 empatan como los mejores valores
        // (34-35 entregados antes del primer incumplido vs. 25-26 sin límite, +45min de operación
        // sostenida), se eligió 2 por rutas levemente más eficientes en costo sin sacrificar
        // rendimiento frente a 1.
        return new ConfiguracionOperacion(8, 7, 1, 1, 1, 0, 0.5, 2);
    }

    @Bean
    public ConfiguracionOperacion configuracionOperacionBean(ObjectProvider<CatalogoPersistenceService> catalogoProvider) {
        CatalogoPersistenceService catalogo = catalogoProvider.getIfAvailable();
        return catalogo != null ? catalogo.cargarConfiguracionOperacion() : configuracionOperacion();
    }

    public TipoVehiculo tipoAuto() {
        return new TipoVehiculo("AUTO", "Auto", 24, 40.0, 8.0, 28, 48);
    }

    public TipoVehiculo tipoMoto() {
        return new TipoVehiculo("MOTO", "Moto", 8, 25.0, 6.0, 52, 24);
    }

    public TipoVehiculo tipoBici() {
        return new TipoVehiculo("BICI", "Bicicleta", 4, 12.0, 3.0, 64, 8);
    }

    public List<TipoVehiculo> tiposVehiculo(TipoVehiculo tipoAuto, TipoVehiculo tipoMoto, TipoVehiculo tipoBici) {
        return List.of(tipoAuto, tipoMoto, tipoBici);
    }

    @Bean
    public List<TipoVehiculo> tiposVehiculoBean(ObjectProvider<CatalogoPersistenceService> catalogoProvider) {
        CatalogoPersistenceService catalogo = catalogoProvider.getIfAvailable();
        return catalogo != null ? catalogo.cargarTiposVehiculo() : tiposVehiculo(tipoAuto(), tipoMoto(), tipoBici());
    }

    public List<Almacen> almacenes() {
        return List.of(
                new AlmacenCentral(new Nodo(27, 14)),
                new AlmacenIntermedio(new Nodo(12, 38), "Nor-Oeste", 1000, 1000),
                new AlmacenIntermedio(new Nodo(57, 27), "Este", 1000, 1000));
    }

    @Bean
    public List<Almacen> almacenesBean(ObjectProvider<CatalogoPersistenceService> catalogoProvider) {
        CatalogoPersistenceService catalogo = catalogoProvider.getIfAvailable();
        return catalogo != null ? catalogo.cargarAlmacenes() : almacenes();
    }

    /** Flota inicial: 28 autos + 52 motos + 64 bicicletas, todas desde el almacén central. */
    public List<UnidadTransporte> flota(TipoVehiculo tipoAuto, TipoVehiculo tipoMoto, TipoVehiculo tipoBici) {
        Nodo central = new Nodo(27, 14);
        LocalDateTime inicioTurno = LocalDateTime.now().withHour(7).withMinute(0).withSecond(0).withNano(0);
        List<UnidadTransporte> flota = new ArrayList<>();
        for (int i = 1; i <= 28; i++) {
            flota.add(new UnidadTransporte(String.format("TA%02d", i), tipoAuto, central, inicioTurno));
        }
        for (int i = 1; i <= 52; i++) {
            flota.add(new UnidadTransporte(String.format("TM%02d", i), tipoMoto, central, inicioTurno));
        }
        for (int i = 1; i <= 64; i++) {
            flota.add(new UnidadTransporte(String.format("TB%02d", i), tipoBici, central, inicioTurno));
        }
        return flota;
    }

    @Bean
    public List<UnidadTransporte> flotaBean(List<TipoVehiculo> tiposVehiculo,
            ObjectProvider<CatalogoPersistenceService> catalogoProvider) {
        CatalogoPersistenceService catalogo = catalogoProvider.getIfAvailable();
        if (catalogo != null) {
            return catalogo.cargarFlota(tiposVehiculo);
        }
        return flota(tipoAuto(), tipoMoto(), tipoBici());
    }

    /**
     * Lector de los archivos oficiales directo desde disco (sin base de datos). Lo usan las
     * pruebas; la aplicación usa {@link #cargadorRecursosBean}.
     */
    public CargadorRecursos cargadorRecursos(String carpetaDatos) {
        CargadorRecursos cargador = new CargadorRecursos(resolverCarpetaDatos(carpetaDatos), "config");
        cargador.precargarTodo();
        return cargador;
    }

    private static String resolverCarpetaDatos(String carpetaDatos) {
        if ("data".equals(carpetaDatos) && !java.nio.file.Files.isDirectory(java.nio.file.Path.of(carpetaDatos))) {
            for (String candidata : List.of("algoritmo/data", "../algoritmo/data")) {
                if (java.nio.file.Files.isDirectory(java.nio.file.Path.of(candidata))) {
                    return candidata;
                }
            }
        }
        return carpetaDatos;
    }

    /**
     * Las simulaciones leen los datos oficiales (pedidos, bloqueos, mantenimiento) de PostgreSQL,
     * mes a mes. Antes leían los .txt de disco, así que «Borrar todo» / «Cargar» de Configuración
     * no tenían efecto en la simulación. Los archivos de disco solo siembran la BD
     * (DatabaseSeederRunner) y dan la configuración de los algoritmos.
     */
    @Bean
    public CargadorRecursos cargadorRecursosBean(@Value("${paqrap.datos.carpeta:data}") String carpetaDatos,
            JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        return new PostgresCargadorRecursos(resolverCarpetaDatos(carpetaDatos), "config", jdbcTemplate, objectMapper);
    }

    public ServicioPlanificacion servicioPlanificacion(Ciudad ciudad, ConfiguracionOperacion configuracionOperacion,
            List<TipoVehiculo> tiposVehiculo, List<Almacen> almacenes, List<UnidadTransporte> flota,
            CargadorRecursos cargadorRecursos) {
        ServicioPlanificacionImpl servicio = new ServicioPlanificacionImpl(ciudad, configuracionOperacion,
                tiposVehiculo, almacenes, flota, TipoAlgoritmo.IPSO, configAlgoritmoIpso(), "logs", cargadorRecursos);
        // Arranque rápido: 2 lotes calculados de inmediato (cada uno se publica y se empuja al mapa
        // apenas termina), así el visualizador tiene colchón de reproducción desde el primer segundo.
        servicio.setLotesPrecalculados(2);
        return servicio;
    }

    @Bean
    public ServicioPlanificacion servicioPlanificacionBean(Ciudad ciudad,
            ConfiguracionOperacion configuracionOperacion, List<TipoVehiculo> tiposVehiculo, List<Almacen> almacenes,
            List<UnidadTransporte> flota, CargadorRecursos cargadorRecursos,
            ObjectProvider<RepositorioOperacion> repositorioProvider) {
        RepositorioOperacion repo = repositorioProvider.getIfAvailable(() -> RepositorioOperacion.EN_MEMORIA);
        ServicioPlanificacionImpl servicio = new ServicioPlanificacionImpl(ciudad, configuracionOperacion,
                tiposVehiculo, almacenes, flota, TipoAlgoritmo.IPSO, configAlgoritmoIpso(), "logs", cargadorRecursos,
                repo);
        // Arranque rápido (igual que servicioPlanificacion(...)): 2 lotes calculados de inmediato, así
        // el visualizador tiene colchón de reproducción desde el primer segundo. Se había perdido al
        // pasar a este bean con repositorio.
        servicio.setLotesPrecalculados(2);
        return servicio;
    }

    /**
     * Hiperparámetros de IPSO -- defaults de {@link com.paqrap.ipso.nucleo.IPSOConfig} (ver
     * [[project-paqrap-experimentacion]]: ningún factor tuvo efecto significativo en la
     * experimentación de afinamiento, no hay configuración "ganadora" que preferir sobre estos).
     * El salto real de calidad no viene de aquí, sino de {@code ClusterizadorPedidos}, que ya no
     * fuerza despachos tarde (ver su Javadoc).
     */
    private Map<String, Object> configAlgoritmoIpso() {
        return Map.ofEntries(
                Map.entry("tamanoPoblacionN", 40), Map.entry("iteracionesMaximasT", 300),
                Map.entry("c1", 1.5), Map.entry("c2", 1.5), Map.entry("tasaCruceP_c", 0.30),
                Map.entry("inercia", 0.35), Map.entry("umbralEstancamiento", 0.0001),
                Map.entry("semillaAleatoria", 42.0));
    }

    /**
     * Hiperparámetros de ALNS -- la configuración ganadora determinada por la experimentación
     * numérica (Fase 1, ver [[project-paqrap-experimentacion]]): mayor intensidad de destrucción,
     * adaptación rápida, enfriamiento SA lento, épsilon RVND estricto. Único factor con efecto
     * estadísticamente significativo (ANOVA p=0.006): destrucción; los demás se fijaron con el
     * sentido descriptivo del análisis previo, no como hallazgo probado.
     *
     * <p>{@code maxIteraciones}/{@code maxSinMejora}=100 (antes 300): recalibrado sobre el tamaño
     * REAL de un lote de producción (2-800 pedidos, según la ventana de llegada del escenario de
     * estrés), no sobre el problema completo de un mes que resuelve la experimentación numérica.
     * Barrido 5-300 con 5 repeticiones por punto (ALNS no tiene semilla fija): la mejora de costo
     * es real y sostenida hasta ~70-100 iteraciones; de 150 a 300 el costo promedio se mantiene
     * plano dentro del ruido estocástico de una corrida a otra, sin ganancia neta, solo más tiempo
     * de cómputo (hasta 5.9s/lote en el peor caso observado, contra ~2s en 100).
     *
     * <p>Deliberadamente NO es un {@code @Bean}: Spring interpreta cualquier parámetro/retorno
     * {@code Map<String, X>} como "recolecta todos los beans de tipo X" -- con {@code X=Object}
     * eso intenta inyectar literalmente todos los beans del contexto, incluyendo el propio
     * consumidor, causando una referencia circular.
     */
    private Map<String, Object> configAlgoritmoAlns() {
        return Map.ofEntries(
                Map.entry("maxIteraciones", 100), Map.entry("maxSinMejora", 100),
                Map.entry("minCantidadDestruccion", 3), Map.entry("maxCantidadDestruccion", 8),
                Map.entry("factorReaccion", 0.4), Map.entry("intervaloActualizacion", 10),
                Map.entry("temperaturaAceptacionSA", 150.0), Map.entry("tasaEnfriamientoSA", 0.999),
                Map.entry("epsilonMejoraRVND", 0.001), Map.entry("intervaloSPP", 20),
                Map.entry("puntajeMejorGlobal", 10.0), Map.entry("puntajeMejorActual", 5.0),
                Map.entry("puntajeAceptado", 2.0), Map.entry("pesoDistanciaShaw", 1.0),
                Map.entry("pesoTiempoShaw", 2.0));
    }
}
