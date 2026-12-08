package com.paqrap.exposicion;

import com.paqrap.PlanificadorFactory;
import com.paqrap.dominio.Almacen;
import com.paqrap.dominio.AlmacenCentral;
import com.paqrap.dominio.AlmacenIntermedio;
import com.paqrap.dominio.Averia;
import com.paqrap.dominio.Bloqueo;
import com.paqrap.dominio.Ciudad;
import com.paqrap.dominio.ConfiguracionOperacion;
import com.paqrap.dominio.ContextoProblema;
import com.paqrap.dominio.EstadoPedido;
import com.paqrap.dominio.EstadoUnidad;
import com.paqrap.dominio.Mantenimiento;
import com.paqrap.dominio.Nodo;
import com.paqrap.dominio.Pedido;
import com.paqrap.dominio.TipoAlgoritmo;
import com.paqrap.dominio.TipoArchivo;
import com.paqrap.dominio.TipoAveria;
import com.paqrap.dominio.TipoVehiculo;
import com.paqrap.dominio.UnidadTransporte;
import com.paqrap.entrada.CargaArchivo;
import com.paqrap.entrada.CargadorRecursos;
import com.paqrap.simulador.EjecucionEscenario;
import com.paqrap.simulador.GestorLogSimulacion;
import com.paqrap.simulador.OrquestadorOperacion;
import com.paqrap.simulador.SolicitudOperacion;
import com.paqrap.simulador.TipoEscenario;
import com.paqrap.simulador.TipoSolicitud;

import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Implementación de referencia de {@link ServicioPlanificacion}, respaldada por un
 * {@link OrquestadorOperacion} por ejecución de escenario.
 *
 * <p>Punto de integración natural para un futuro {@code @RestController} de Spring Boot (ver
 * {@code 61.std.java}): esta clase no depende de Spring, así que el controlador solo necesitaría
 * inyectarla y traducir HTTP &lt;-&gt; sus métodos.
 */
public class ServicioPlanificacionImpl implements ServicioPlanificacion {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(ServicioPlanificacionImpl.class);

    // No final: CAMBIO_CONFIGURACION_CIUDAD / CAMBIO_CONFIGURACION_OPERACION como ajuste inicial
    // (ver aplicarAjustesIniciales) remplazan estos dos por una instancia nueva -- son records
    // inmutables, así que "cambiarlos" significa reemplazar la referencia, igual que
    // OrquestadorOperacion.contextoProblema. Nunca se tocan una vez iniciado el ciclo periódico.
    private Ciudad ciudad;
    private ConfiguracionOperacion configuracionOperacion;
    private final List<TipoVehiculo> tiposVehiculo;
    private final List<Almacen> almacenes;
    private final List<UnidadTransporte> flota;
    private final TipoAlgoritmo algoritmoPorDefecto;
    private final Map<String, Object> configAlgoritmo;
    private final String carpetaLogs;
    /**
     * Carga bajo demanda pedidos/bloqueos/mantenimiento oficiales del curso a medida que el reloj
     * simulado los necesita (ver {@link OrquestadorOperacion#asegurarDatosOficialesCargados});
     * reemplaza la subida manual por API como flujo por defecto -- {@link #recibirArchivo} sigue
     * disponible como override manual para casos ad-hoc (p. ej. datos de prueba distintos a los
     * oficiales del curso), pero ya no es necesario en operación normal.
     */
    private final CargadorRecursos cargadorRecursos;
    private final RepositorioOperacion repositorioOperacion;

    private final List<Pedido> pedidosRecibidos = new CopyOnWriteArrayList<>();
    private final List<Bloqueo> bloqueosRecibidos = new CopyOnWriteArrayList<>();
    private final List<Mantenimiento> mantenimientosRecibidos = new CopyOnWriteArrayList<>();
    /** SHA-256 de las cargas manuales vigentes de este proceso (la BD guarda las de antes del reinicio). */
    private final java.util.Set<String> hashesCargados = ConcurrentHashMap.newKeySet();
    private final Map<String, OrquestadorOperacion> ejecuciones = new ConcurrentHashMap<>();
    private volatile String idEjecucionActiva;
    /**
     * Último valor visto de {@link OrquestadorOperacion#getCambiosConfiguracionAplicados()}: la
     * configuración maestra se persiste cuando un cambio en caliente se APLICA, no cuando se programa
     * (antes una solicitud para un instante futuro borraba la marca antes de aplicarse y nunca se guardaba).
     */
    private long cambiosConfiguracionPersistidos;
    /** Solicitudes de la ejecución activa, para el reporte final (también se guardan en BD). */
    private final Map<String, SolicitudRegistroDTO> solicitudesEjecucion = java.util.Collections
            .synchronizedMap(new java.util.LinkedHashMap<>());
    /** Ids de registro de las solicitudes en caliente aún sin procesar (misma instancia que se encola). */
    private final Map<SolicitudOperacion, String> idsSolicitudesEncoladas = java.util.Collections
            .synchronizedMap(new java.util.IdentityHashMap<>());
    /** Reportes ya armados que la BD no pudo guardar; se reintenta en cada consulta y al apagar. */
    private final Map<String, OrquestadorOperacion> reportesPendientesDeGuardar = new ConcurrentHashMap<>();

    public ServicioPlanificacionImpl(Ciudad ciudad, ConfiguracionOperacion configuracionOperacion,
            List<TipoVehiculo> tiposVehiculo, List<Almacen> almacenes, List<UnidadTransporte> flota,
            TipoAlgoritmo algoritmoPorDefecto, Map<String, Object> configAlgoritmo, String carpetaLogs,
            CargadorRecursos cargadorRecursos) {
        this(ciudad, configuracionOperacion, tiposVehiculo, almacenes, flota, algoritmoPorDefecto, configAlgoritmo,
                carpetaLogs, cargadorRecursos, RepositorioOperacion.EN_MEMORIA);
    }

    public ServicioPlanificacionImpl(Ciudad ciudad, ConfiguracionOperacion configuracionOperacion,
            List<TipoVehiculo> tiposVehiculo, List<Almacen> almacenes, List<UnidadTransporte> flota,
            TipoAlgoritmo algoritmoPorDefecto, Map<String, Object> configAlgoritmo, String carpetaLogs,
            CargadorRecursos cargadorRecursos, RepositorioOperacion repositorioOperacion) {
        this.ciudad = ciudad;
        this.configuracionOperacion = configuracionOperacion;
        this.tiposVehiculo = tiposVehiculo;
        this.almacenes = almacenes;
        this.flota = flota;
        this.algoritmoPorDefecto = algoritmoPorDefecto;
        this.configAlgoritmo = configAlgoritmo;
        this.carpetaLogs = carpetaLogs;
        this.cargadorRecursos = cargadorRecursos;
        this.repositorioOperacion = repositorioOperacion != null ? repositorioOperacion : RepositorioOperacion.EN_MEMORIA;
    }

    @Override
    public synchronized void recibirArchivo(ArchivoEntrada archivo) {
        recibirArchivo(archivo, null);
    }

    @Override
    public synchronized void recibirArchivo(ArchivoEntrada archivo, TipoArchivo tipoExplicito) {
        recibirArchivoConResumen(archivo, tipoExplicito);
    }

    @Override
    public synchronized ResumenIncorporacion recibirArchivoConResumen(ArchivoEntrada archivo, TipoArchivo tipoExplicito) {
        TipoArchivo tipo = tipoExplicito != null ? tipoExplicito : inferirTipoArchivo(archivo.nombreArchivo());
        YearMonth periodo = inferirPeriodo(archivo.nombreArchivo()).orElse(YearMonth.now());

        // Una carga con exactamente el mismo contenido que otra vigente se rechaza: antes los pedidos
        // se deduplicaban por id, pero los bloqueos y mantenimientos se duplicaban en silencio.
        String sha256 = sha256(archivo.contenido());
        if (hashesCargados.contains(sha256) || repositorioOperacion.existeImportacionManual(sha256)) {
            throw new IllegalArgumentException("El archivo " + archivo.nombreArchivo()
                    + " ya se cargó con este mismo contenido.");
        }

        // Prefijo propio por carga: los ids "PED-<periodo>-NNNN" de una carga manual chocaban con los
        // oficiales del mismo mes (y con cargas manuales ya limpiadas) y la BD los descartaba sin avisar.
        String idImportacion = java.util.UUID.randomUUID().toString();
        CargaArchivo carga = new CargaArchivo(archivo.nombreArchivo(), tipo, periodo,
                "MAN-" + idImportacion.substring(0, 8));
        carga.procesarArchivo(archivo.contenido());

        if (!carga.getErrores().isEmpty()) {
            throw new IllegalArgumentException("El archivo " + archivo.nombreArchivo() + " tiene "
                    + carga.getErrores().size() + " línea(s) inválida(s): " + carga.getErrores().get(0).tipoError());
        }

        List<Pedido> nuevosPedidos = new ArrayList<>(carga.getPedidos());
        List<Mantenimiento> nuevosMantenimientos = new ArrayList<>();
        for (var pendiente : carga.getMantenimientosPendientes()) {
            resolverMantenimientosBimensuales(pendiente, nuevosMantenimientos);
        }

        // Primero la BD (todo o nada) y recién después la memoria: si la BD falla, la carga no queda
        // a medias visible solo en este proceso.
        repositorioOperacion.guardarImportacionManual(new RepositorioOperacion.ImportacionArchivo(idImportacion,
                tipo.name(), archivo.nombreArchivo(), periodo.getYear(), periodo.getMonthValue(), sha256,
                carga.getTotalRegistros()), nuevosPedidos, carga.getBloqueos(), carga.getMantenimientosPendientes());

        hashesCargados.add(sha256);
        pedidosRecibidos.addAll(nuevosPedidos);
        bloqueosRecibidos.addAll(carga.getBloqueos());
        mantenimientosRecibidos.addAll(nuevosMantenimientos);

        // Si ya hay una ejecución activa (p. ej. DIA_A_DIA), incorporar los datos en caliente
        OrquestadorOperacion activo = ejecucionActivaOrquestador();
        if (activo != null && esEjecucionActiva(activo.getEjecucionActual())) {
            ResumenIncorporacion resumen = activo.incorporarDatos(nuevosPedidos, carga.getBloqueos(), nuevosMantenimientos);
            if (resumen.vencidos() > 0 || resumen.anterioresAlInicio() > 0) {
                log.info("Carga {} en curso: {} pedido(s) vencidos y {} anteriores al inicio no se incorporaron.",
                        archivo.nombreArchivo(), resumen.vencidos(), resumen.anterioresAlInicio());
            }
            return resumen;
        }
        return null;
    }

    @Override
    public synchronized void limpiarArchivosCargados() {
        repositorioOperacion.limpiarDatosManuales();
        pedidosRecibidos.clear();
        bloqueosRecibidos.clear();
        mantenimientosRecibidos.clear();
        hashesCargados.clear();
        log.info("Archivos de pedidos, bloqueos y mantenimientos limpiados.");
    }

    @Override
    public List<RepositorioOperacion.ImportacionVigente> listarArchivosCargados() {
        return repositorioOperacion.listarImportaciones();
    }

    @Override
    public synchronized void borrarArchivoCargado(String idImportacion) {
        String origen = repositorioOperacion.borrarImportacion(idImportacion);
        if (origen == null) {
            throw new IllegalArgumentException("Ese archivo ya no está cargado.");
        }
        // Las listas en memoria no saben de qué carga vino cada dato: se vacían y la próxima
        // simulación vuelve a leer de la BD solo las cargas manuales vigentes.
        pedidosRecibidos.clear();
        bloqueosRecibidos.clear();
        mantenimientosRecibidos.clear();
        hashesCargados.clear();
        log.info("Archivo cargado {} ({}) borrado.", idImportacion, origen);
    }

    @Override
    public synchronized void limpiarTodosLosDatos() {
        repositorioOperacion.limpiarTodosLosDatos();
        pedidosRecibidos.clear();
        bloqueosRecibidos.clear();
        mantenimientosRecibidos.clear();
        hashesCargados.clear();
        log.warn("Se borraron TODOS los datos de entrada (también los estándar precargados).");
    }

    /**
     * Instantáneas inmutables del último lote cerrado, armadas en el hilo del orquestador (ver
     * {@link OrquestadorOperacion#setAlCerrarLote}). Las consultas las devuelven tal cual en vez de
     * leer los objetos mutables del dominio mientras un lote está a medio calcular -- eso producía
     * estados a medias (vehículos en ruta sin ruta activa, mitad de la flota ya movida).
     */
    private volatile EstadoOperacionDTO estadoPublicado;
    private volatile List<PedidoDTO> pedidosPublicados;
    /** Subconjunto PENDIENTE de pedidosPublicados (alertas de SLA sin recorrer todo el historial). */
    private volatile List<PedidoDTO> pedidosPendientesPublicados = List.of();
    private record CierrePublicado(EstadoOperacionDTO estado, List<PedidoDTO> pedidos) {}
    private final Map<String, CierrePublicado> planificacionesEstables = new ConcurrentHashMap<>();
    private final Map<String, ReporteSimulacionDTO> reportesFinales = new ConcurrentHashMap<>();

    /** Lotes que se conservan para que el visualizador recupere los que no le llegaron. */
    private static final int LOTES_CONSERVADOS = 12;
    private final java.util.ArrayDeque<EstadoOperacionDTO> ultimosLotes = new java.util.ArrayDeque<>();
    private long secuenciaPublicacion;
    /** Pedidos tal como se publicaron la última vez, para enviar solo los que cambian. */
    private Map<String, PedidoDTO> pedidosAnteriores = new java.util.HashMap<>();
    private final List<java.util.function.Consumer<EstadoOperacionDTO>> oyentes = new CopyOnWriteArrayList<>();
    private int lotesPrecalculados = 1;

    /** Lotes calculados de inmediato al iniciar cada escenario (ver OrquestadorOperacion.setLotesPrecalculados). */
    public void setLotesPrecalculados(int lotesPrecalculados) {
        this.lotesPrecalculados = lotesPrecalculados;
    }

    @Override
    public void suscribirPublicaciones(java.util.function.Consumer<EstadoOperacionDTO> oyente) {
        oyentes.add(oyente);
    }

    private final List<java.util.function.Consumer<AvisoOperacionDTO>> oyentesAvisos = new CopyOnWriteArrayList<>();

    @Override
    public void suscribirAvisos(java.util.function.Consumer<AvisoOperacionDTO> oyente) {
        oyentesAvisos.add(oyente);
    }

    private void avisar(AvisoOperacionDTO aviso) {
        for (var oyente : oyentesAvisos) {
            try {
                oyente.accept(aviso);
            } catch (RuntimeException ex) {
                log.warn("Un oyente de avisos falló: {}", ex.getMessage());
            }
        }
    }

    /** Calendario y averías de la última ejecución publicada (se copian al cerrar cada lote). */
    private volatile List<MantenimientoDTO> mantenimientosPublicados = List.of();
    private volatile List<AveriaRegistroDTO> averiasPublicadas = List.of();

    @Override
    public List<MantenimientoDTO> consultarMantenimientos(LocalDateTime desde, LocalDateTime hasta) {
        return mantenimientosPublicados.stream()
                .filter(m -> desde == null || m.fin().isAfter(desde))
                .filter(m -> hasta == null || m.inicio().isBefore(hasta))
                .toList();
    }

    @Override
    public List<AveriaRegistroDTO> consultarHistorialAverias() {
        return averiasPublicadas;
    }

    @Override
    public List<EstadoOperacionDTO> consultarLotesDesde(long desde) {
        synchronized (ultimosLotes) {
            return ultimosLotes.stream().filter(e -> e.secuencia() >= desde).toList();
        }
    }

    @Override
    public PaginaPedidosDTO consultarHistorialPedidos(String estado, String texto, LocalDateTime desde,
            LocalDateTime hasta, int pagina, int tamano) {
        List<PedidoDTO> fuente = pedidosPublicados != null ? pedidosPublicados : List.of();
        String buscado = texto == null ? null : texto.trim().toLowerCase();
        List<PedidoDTO> filtrados = fuente.stream()
                .filter(p -> estado == null || p.estado().equalsIgnoreCase(estado))
                .filter(p -> buscado == null || buscado.isEmpty() || p.idPedido().toLowerCase().contains(buscado)
                        || p.idCliente().toLowerCase().contains(buscado))
                .filter(p -> desde == null || !p.fechaIngreso().isBefore(desde))
                .filter(p -> hasta == null || !p.fechaIngreso().isAfter(hasta))
                .sorted(Comparator.comparing(PedidoDTO::fechaIngreso).reversed())
                .toList();
        int tam = Math.max(1, Math.min(tamano, 500));
        int desdeIdx = Math.min(filtrados.size(), Math.max(0, pagina) * tam);
        return new PaginaPedidosDTO(filtrados.size(), Math.max(0, pagina), tam,
                filtrados.subList(desdeIdx, Math.min(filtrados.size(), desdeIdx + tam)));
    }

    private void publicarEstado(OrquestadorOperacion orquestador) {
        String id = orquestador.getEjecucionActual().getIdEjecucion();
        EstadoOperacionDTO publicadoActual = estadoPublicado;
        if (orquestador.fueLoteInterrumpido() && publicadoActual != null && id.equals(publicadoActual.idEjecucion())) {
            // El lote en curso fue abortado al detener: reutilizamos el último snapshot consistente
            // publicado en vez de leer objetos del dominio que pudieron quedar a medio modificar.
            CierrePublicado cierreLimpio = new CierrePublicado(publicadoActual, pedidosPublicados);
            if (orquestador.getEjecucionActual().getFinReal() != null && !reportesFinales.containsKey(id)) {
                ReporteSimulacionDTO reporte = crearReporte(orquestador, cierreLimpio);
                if (reportesFinales.putIfAbsent(id, reporte) == null) {
                    reportesPendientesDeGuardar.put(id, orquestador);
                    guardarReportePendiente(id);
                }
            }
            return;
        }
        ContextoProblema contexto = orquestador.getContextoProblema();
        // Solo se vuelven a convertir los pedidos que todavía pueden cambiar: uno ENTREGADA ya no
        // cambia nunca, así que se reutiliza su DTO. Antes se convertían y comparaban TODOS los
        // pedidos de la ejecución en cada lote (trabajo proporcional al total acumulado: en un
        // colapso de meses, decenas de miles de DTO cada 5 s).
        List<PedidoDTO> cambiados = new ArrayList<>();
        List<PedidoDTO> todos = new ArrayList<>(pedidosAnteriores.size() + 64);
        List<PedidoDTO> pendientes = new ArrayList<>();
        for (Pedido pedido : orquestador.getPedidosRecibidos()) {
            PedidoDTO previo = pedidosAnteriores.get(pedido.getIdPedido());
            PedidoDTO actual = previo != null && "ENTREGADA".equals(previo.estado()) ? previo
                    : EnsambladorRespuestas.aPedidoDTO(pedido);
            if (actual != previo) {
                if (!actual.equals(previo)) {
                    cambiados.add(actual);
                }
                pedidosAnteriores.put(actual.idPedido(), actual);
            }
            todos.add(actual);
            if ("PENDIENTE".equals(actual.estado())) {
                pendientes.add(actual);
            }
        }
        pedidosPublicados = java.util.Collections.unmodifiableList(todos);
        pedidosPendientesPublicados = java.util.Collections.unmodifiableList(pendientes);
        // Se copian aquí, en el hilo del orquestador, que es el único que hace crecer el calendario.
        List<com.paqrap.dominio.Mantenimiento> calendario = orquestador.getMantenimientos();
        if (calendario.size() != mantenimientosPublicados.size()) {
            mantenimientosPublicados = calendario.stream()
                    .map(m -> new MantenimientoDTO(m.vehiculoAfectado().getIdUnidad(),
                            m.vehiculoAfectado().getTipoVehiculo().getId(), m.fechaInicio(), m.fechaFinCalculada()))
                    .sorted(Comparator.comparing(MantenimientoDTO::inicio))
                    .toList();
        }
        averiasPublicadas = orquestador.getHistorialAverias().stream().map(ServicioPlanificacionImpl::aAveriaDTO).toList();
        estadoPublicado = EnsambladorRespuestas.ensamblarEstado(contexto, orquestador.getUltimasRutas(),
                orquestador.getUltimosEventos(), orquestador.getAnclaUltimoLote(), orquestador.getReporte())
                .conEjecucion(orquestador.getEjecucionActual().getIdEjecucion())
                .conPublicacion(++secuenciaPublicacion, cambiados)
                .conReloj(orquestador.getReloj());
        synchronized (ultimosLotes) {
            ultimosLotes.addLast(estadoPublicado);
            while (ultimosLotes.size() > LOTES_CONSERVADOS) {
                ultimosLotes.removeFirst();
            }
        }
        for (var oyente : oyentes) {
            try {
                oyente.accept(estadoPublicado);
            } catch (RuntimeException ex) {
                log.warn("Un oyente de publicaciones falló: {}", ex.getMessage());
            }
        }
        CierrePublicado cierre = new CierrePublicado(estadoPublicado, pedidosPublicados);
        // El lote que produce el colapso no reemplaza la última planificación sin incumplimientos.
        if (orquestador.getAnclaUltimoLote() != null && orquestador.getEjecucionActual().getEstado()
                != com.paqrap.simulador.EstadoEjecucion.DETENIDA_POR_INCUMPLIMIENTO) {
            planificacionesEstables.put(id, cierre);
        }
        if (orquestador.getEjecucionActual().getFinReal() != null) {
            // Antes: computeIfAbsent con la escritura a BD adentro. Si la BD fallaba, el reporte se
            // perdía también en memoria; y la E/S corría bajo el candado interno del mapa.
            if (!reportesFinales.containsKey(id)) {
                ReporteSimulacionDTO reporte = crearReporte(orquestador, cierre);
                if (reportesFinales.putIfAbsent(id, reporte) == null) {
                    reportesPendientesDeGuardar.put(id, orquestador);
                    guardarReportePendiente(id);
                }
            }
        } else {
            try {
                repositorioOperacion.registrarLatido(id, cierre.estado().marcaTiempoActual());
            } catch (RuntimeException ex) {
                log.warn("No se pudo registrar el latido de la ejecución {}: {}", id, ex.getMessage());
            }
        }
        long aplicados = orquestador.getCambiosConfiguracionAplicados();
        if (aplicados != cambiosConfiguracionPersistidos) {
            cambiosConfiguracionPersistidos = aplicados;
            this.configuracionOperacion = contexto.configuracionOperacion();
            try {
                repositorioOperacion.guardarConfiguracionMaestra(ciudad, configuracionOperacion, tiposVehiculo,
                        almacenes, flota);
            } catch (RuntimeException ex) {
                log.error("No se pudo guardar la configuración tras un cambio en caliente: {}", ex.getMessage());
            }
        }
    }

    /**
     * Guarda en BD (estado final + reporte, en una transacción) un reporte ya armado en memoria.
     * Si falla queda pendiente y se reintenta al consultar reportes y al apagar el backend.
     */
    private boolean guardarReportePendiente(String idEjecucion) {
        OrquestadorOperacion orquestador = reportesPendientesDeGuardar.get(idEjecucion);
        ReporteSimulacionDTO reporte = reportesFinales.get(idEjecucion);
        if (orquestador == null || reporte == null) {
            return true;
        }
        try {
            repositorioOperacion.finalizarEjecucion(orquestador.getEjecucionActual(), reporte.motivoFinalizacion(),
                    reporte.finSimulado(), reporte);
            reportesPendientesDeGuardar.remove(idEjecucion);
            return true;
        } catch (RuntimeException ex) {
            log.error("No se pudo guardar el reporte final de la ejecución {} (se reintentará): {}", idEjecucion,
                    ex.getMessage());
            return false;
        }
    }

    private void reintentarReportesPendientes() {
        reportesPendientesDeGuardar.keySet().forEach(this::guardarReportePendiente);
    }

    private static AveriaRegistroDTO aAveriaDTO(OrquestadorOperacion.RegistroAveria a) {
        return new AveriaRegistroDTO(a.idUnidad(), a.tipoVehiculo(), a.tipo().name(), a.inicio(), a.finEstimado(),
                a.trasladoAlmacen(), a.x(), a.y());
    }

    private ReporteSimulacionDTO crearReporte(OrquestadorOperacion orquestador, CierrePublicado cierre) {
        var ejecucion = orquestador.getEjecucionActual();
        var estable = planificacionesEstables.get(ejecucion.getIdEjecucion());
        var fin = cierre.estado().marcaTiempoActual();
        List<SolicitudRegistroDTO> solicitudes;
        synchronized (solicitudesEjecucion) {
            solicitudes = List.copyOf(solicitudesEjecucion.values());
        }
        return new ReporteSimulacionDTO(ejecucion.getIdEjecucion(), ejecucion.getTipoEscenario().name(),
                orquestador.getMotivoFinalizacion(), ejecucion.getInicioReal(), ejecucion.getFinReal(),
                java.time.Duration.between(ejecucion.getInicioReal(), ejecucion.getFinReal()).toMillis(),
                ejecucion.getFechaInicioSimulada(), fin,
                java.time.Duration.between(ejecucion.getFechaInicioSimulada(), fin).toMillis(),
                cierre.estado(), cierre.pedidos(), estable != null ? estable.estado() : null,
                estable != null ? estable.pedidos() : List.of(),
                orquestador.getHistorialAverias().stream().map(ServicioPlanificacionImpl::aAveriaDTO).toList(),
                solicitudes);
    }

    @Override
    public ReporteSimulacionDTO consultarReporteFinal(String idEjecucion) {
        reintentarReportesPendientes();
        var conservado = reportesFinales.get(idEjecucion);
        if (conservado != null) return conservado;
        var desdeRepo = repositorioOperacion.consultarReporteFinal(idEjecucion);
        if (desdeRepo.isPresent()) return desdeRepo.get();
        if (!ejecuciones.containsKey(idEjecucion)) {
            var historica = repositorioOperacion.consultarEjecucionHistorica(idEjecucion);
            if (historica.isPresent()
                    && historica.get().getEstado() == com.paqrap.simulador.EstadoEjecucion.INTERRUMPIDA) {
                throw new IllegalStateException("La ejecución se interrumpió por un reinicio del servidor sin apagado "
                        + "ordenado; no tiene reporte final.");
            }
        }
        var orquestador = orquestadorDe(idEjecucion);
        synchronized (orquestador) {
            var reporte = reportesFinales.get(idEjecucion);
            if (reporte == null) throw new IllegalStateException("El reporte estará disponible al finalizar la ejecución.");
            return reporte;
        }
    }

    @Override
    public List<RutaDTO> consultarRutasVigentes() {
        OrquestadorOperacion orquestador = ejecucionActivaOrquestador();
        if (orquestador == null) {
            return List.of();
        }
        EstadoOperacionDTO publicado = estadoPublicado;
        if (publicado != null) {
            return publicado.rutas();
        }
        ContextoProblema contexto = orquestador.getContextoProblema();
        return orquestador.getUltimasRutas().stream()
                .map(r -> EnsambladorRespuestas.aRutaDTO(r, contexto.ciudad(), contexto.bloqueos(), contexto.marcaTiempoActual()))
                .toList();
    }

    @Override
    public EstadoOperacionDTO consultarEstadoOperacion() {
        OrquestadorOperacion orquestador = ejecucionActivaOrquestador();
        if (orquestador == null) {
            ContextoProblema contextoVacio = new ContextoProblema(LocalDateTime.now(), List.of(), List.of(),
                    List.of(), almacenes, flota, ciudad, configuracionOperacion);
            return EnsambladorRespuestas.ensamblarEstado(contextoVacio, List.of(), List.of(), LocalDateTime.now(),
                    new com.paqrap.simulador.ReporteDesempeno());
        }
        EstadoOperacionDTO publicado = estadoPublicado;
        if (publicado != null) {
            return publicado;
        }
        // Antes de que cierre el primer lote todavía no hay instantánea publicada.
        return EnsambladorRespuestas.ensamblarEstado(orquestador.getContextoProblema(), orquestador.getUltimasRutas(),
                orquestador.getUltimosEventos(), orquestador.getAnclaUltimoLote(), orquestador.getReporte())
                .conEjecucion(orquestador.getEjecucionActual().getIdEjecucion());
    }

    @Override
    public ConfiguracionActualDTO consultarConfiguracionActual() {
        // Bug real corregido: CAMBIO_CONFIGURACION_OPERACION "en caliente" (ver
        // OrquestadorOperacion.aplicarCambioConfiguracionOperacion) reemplaza la referencia
        // (inmutable, record) DENTRO de contextoProblema del orquestador activo -- nunca toca este
        // campo `configuracionOperacion`, que solo cambia vía ajustesIniciales (antes de arrancar).
        // Sin esto, GET /configuracion seguía devolviendo el valor de ANTES del cambio en caliente
        // mientras la ejecución seguía corriendo con el valor nuevo -- confirmado en vivo: el
        // ConfigModal reabierto durante una ejecución mostraba el turno/refrigerio viejo, y un
        // segundo ajuste sobre el mismo campo se calculaba como diff contra ese valor viejo.
        OrquestadorOperacion activo = ejecucionActivaOrquestador();
        ConfiguracionOperacion operacionVigente = activo != null
                ? activo.getContextoProblema().configuracionOperacion()
                : configuracionOperacion;
        return configuracionCon(operacionVigente);
    }

    private ConfiguracionActualDTO configuracionCon(ConfiguracionOperacion operacionVigente) {
        return new ConfiguracionActualDTO(
                EnsambladorRespuestas.aCiudadDTO(ciudad),
                EnsambladorRespuestas.aConfiguracionOperacionDTO(operacionVigente),
                tiposVehiculo.stream()
                        .map(tv -> EnsambladorRespuestas.aTipoVehiculoDTO(tv, (int) flota.stream()
                                .filter(u -> u.getTipoVehiculo().getId().equalsIgnoreCase(tv.getId()))
                                .count()))
                        .toList(),
                almacenes.stream().map(EnsambladorRespuestas::aAlmacenDTO).toList());
    }

    @Override
    public List<PedidoDTO> consultarPedidos(FiltroPedidos filtro) {
        String estadoFiltro = filtro != null ? filtro.estado() : null;
        List<PedidoDTO> publicados = ejecucionActivaOrquestador() != null ? pedidosPublicados : null;
        if (publicados != null) {
            if (estadoFiltro == null) {
                return publicados; // ya es inmutable: sin copiar la lista completa en cada consulta
            }
            if ("PENDIENTE".equalsIgnoreCase(estadoFiltro)) {
                return pedidosPendientesPublicados;
            }
            return publicados.stream()
                    .filter(p -> estadoFiltro == null || p.estado().equalsIgnoreCase(estadoFiltro))
                    .toList();
        }
        List<Pedido> fuente = pedidosActuales();
        return fuente.stream()
                .filter(p -> estadoFiltro == null || p.getEstado().name().equalsIgnoreCase(estadoFiltro))
                .map(EnsambladorRespuestas::aPedidoDTO)
                .toList();
    }

    @Override
    public EjecucionEscenario seleccionarEscenario(TipoEscenario tipo, LocalDateTime fechaInicioSimulada) {
        return seleccionarEscenario(tipo, fechaInicioSimulada, List.of());
    }

    @Override
    public EjecucionEscenario seleccionarEscenario(TipoEscenario tipo, LocalDateTime fechaInicioSimulada,
            List<SolicitudOperacion> ajustesIniciales) {
        ParametrosOrquestacion defaults = defaultsPara(tipo);
        return seleccionarEscenario(tipo, fechaInicioSimulada, defaults.sa(), defaults.ta(), defaults.k(),
                defaults.tiempoMaximoComputoSegundos(), ajustesIniciales);
    }

    @Override
    public synchronized EjecucionEscenario seleccionarEscenario(TipoEscenario tipo, LocalDateTime fechaInicioSimulada,
            float sa, float ta, float k, float tiempoMaximoComputoSegundos,
            List<SolicitudOperacion> ajustesIniciales) {
        OrquestadorOperacion orquestadorActivo = ejecucionActivaOrquestador();
        if (orquestadorActivo != null && esEjecucionActiva(orquestadorActivo.getEjecucionActual())) {
            // Solo puede existir una ejecución a la vez en toda la aplicación, sin importar desde
            // qué dispositivo se llame: si ya hay una en curso (o pausada), esta llamada se "une"
            // a ella devolviéndola tal cual, en vez de levantar una segunda instancia independiente
            // corriendo en paralelo (que competiría por CPU y dejaría a los distintos dispositivos
            // viendo estados distintos). Los ajustesIniciales de ESTA llamada se descartan en
            // silencio en ese caso -- solo aplican al arranque de una ejecución genuinamente nueva.
            return orquestadorActivo.getEjecucionActual();
        }

        // Esperar al cierre del lote anterior antes de reutilizar flota y almacenes.
        ejecuciones.values().forEach(OrquestadorOperacion::detener);
        reintentarReportesPendientes();
        reiniciarFlotaYAlmacenes(fechaInicioSimulada);
        List<SolicitudRegistroDTO> ajustesRegistrados = aplicarAjustesIniciales(ajustesIniciales, fechaInicioSimulada);

        boolean esDiaADia = tipo == TipoEscenario.DIA_A_DIA;

        List<Pedido> pedidosPendientes;
        List<Bloqueo> bloqueosFuente;
        List<Mantenimiento> mantenimientosFuente;
        if (esDiaADia) {
            pedidosPendientes = List.of();
            bloqueosFuente = List.of();
            mantenimientosFuente = List.of();
        } else {
            List<Pedido> pedidosFuente = !pedidosRecibidos.isEmpty()
                    ? pedidosRecibidos
                    : repositorioOperacion.obtenerPedidosManuales();
            pedidosPendientes = pedidosFuente.stream()
                    .map(p -> new Pedido(p.getIdPedido(), p.getIdCliente(), p.getDestino(),
                            p.getCantidadSolicitada(), p.getHorasLimite(), p.getFechaIngreso()))
                    .toList();

            bloqueosFuente = !bloqueosRecibidos.isEmpty()
                    ? bloqueosRecibidos
                    : repositorioOperacion.obtenerBloqueosManuales();

            mantenimientosFuente = new ArrayList<>(mantenimientosRecibidos);
            if (mantenimientosFuente.isEmpty()) {
                for (var pendiente : repositorioOperacion.obtenerMantenimientosManuales()) {
                    resolverMantenimientosBimensuales(pendiente, mantenimientosFuente);
                }
            }
        }

        // Nótese que aquí se pasa el universo COMPLETO de bloqueos recibidos, sin recortar: el
        // recorte al horizonte relevante lo hace OrquestadorOperacion en cada lote (ver
        // OrquestadorOperacion.bloqueosDelLote), porque la ventana relevante se desplaza a medida
        // que avanza el reloj simulado y llegan pedidos nuevos -- recortar aquí, una sola vez,
        // dejaría fuera bloqueos que sí aplican a pedidos que todavía no existen en este instante.
        ContextoProblema contextoInicial = new ContextoProblema(fechaInicioSimulada, pedidosPendientes,
                List.copyOf(bloqueosFuente), List.copyOf(mantenimientosFuente), almacenes, flota, ciudad,
                configuracionOperacion);

        var planificador = PlanificadorFactory.crear(algoritmoPorDefecto, configAlgoritmo, tiempoMaximoComputoSegundos);
        var gestorLog = new GestorLogSimulacion(carpetaLogs, false);
        CargadorRecursos cargadorParaEjecucion = esDiaADia ? null : cargadorRecursos;
        OrquestadorOperacion orquestador = new OrquestadorOperacion(planificador, gestorLog, sa, ta, k,
                tiempoMaximoComputoSegundos, contextoInicial, cargadorParaEjecucion);

        // Se registra ANTES de iniciar el ciclo: el primer lote corre de inmediato (delay 0).
        estadoPublicado = null;
        pedidosPublicados = null;
        pedidosPendientesPublicados = List.of();
        mantenimientosPublicados = List.of();
        averiasPublicadas = List.of();
        pedidosAnteriores = new java.util.HashMap<>();
        secuenciaPublicacion = 0;
        synchronized (ultimosLotes) {
            ultimosLotes.clear();
        }
        orquestador.setLotesPrecalculados(lotesPrecalculados);
        orquestador.setAlCerrarLote(() -> publicarEstado(orquestador));
        orquestador.setAlCambiarReloj(reloj -> avisar(new AvisoOperacionDTO("RELOJ",
                orquestador.getEjecucionActual().getIdEjecucion(), reloj, null, null)));
        cambiosConfiguracionPersistidos = 0;
        solicitudesEjecucion.clear();
        idsSolicitudesEncoladas.clear();
        ajustesRegistrados.forEach(s -> solicitudesEjecucion.put(s.id(), s));
        // Se registra la ejecución (con la foto de la configuración ya ajustada) antes de su primer
        // lote, y enseguida los ajustes iniciales y las averías de arranque, que apuntan a ella.
        ConfiguracionActualDTO fotoConfiguracion = configuracionCon(configuracionOperacion);
        orquestador.setAlIniciar(ejecucionNueva -> {
            repositorioOperacion.registrarInicioEjecucion(ejecucionNueva, ta, algoritmoPorDefecto.name(),
                    fotoConfiguracion);
            ajustesRegistrados.forEach(s -> registrarSolicitudSegura(ejecucionNueva.getIdEjecucion(), s));
            orquestador.getHistorialAverias()
                    .forEach(a -> repositorioOperacion.registrarAveria(ejecucionNueva.getIdEjecucion(), aAveriaDTO(a)));
        });
        orquestador.setAlRegistrarAveria(a -> repositorioOperacion
                .registrarAveria(orquestador.getEjecucionActual().getIdEjecucion(), aAveriaDTO(a)));
        orquestador.setAlProcesarSolicitud(procesada -> {
            String idRegistro = idsSolicitudesEncoladas.remove(procesada.solicitud());
            SolicitudRegistroDTO previa = idRegistro != null ? solicitudesEjecucion.get(idRegistro) : null;
            if (previa == null) {
                return;
            }
            SolicitudRegistroDTO resultado = previa.conResultado(procesada.aplicada() ? "APLICADA" : "DESCARTADA",
                    procesada.detalle(), orquestador.getContextoProblema().marcaTiempoActual());
            solicitudesEjecucion.put(idRegistro, resultado);
            repositorioOperacion.actualizarSolicitud(resultado);
        });

        EjecucionEscenario ejecucion = orquestador.iniciarCicloPeriodico(tipo);
        // Llegar aquí implica que ninguna ejecución previa sigue activa (ver el chequeo de arriba):
        // se descartan para no retener indefinidamente su ContextoProblema (meses de pedidos,
        // bloqueos, historial de rutas) -- antes se acumulaban una por cada corrida del proceso.
        ejecuciones.clear();
        ejecuciones.put(ejecucion.getIdEjecucion(), orquestador);
        idEjecucionActiva = ejecucion.getIdEjecucion();
        return ejecucion;
    }

    /**
     * Bug real corregido (confirmado en vivo): {@code flota}/{@code almacenes} son los MISMOS
     * objetos mutables compartidos durante toda la vida del proceso (ver el constructor, son
     * {@code final} inyectados una sola vez) -- sin este reset, una ejecución nueva heredaba en
     * silencio la posición/estado de cada {@link UnidadTransporte} y el stock de cada
     * {@link AlmacenIntermedio} justo en el punto donde una ejecución ANTERIOR (ya detenida) los
     * había dejado, en vez de arrancar desde un estado limpio. Con pruebas cortas (iniciar/detener
     * rápido) esto era casi invisible -- los vehículos apenas se habían alejado del Central --
     * dando la falsa impresión de "siempre una posición por defecto", cuando en realidad arrastraba
     * el estado real (parcial) de la corrida anterior.
     */
    private void reiniciarFlotaYAlmacenes(LocalDateTime fechaInicioSimulada) {
        Nodo posicionCentral = almacenes.stream()
                .filter(AlmacenCentral.class::isInstance)
                .findFirst()
                .map(Almacen::getPosicion)
                .orElseThrow(() -> new IllegalStateException("No hay almacén central configurado"));
        LocalDateTime inicioTurno = configuracionOperacion.inicioTurnoQueContiene(fechaInicioSimulada);
        flota.forEach(unidad -> unidad.reiniciarParaNuevaEjecucion(posicionCentral, inicioTurno));
        almacenes.stream()
                .filter(AlmacenIntermedio.class::isInstance)
                .map(AlmacenIntermedio.class::cast)
                .forEach(almacen -> almacen.recargar(fechaInicioSimulada));
    }

    /**
     * Aplica {@code ajustes} directamente sobre el estado compartido ({@code tiposVehiculo},
     * {@code almacenes}, {@code flota}, {@code ciudad}, {@code configuracionOperacion}) ANTES de
     * construir el {@code ContextoProblema} inicial -- mismo catálogo de {@link TipoSolicitud} que
     * {@code OrquestadorOperacion.aplicarSolicitudesVencidas} para los cambios "en caliente", pero
     * sin esa restricción horaria (todos se aplican ya, en {@code fechaInicioSimulada}) y sin la
     * lógica de "abandonar ruta en curso" (no puede haber ninguna todavía: esto corre antes del
     * primer lote). {@code CAMBIO_CONFIGURACION_CIUDAD} SÍ se permite aquí (a diferencia de
     * {@link #programarSolicitud}): ningún vehículo/almacén/pedido depende todavía de la ciudad
     * vigente, así que no hay riesgo de invalidar posiciones ya comprometidas.
     *
     * <p>Cada ajuste se aísla en su propio try/catch (mismo motivo que la versión "en caliente":
     * uno mal formado no debe impedir que los demás se apliquen ni abortar el arranque del
     * escenario).
     */
    private List<SolicitudRegistroDTO> aplicarAjustesIniciales(List<SolicitudOperacion> ajustes,
            LocalDateTime fechaInicioSimulada) {
        List<SolicitudRegistroDTO> registrados = new ArrayList<>();
        for (SolicitudOperacion ajuste : ajustes) {
            String valorAnterior = valorVigente(ajuste.tipoSolicitud(), ajuste.entidadObjetivo());
            String estado = "APLICADA";
            String detalle = null;
            try {
                switch (ajuste.tipoSolicitud()) {
                    case AVERIA -> aplicarAveriaInicial(ajuste, fechaInicioSimulada);
                    case CAMBIO_VELOCIDAD -> tiposVehiculo.stream()
                            .filter(tv -> tv.getId().equalsIgnoreCase(ajuste.entidadObjetivo()))
                            .forEach(tv -> tv.setVelocidadKmH(Double.parseDouble(ajuste.valorNuevo())));
                    case CAMBIO_CAPACIDAD -> tiposVehiculo.stream()
                            .filter(tv -> tv.getId().equalsIgnoreCase(ajuste.entidadObjetivo()))
                            .forEach(tv -> tv.setCapacidad(Integer.parseInt(ajuste.valorNuevo())));
                    case CAMBIO_CAPACIDAD_ALMACEN -> almacenes.stream()
                            .filter(AlmacenIntermedio.class::isInstance)
                            .map(AlmacenIntermedio.class::cast)
                            .filter(a -> a.getNombre().equalsIgnoreCase(ajuste.entidadObjetivo()))
                            .forEach(a -> a.setCapacidadMaxima(Integer.parseInt(ajuste.valorNuevo())));
                    case CAMBIO_FRECUENCIA_RECARGA -> almacenes.stream()
                            .filter(AlmacenIntermedio.class::isInstance)
                            .map(AlmacenIntermedio.class::cast)
                            .filter(a -> a.getNombre().equalsIgnoreCase(ajuste.entidadObjetivo()))
                            .forEach(a -> a.setFrecuenciaRecargaHoras(Double.parseDouble(ajuste.valorNuevo())));
                    case CAMBIO_POSICION_ALMACEN -> aplicarCambioPosicionAlmacenInicial(ajuste);
                    case CAMBIO_CANTIDAD_VEHICULOS -> aplicarCambioCantidadVehiculosInicial(ajuste, fechaInicioSimulada);
                    case CAMBIO_CONFIGURACION_CIUDAD -> aplicarCambioConfiguracionCiudadInicial(ajuste);
                    case CAMBIO_CONFIGURACION_OPERACION -> aplicarCambioConfiguracionOperacionInicial(ajuste);
                }
            } catch (Exception ex) {
                estado = "DESCARTADA";
                detalle = ex.getMessage();
                log.error("Ajuste inicial {} sobre {} descartado por error al aplicarlo: {}", ajuste.tipoSolicitud(),
                        ajuste.entidadObjetivo(), ex.getMessage());
            }
            registrados.add(new SolicitudRegistroDTO(java.util.UUID.randomUUID().toString(),
                    ajuste.tipoSolicitud().name(), ajuste.entidadObjetivo(), valorAnterior, ajuste.valorNuevo(),
                    fechaInicioSimulada, estado, detalle, fechaInicioSimulada));
        }
        if (!ajustes.isEmpty()) {
            // Fuera del try por ajuste, pero sin abortar el arranque: antes un fallo de la BD aquí
            // respondía 500 con la configuración en memoria ya cambiada. Ahora la ejecución arranca
            // con los ajustes y la BD se pone al día en el próximo guardado.
            try {
                repositorioOperacion.guardarConfiguracionMaestra(ciudad, configuracionOperacion, tiposVehiculo,
                        almacenes, flota);
            } catch (RuntimeException ex) {
                log.error("No se pudo guardar la configuración con los ajustes iniciales: {}", ex.getMessage());
            }
        }
        return registrados;
    }

    private void registrarSolicitudSegura(String idEjecucion, SolicitudRegistroDTO solicitud) {
        try {
            repositorioOperacion.registrarSolicitud(idEjecucion, solicitud);
        } catch (RuntimeException ex) {
            log.error("No se pudo registrar la solicitud {} de la ejecución {}: {}", solicitud.tipoSolicitud(),
                    idEjecucion, ex.getMessage());
        }
    }

    /**
     * Valor vigente de lo que una solicitud va a cambiar, para dejarlo en el registro de auditoría
     * ({@code null} si no aplica o no se pudo determinar).
     */
    private String valorVigente(TipoSolicitud tipo, String objetivo) {
        try {
            return switch (tipo) {
                case CAMBIO_VELOCIDAD -> tipoVehiculoPorId(objetivo).map(tv -> String.valueOf(tv.getVelocidadKmH()))
                        .orElse(null);
                case CAMBIO_CAPACIDAD -> tipoVehiculoPorId(objetivo).map(tv -> String.valueOf(tv.getCapacidad()))
                        .orElse(null);
                case CAMBIO_CAPACIDAD_ALMACEN -> intermedioPorNombre(objetivo)
                        .map(a -> String.valueOf(a.getCapacidadMaxima())).orElse(null);
                case CAMBIO_FRECUENCIA_RECARGA -> intermedioPorNombre(objetivo)
                        .map(a -> String.valueOf(a.getFrecuenciaRecargaHoras())).orElse(null);
                case CAMBIO_POSICION_ALMACEN -> almacenes.stream()
                        .filter(a -> nombreAlmacen(a).equalsIgnoreCase(objetivo)).findFirst()
                        .map(a -> a.getPosicion().x() + "," + a.getPosicion().y()).orElse(null);
                case CAMBIO_CANTIDAD_VEHICULOS -> String.valueOf(flota.stream()
                        .filter(u -> u.getTipoVehiculo().getId().equalsIgnoreCase(objetivo)).count());
                // Los campos de ciudad y de operación son los nombres de los componentes de sus records.
                case CAMBIO_CONFIGURACION_OPERACION -> String.valueOf(ConfiguracionOperacion.class.getMethod(objetivo)
                        .invoke(operacionVigente()));
                case CAMBIO_CONFIGURACION_CIUDAD -> String.valueOf(Ciudad.class.getMethod(objetivo).invoke(ciudad));
                case AVERIA -> null;
            };
        } catch (ReflectiveOperationException | RuntimeException ex) {
            return null;
        }
    }

    private ConfiguracionOperacion operacionVigente() {
        OrquestadorOperacion activo = ejecucionActivaOrquestador();
        return activo != null && esEjecucionActiva(activo.getEjecucionActual())
                ? activo.getContextoProblema().configuracionOperacion()
                : configuracionOperacion;
    }

    private java.util.Optional<TipoVehiculo> tipoVehiculoPorId(String id) {
        return tiposVehiculo.stream().filter(tv -> tv.getId().equalsIgnoreCase(id)).findFirst();
    }

    private java.util.Optional<AlmacenIntermedio> intermedioPorNombre(String nombre) {
        return almacenes.stream().filter(AlmacenIntermedio.class::isInstance).map(AlmacenIntermedio.class::cast)
                .filter(a -> a.getNombre().equalsIgnoreCase(nombre)).findFirst();
    }

    private static String sha256(String contenido) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(contenido.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private void aplicarAveriaInicial(SolicitudOperacion ajuste, LocalDateTime fechaInicioSimulada) {
        flota.stream()
                .filter(u -> u.getIdUnidad().equalsIgnoreCase(ajuste.entidadObjetivo()))
                .findFirst()
                .ifPresent(unidad -> {
                    TipoAveria tipo = TipoAveria.valueOf(ajuste.valorNuevo());
                    LocalDateTime fin = configuracionOperacion.finIndisponibilidadAveria(tipo, fechaInicioSimulada);
                    int permanenciaEnSitioHoras = tipo == TipoAveria.TIPO_1 ? 2 : 4;
                    LocalDateTime fechaTraslado = tipo == TipoAveria.TIPO_1
                            ? null
                            : fechaInicioSimulada.plusHours(permanenciaEnSitioHoras);
                    unidad.setAveriaActual(new Averia(tipo, fechaInicioSimulada, fin, permanenciaEnSitioHoras, fechaTraslado));
                    unidad.setEstado(EstadoUnidad.AVERIADO);
                });
    }

    /** Mismo criterio de validación que {@code OrquestadorOperacion.aplicarCambioPosicionAlmacen}. */
    private void aplicarCambioPosicionAlmacenInicial(SolicitudOperacion ajuste) {
        String[] partes = ajuste.valorNuevo().split(",");
        Nodo nuevaPosicion = new Nodo(Integer.parseInt(partes[0].trim()), Integer.parseInt(partes[1].trim()));
        if (!ciudad.esNodoValido(nuevaPosicion)) {
            log.warn("Posición {} fuera de los límites de la ciudad; se descarta el ajuste inicial de posición del almacén {}",
                    nuevaPosicion, ajuste.entidadObjetivo());
            return;
        }
        almacenes.stream()
                .filter(a -> nombreAlmacen(a).equalsIgnoreCase(ajuste.entidadObjetivo()))
                .forEach(a -> a.setPosicion(nuevaPosicion));
    }

    /** Mismo criterio que {@code EnsambladorRespuestas.aAlmacenDTO}: el central no tiene nombre propio. */
    private String nombreAlmacen(Almacen almacen) {
        return almacen instanceof AlmacenIntermedio intermedio ? intermedio.getNombre() : "Central";
    }

    /**
     * {@code entidadObjetivo}: id de {@link TipoVehiculo}. {@code valorNuevo}: cantidad TOTAL
     * deseada de unidades de ese tipo. A diferencia de la versión "en caliente"
     * ({@code OrquestadorOperacion.aplicarCambioCantidadVehiculos}), no hay rutas en curso que
     * proteger todavía -- cualquier unidad del tipo puede retirarse si hay que reducir.
     */
    private void aplicarCambioCantidadVehiculosInicial(SolicitudOperacion ajuste, LocalDateTime fechaInicioSimulada) {
        int cantidadDeseada = Integer.parseInt(ajuste.valorNuevo());
        if (cantidadDeseada < 0) {
            log.warn("Cantidad inicial negativa ({}) para el tipo {}; se descarta", cantidadDeseada, ajuste.entidadObjetivo());
            return;
        }
        // El tipo se busca en el catálogo, no en la flota: si una ejecución anterior dejó el tipo en
        // 0 unidades (la flota es estado compartido entre ejecuciones), aún debe poder volver a crecer.
        TipoVehiculo tipo = tiposVehiculo.stream()
                .filter(tv -> tv.getId().equalsIgnoreCase(ajuste.entidadObjetivo()))
                .findFirst()
                .orElse(null);
        if (tipo == null) {
            log.warn("No existe el tipo de vehículo {} para ajustar su cantidad inicial", ajuste.entidadObjetivo());
            return;
        }
        List<UnidadTransporte> delTipo = flota.stream()
                .filter(u -> u.getTipoVehiculo().getId().equalsIgnoreCase(tipo.getId()))
                .toList();

        int diferencia = cantidadDeseada - delTipo.size();
        if (diferencia > 0) {
            // Mismo formato TTNN que PaqRapConfig.flota (TA01, TM07, TB12...), correlativo a partir
            // del mayor existente para no repetir ids si antes se retiraron unidades intermedias.
            String prefijo = "T" + tipo.getId().charAt(0);
            int mayorCorrelativo = delTipo.stream()
                    .map(UnidadTransporte::getIdUnidad)
                    .filter(id -> id.length() > 2 && id.substring(2).chars().allMatch(Character::isDigit))
                    .mapToInt(id -> Integer.parseInt(id.substring(2)))
                    .max()
                    .orElse(0);
            Nodo posicionInicial = almacenes.stream()
                    .filter(AlmacenCentral.class::isInstance)
                    .findFirst()
                    .map(Almacen::getPosicion)
                    .orElseThrow();
            for (int i = 1; i <= diferencia; i++) {
                String nuevoId = String.format("%s%02d", prefijo, mayorCorrelativo + i);
                flota.add(new UnidadTransporte(nuevoId, tipo, posicionInicial, fechaInicioSimulada));
            }
        } else if (diferencia < 0) {
            // Se retiran las de correlativo más alto, para que la flota siga numerada desde 01.
            flota.removeAll(delTipo.stream()
                    .sorted(Comparator.comparing(UnidadTransporte::getIdUnidad).reversed())
                    .limit(-diferencia)
                    .toList());
        }
    }

    /**
     * {@code entidadObjetivo}: {@code "ancho"}, {@code "alto"} o {@code "distanciaEntreNodos"}.
     * {@code valorNuevo}: nuevo valor numérico. Se rechaza si deja a algún almacén ya posicionado
     * fuera de los límites nuevos -- mismo riesgo sistémico que documenta
     * {@code ServicioPlanificacionImpl.programarSolicitud} para el cambio en caliente, aquí
     * evitado con una validación explícita en vez de prohibir el tipo por completo.
     */
    private void aplicarCambioConfiguracionCiudadInicial(SolicitudOperacion ajuste) {
        double valor = Double.parseDouble(ajuste.valorNuevo());
        Ciudad nueva = switch (ajuste.entidadObjetivo()) {
            case "ancho" -> new Ciudad((int) valor, ciudad.alto(), ciudad.origen(), ciudad.distanciaEntreNodos(),
                    ciudad.callesDobleSentido());
            case "alto" -> new Ciudad(ciudad.ancho(), (int) valor, ciudad.origen(), ciudad.distanciaEntreNodos(),
                    ciudad.callesDobleSentido());
            case "distanciaEntreNodos" -> new Ciudad(ciudad.ancho(), ciudad.alto(), ciudad.origen(), (int) valor,
                    ciudad.callesDobleSentido());
            default -> null;
        };
        if (nueva == null) {
            log.warn("Campo de configuración de ciudad desconocido: {}", ajuste.entidadObjetivo());
            return;
        }
        boolean algunAlmacenFueraDeLimites = almacenes.stream().anyMatch(a -> !nueva.esNodoValido(a.getPosicion()));
        if (algunAlmacenFueraDeLimites) {
            log.warn("Ajuste inicial de ciudad ({}={}) descartado: deja al menos un almacén fuera de los límites nuevos",
                    ajuste.entidadObjetivo(), ajuste.valorNuevo());
            return;
        }
        ciudad = nueva;
    }

    /** Mismo catálogo de campos que {@code OrquestadorOperacion.aplicarCambioConfiguracionOperacion}. */
    private void aplicarCambioConfiguracionOperacionInicial(SolicitudOperacion ajuste) {
        var actual = configuracionOperacion;
        double valor = Double.parseDouble(ajuste.valorNuevo());
        var nueva = switch (ajuste.entidadObjetivo()) {
            case "duracionTurnoHoras" -> new ConfiguracionOperacion(valor, actual.horaInicioTurno(),
                    actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(),
                    actual.maxParadasPorRuta());
            case "horaInicioTurno" -> new ConfiguracionOperacion(actual.duracionTurnoHoras(), valor,
                    actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(),
                    actual.maxParadasPorRuta());
            case "tiempoServicioClienteHoras" -> new ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), valor, actual.duracionRefrigerioHoras(), actual.margenRefrigerioHoras(),
                    actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(), actual.maxParadasPorRuta());
            case "duracionRefrigerioHoras" -> new ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), valor,
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(),
                    actual.maxParadasPorRuta());
            case "margenRefrigerioHoras" -> new ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    valor, actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(), actual.maxParadasPorRuta());
            case "tiempoCargaAlmacenHoras" -> new ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), valor, actual.tiempoTrasvaseHoras(), actual.maxParadasPorRuta());
            case "tiempoTrasvaseHoras" -> new ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), valor,
                    actual.maxParadasPorRuta());
            case "maxParadasPorRuta" -> new ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(),
                    (int) valor);
            default -> null;
        };
        if (nueva == null) {
            log.warn("Campo de configuración de operación desconocido: {}", ajuste.entidadObjetivo());
            return;
        }
        configuracionOperacion = nueva;
    }

    @Override
    public void programarSolicitud(EjecucionEscenario ejecucion, LocalDateTime tiempoSimulado,
            TipoSolicitud tipoSolicitud, String entidadObjetivo, String valorNuevo) {
        OrquestadorOperacion orquestador = ejecuciones.get(ejecucion.getIdEjecucion());
        if (orquestador == null) {
            throw new IllegalArgumentException("No hay una ejecución activa con id " + ejecucion.getIdEjecucion());
        }
        SolicitudRegistroDTO registro = new SolicitudRegistroDTO(java.util.UUID.randomUUID().toString(),
                tipoSolicitud.name(), entidadObjetivo, valorVigente(tipoSolicitud, entidadObjetivo), valorNuevo,
                tiempoSimulado, "PROGRAMADA", null, null);
        if (tipoSolicitud == TipoSolicitud.CAMBIO_CONFIGURACION_CIUDAD) {
            SolicitudRegistroDTO rechazada = registro.conResultado("RECHAZADA",
                    "La ciudad no se puede cambiar con la ejecución en curso", null);
            solicitudesEjecucion.put(rechazada.id(), rechazada);
            registrarSolicitudSegura(ejecucion.getIdEjecucion(), rechazada);
            // Rechazado aquí, a la entrada, en vez de encolarse y descartarse en silencio dentro de
            // OrquestadorOperacion.aplicarSolicitudesVencidas: cambiar las dimensiones de la ciudad
            // en caliente deja posiciones ya existentes fuera de la grilla nueva y CalculadorDistancia
            // lanza IllegalStateException para TODA ruta que las toque -- una caída sistémica, no un
            // error localizado. La configuración de ciudad solo puede fijarse antes de iniciar la
            // ejecución (no existe, por diseño, un canal para cambiarla una vez en curso).
            throw new IllegalArgumentException(
                    "La configuración de ciudad no se puede cambiar una vez iniciada la ejecución; fíjala antes de iniciar el escenario.");
        }
        SolicitudOperacion solicitud = new SolicitudOperacion(tiempoSimulado, tipoSolicitud, entidadObjetivo, valorNuevo);
        // Se registra (memoria y BD) antes de encolarla: el orquestador puede procesarla en su
        // próximo lote, y ese aviso busca el registro por esta misma instancia.
        solicitudesEjecucion.put(registro.id(), registro);
        idsSolicitudesEncoladas.put(solicitud, registro.id());
        registrarSolicitudSegura(ejecucion.getIdEjecucion(), registro);
        orquestador.encolarSolicitud(solicitud);
        // Avería en la hora que muestra el mapa: todos los navegadores detienen la unidad ya, sin
        // esperar al próximo lote (el backend la aplica en ese mismo instante, ver aplicarAveria).
        if (tipoSolicitud == TipoSolicitud.AVERIA
                && !tiempoSimulado.isAfter(orquestador.getContextoProblema().marcaTiempoActual())) {
            avisar(new AvisoOperacionDTO("AVERIA", ejecucion.getIdEjecucion(), null, entidadObjetivo, tiempoSimulado));
        }
        // La configuración maestra se persiste cuando el orquestador APLICA el cambio (ver publicarEstado).
    }

    private void resolverMantenimientosBimensuales(CargaArchivo.MantenimientoPendiente pendiente,
            List<Mantenimiento> destino) {
        flota.stream()
                .filter(u -> u.getIdUnidad().equalsIgnoreCase(pendiente.idUnidad()))
                .findFirst()
                .ifPresent(unidad -> {
                    boolean primerMesPlantilla = pendiente.fecha().getMonthValue() % 2 == 1;
                    for (int anio = 2026; anio <= 2028; anio++) {
                        for (int mes1 = 1; mes1 <= 11; mes1 += 2) {
                            int mesDestino = primerMesPlantilla ? mes1 : mes1 + 1;
                            int diaDestino = Math.min(pendiente.fecha().getDayOfMonth(),
                                    YearMonth.of(anio, mesDestino).lengthOfMonth());
                            LocalDateTime inicio = java.time.LocalDate.of(anio, mesDestino, diaDestino).atStartOfDay();
                            LocalDateTime fin = inicio.plusHours((long) unidad.getTipoVehiculo().getDuracionMantenimientoHoras());
                            destino.add(new Mantenimiento(unidad, inicio, fin));
                        }
                    }
                });
    }

    @Override
    public void pausarEjecucion(String idEjecucion) {
        OrquestadorOperacion orq = orquestadorDe(idEjecucion);
        orq.pausar();
        repositorioOperacion.registrarActualizacionEjecucion(orq.getEjecucionActual(), null, null);
    }

    @Override
    public void reanudarEjecucion(String idEjecucion) {
        OrquestadorOperacion orq = orquestadorDe(idEjecucion);
        orq.reanudar();
        repositorioOperacion.registrarActualizacionEjecucion(orq.getEjecucionActual(), null, null);
    }

    @Override
    public void detenerEjecucion(String idEjecucion) {
        OrquestadorOperacion orq = orquestadorDe(idEjecucion);
        if (orq.detenerSiActivo()) {
            repositorioOperacion.registrarActualizacionEjecucion(orq.getEjecucionActual(), orq.getMotivoFinalizacion(),
                    orq.getContextoProblema().marcaTiempoActual());
        }
    }

    @Override
    public EjecucionEscenario consultarEjecucion(String idEjecucion) {
        OrquestadorOperacion orquestador = ejecuciones.get(idEjecucion);
        if (orquestador != null) {
            return orquestador.getEjecucionActual();
        }
        return repositorioOperacion.consultarEjecucionHistorica(idEjecucion)
                .orElseThrow(() -> new IllegalArgumentException("No hay una ejecución activa con id " + idEjecucion));
    }

    @Override
    public synchronized void detenerPorApagado() {
        OrquestadorOperacion activo = ejecucionActivaOrquestador();
        if (activo != null && esEjecucionActiva(activo.getEjecucionActual())) {
            log.warn("Apagado del backend con la ejecución {} activa: se detiene como INTERRUMPIDA y se guarda su reporte",
                    activo.getEjecucionActual().getIdEjecucion());
            activo.detenerPorApagado();
        }
        reintentarReportesPendientes();
    }

    @Override
    public List<ResumenEjecucionDTO> listarEjecuciones(int pagina, int tamano) {
        return repositorioOperacion.listarEjecuciones(Math.max(0, pagina), Math.max(1, Math.min(tamano, 200)));
    }

    @Override
    public EjecucionEscenario consultarEjecucionActiva() {
        OrquestadorOperacion orquestador = ejecucionActivaOrquestador();
        if (orquestador == null) {
            return null;
        }
        EjecucionEscenario ejecucion = orquestador.getEjecucionActual();
        return esEjecucionActiva(ejecucion) ? ejecucion : null;
    }

    private OrquestadorOperacion orquestadorDe(String idEjecucion) {
        OrquestadorOperacion orquestador = ejecuciones.get(idEjecucion);
        if (orquestador == null) {
            throw new IllegalArgumentException("No hay una ejecución activa con id " + idEjecucion);
        }
        return orquestador;
    }

    /**
     * Deliberadamente SIN filtrar por {@link #esEjecucionActiva}: {@code idEjecucionActiva} sigue
     * apuntando al {@link OrquestadorOperacion} ya detenido hasta que arranca una ejecucion nueva
     * (no se limpia en {@link #detenerEjecucion}), y eso es correcto -- este metodo respalda a
     * {@code consultarEstadoOperacion}/{@code consultarRutasVigentes}/{@code pedidosActuales}, que
     * deben poder seguir mostrando el ultimo estado REAL (congelado) de una ejecucion recien
     * terminada: posiciones finales, rutas finales y, sobre todo, el motivo exacto del corte
     * ({@code ReporteDesempeno.contadorIncumplidos}, que es lo que explica POR QUE se detuvo).
     *
     * <p>Bug real corregido (reporte directo, con captura): una version anterior de este metodo SI
     * filtraba por {@code esEjecucionActiva} -- "arreglaba" que el reloj del front seguia avanzando
     * sin fin despues de detener una ejecucion, pero como efecto secundario, {@code
     * EjecucionDetenidaBanner} (que lee {@code contadorIncumplidos} de este mismo endpoint) se
     * quedo mostrando "0 pedidos incumplidos" en una ejecucion que SI se detuvo por incumplimiento
     * -- el contexto vacio de respaldo trae {@code ReporteDesempeno} en cero, no el real. La causa
     * original del reloj (el front extrapolaba con k sin saber que la ejecucion ya no avanzaba) se
     * corrigio del lado correcto: {@code SimClock} ahora solo extrapola mientras
     * {@code ejecucion.estado} sea realmente {@code EN_CURSO}/{@code INICIADA} -- no hacia falta
     * (ni convenia) que el backend dejara de servir el dato real para lograrlo.
     *
     * <p>{@link #consultarEjecucionActiva()} SI necesita filtrar (es la query de "unirme a una
     * ejecucion en curso" que usa {@code SeleccionarEscenarioGate} al cargar la app) -- aplica su
     * propio chequeo de {@code esEjecucionActiva} de forma independiente, no depende de este metodo
     * para eso.
     */
    private OrquestadorOperacion ejecucionActivaOrquestador() {
        return idEjecucionActiva != null ? ejecuciones.get(idEjecucionActiva) : null;
    }

    /** {@code true} si la ejecución sigue en un estado no terminal (puede recibir lotes futuros). */
    private boolean esEjecucionActiva(EjecucionEscenario ejecucion) {
        if (ejecucion == null) {
            return false;
        }
        return switch (ejecucion.getEstado()) {
            case INICIADA, EN_CURSO, PAUSADA -> true;
            case FINALIZADA, DETENIDA_POR_INCUMPLIMIENTO, INTERRUMPIDA -> false;
        };
    }

    private List<Pedido> pedidosActuales() {
        OrquestadorOperacion orquestador = ejecucionActivaOrquestador();
        if (orquestador != null) {
            return orquestador.getContextoProblema().pedidos();
        }
        if (!pedidosRecibidos.isEmpty()) {
            return new ArrayList<>(pedidosRecibidos);
        }
        return new ArrayList<>(repositorioOperacion.obtenerPedidosManuales());
    }

    private TipoArchivo inferirTipoArchivo(String nombreArchivo) {
        String nombre = nombreArchivo.toLowerCase();
        if (nombre.contains("ventas") || nombre.contains("pedido")) {
            return TipoArchivo.PEDIDOS;
        }
        if (nombre.contains("bloqueo") || nombre.contains("bloqueada")) {
            return TipoArchivo.BLOQUEOS;
        }
        if (nombre.contains("mant")) {
            return TipoArchivo.MANTENIMIENTO;
        }
        throw new IllegalArgumentException("No se pudo inferir el tipo de archivo a partir del nombre: " + nombreArchivo);
    }

    private java.util.Optional<YearMonth> inferirPeriodo(String nombreArchivo) {
        try {
            // Busca patrón de 6 dígitos YYYYMM (ej. 202609)
            java.util.regex.Matcher m6 = java.util.regex.Pattern.compile("(?:20\\d{2})(0[1-9]|1[0-2])").matcher(nombreArchivo);
            if (m6.find()) {
                String coincidencia = m6.group(0);
                int anio = Integer.parseInt(coincidencia.substring(0, 4));
                int mes = Integer.parseInt(coincidencia.substring(4, 6));
                return java.util.Optional.of(YearMonth.of(anio, mes));
            }
            // Busca patrón de 4 dígitos YYMM (ej. 2609)
            java.util.regex.Matcher m4 = java.util.regex.Pattern.compile("(?<!\\d)(\\d{2})(0[1-9]|1[0-2])(?=[^0-9]|$)").matcher(nombreArchivo);
            if (m4.find()) {
                int anio = 2000 + Integer.parseInt(m4.group(1));
                int mes = Integer.parseInt(m4.group(2));
                return java.util.Optional.of(YearMonth.of(anio, mes));
            }
        } catch (Exception ex) {
            return java.util.Optional.empty();
        }
        return java.util.Optional.empty();
    }

    /** Valores de referencia de {@code sa}/{@code ta}/{@code k} para cuando el llamador no calibra explícitamente. */
    private record ParametrosOrquestacion(float sa, float ta, float k, float tiempoMaximoComputoSegundos) {
    }

    /**
     * Valores por defecto de la dinámica de planificación programada. {@code K} sigue lo indicado
     * por el profesor (K=1 para día a día) salvo {@code CINCO_DIAS}, recalibrado a K=150: el PDF
     * oficial del enunciado exige explícitamente que ese escenario "debe tomar en ejecutarse entre
     * 30 y 60 minutos" (real:simulado = 7200/K minutos, independiente de Sa -- ver el comentario
     * de abajo), y el valor ilustrativo original del profesor (K=14) daba ~514 minutos (~8.6
     * horas), muy fuera de ese rango -- violación confirmada de un requisito duro, no un ajuste de
     * calibración libre. K=150 da 48 minutos, a mitad del rango permitido. {@code COLAPSO_LOGISTICO}
     * (K=10, bajado del valor ilustrativo original del profesor K=75) -- el enunciado no fija una
     * duración objetivo para ese escenario (corre "hasta el punto de quiebre", sin ventana fija),
     * pero K=75 se confirmó en vivo demasiado agresivo: la demanda sintética CRECIENTE
     * (generarPedidosSinteticos) ya empieza a competir con plazos de apenas 4 horas, y con
     * horasAvance=(sa/60)*75=25 min/lote eso dejaba muy pocos lotes de margen antes del primer
     * incumplimiento -- confirmado en vivo: colapsaba en ~16 lotes (~6-7 horas simuladas), sin
     * alcanzar a mostrar una rampa real de estrés. K=10 da horasAvance=3.33 min/lote, ~7.5x más
     * granularidad para que el planificador reaccione antes de que un pedido crítico venza.
     * {@code Sa}/{@code Ta}
     * también se confirmaron como libres de ajustar: originalmente 5min/1min (sugerencia inicial
     * del profesor, no un requisito de la consigna) -- bajados primero a 1min/0.5min, y aquí otra
     * vez a 20s/8s tras confirmar en los logs reales que ningún lote, en toda la sesión de
     * pruebas, llegó siquiera a acercarse al presupuesto de cómputo anterior (30s): ningún
     * "supera el presupuesto" se disparó nunca para esta escala de datos. {@code horasAvance =
     * (sa/60)*k} por lote no cambia con este ajuste (la razón de compresión real:simulado la fija
     * K, no Sa), así que el tiempo total para completar un escenario es el mismo; lo único que
     * cambia es que cada paso es más pequeño y frecuente (actualizaciones de UI más suaves, en
     * vez de saltos grandes espaciados). Overridable vía
     * {@link #seleccionarEscenario(TipoEscenario, LocalDateTime, float, float, float, float)}.
     */
    /**
     * sa/ta/k por escenario (sa y ta en minutos reales, k = segundos simulados por segundo real).
     *
     * <p>sa=5s / ta=2s (antes 20s / 8s): medido en vivo con IPSO sobre datos reales del curso, el
     * lote completo tarda en promedio 25ms (máximo 0.2s) -- con sa=20s el backend pasaba más del
     * 99% del tiempo ocioso. Achicar sa NO acorta la corrida (la duración depende solo de k) pero
     * sí la granularidad: cada lote avanza sa*k de tiempo simulado. En CINCO_DIAS eso pasa de 50 a
     * 12.5 minutos simulados por lote, con tres efectos directos: (1) un pedido nuevo se planifica a
     * lo más 12.5 min simulados después de llegar, en vez de 50 (crítico para los de 4h de plazo);
     * (2) el visualizador interpola saltos 4 veces más chicos y con menos paradas ocultas dentro de
     * un mismo lote; (3) el retraso de render del front (sa + margen) baja de 26s a 11s. ta tiene
     * que seguir siendo menor que sa (OrquestadorOperacion.esConfiguracionValida); IPSO no usa ta
     * como presupuesto, pero si se vuelve a ALNS, ta*60 es su presupuesto real por lote.
     *
     * <p>k: DIA_A_DIA=1 (tiempo real). CINCO_DIAS=150 -> 5 días en 48 min reales (rango pedido por
     * el curso: 30-60 min). COLAPSO_LOGISTICO=150, igual que CINCO_DIAS (antes 600): 1 día simulado
     * ≈ 9,6 min reales y cada lote cubre 12,5 min simulados, así una avería o un pedido nuevo se
     * aplican con el mismo desfase corto en ambos escenarios.
     */
    private static final java.util.Set<Integer> PLAZOS_PERMITIDOS_HORAS = java.util.Set.of(4, 8, 12, 18, 36);

    @Override
    public synchronized PedidoDTO crearPedidoEnVivo(String idEjecucion, String idCliente, int posX, int posY,
            int cantidadSolicitada, int horasLimite) {
        OrquestadorOperacion orquestador = obtenerOrquestadorActivoParaCreacion(idEjecucion);
        if (idCliente == null || idCliente.isBlank()) {
            throw new IllegalArgumentException("El identificador del cliente es obligatorio");
        }
        if (cantidadSolicitada <= 0) {
            throw new IllegalArgumentException("La cantidad solicitada debe ser mayor a 0");
        }
        if (!PLAZOS_PERMITIDOS_HORAS.contains(horasLimite)) {
            throw new IllegalArgumentException("El plazo de entrega debe ser 4, 8, 12, 18 o 36 horas");
        }
        Nodo destino = new Nodo(posX, posY);
        if (!ciudad.esNodoValido(destino)) {
            throw new IllegalArgumentException("Destino fuera de los límites de la ciudad: (" + posX + ", " + posY + ")");
        }
        LocalDateTime ahora = orquestador.getContextoProblema().marcaTiempoActual();
        String idPedido = "PED-MAN-" + java.util.UUID.randomUUID().toString().substring(0, 8);
        Pedido pedido = new Pedido(idPedido, idCliente.trim(), destino, cantidadSolicitada, horasLimite, ahora);

        orquestador.incorporarDatos(List.of(pedido), List.of(), List.of());
        if (orquestador.getEjecucionActual().getTipoEscenario() == TipoEscenario.DIA_A_DIA) {
            repositorioOperacion.guardarPedidoDiaADia(pedido);
        }
        return EnsambladorRespuestas.aPedidoDTO(pedido);
    }

    @Override
    public synchronized BloqueoDTO crearBloqueoEnVivo(String idEjecucion, List<Nodo> nodos,
            LocalDateTime fechaInicio, LocalDateTime fechaFin) {
        OrquestadorOperacion orquestador = obtenerOrquestadorActivoParaCreacion(idEjecucion);
        if (nodos == null || nodos.size() < 2) {
            throw new IllegalArgumentException("Un bloqueo requiere al menos 2 nodos");
        }
        for (Nodo nodo : nodos) {
            if (!ciudad.esNodoValido(nodo)) {
                throw new IllegalArgumentException("Nodo de bloqueo fuera de los límites de la ciudad: (" + nodo.x() + ", " + nodo.y() + ")");
            }
        }
        for (int i = 0; i < nodos.size() - 1; i++) {
            Nodo a = nodos.get(i);
            Nodo b = nodos.get(i + 1);
            if (a.equals(b) || (a.x() != b.x() && a.y() != b.y())) {
                throw new IllegalArgumentException("Los tramos consecutivos de un bloqueo deben ser horizontales o verticales y no nulos");
            }
        }
        LocalDateTime ahora = orquestador.getContextoProblema().marcaTiempoActual();
        LocalDateTime inicio = fechaInicio != null ? fechaInicio : ahora;
        if (fechaFin == null || !fechaFin.isAfter(inicio)) {
            throw new IllegalArgumentException("La fecha de fin del bloqueo debe ser posterior a la fecha de inicio");
        }
        Bloqueo bloqueo = new Bloqueo(nodos, inicio, fechaFin);
        orquestador.incorporarDatos(List.of(), List.of(bloqueo), List.of());
        if (orquestador.getEjecucionActual().getTipoEscenario() == TipoEscenario.DIA_A_DIA) {
            repositorioOperacion.guardarBloqueoDiaADia(bloqueo);
        }
        return EnsambladorRespuestas.aBloqueoDTO(bloqueo, ahora);
    }

    private OrquestadorOperacion obtenerOrquestadorActivoParaCreacion(String idEjecucion) {
        OrquestadorOperacion orquestador = ejecuciones.get(idEjecucion);
        if (orquestador == null || !esEjecucionActiva(orquestador.getEjecucionActual())) {
            throw new IllegalStateException("No hay una ejecución activa con id " + idEjecucion);
        }
        return orquestador;
    }

    private ParametrosOrquestacion defaultsPara(TipoEscenario tipo) {
        float sa = 5f / 60f;
        float ta = 2f / 60f;
        float tiempoMaximoComputoSegundos = ta * 60f;
        float k = switch (tipo) {
            case DIA_A_DIA -> 1f;
            // Colapso usa el mismo k que 5 días: lotes de 12,5 min simulados, mismo desfase pantalla-backend.
            case CINCO_DIAS, COLAPSO_LOGISTICO -> 150f;
        };
        return new ParametrosOrquestacion(sa, ta, k, tiempoMaximoComputoSegundos);
    }
}
