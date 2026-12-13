package com.paqrap.simulador;

import com.paqrap.dominio.Almacen;
import com.paqrap.dominio.AlmacenCentral;
import com.paqrap.dominio.AlmacenIntermedio;
import com.paqrap.dominio.Averia;
import com.paqrap.dominio.Bloqueo;
import com.paqrap.dominio.ContextoProblema;
import com.paqrap.dominio.EstadoParada;
import com.paqrap.dominio.EstadoPedido;
import com.paqrap.dominio.EstadoRuta;
import com.paqrap.dominio.EstadoUnidad;
import com.paqrap.dominio.Mantenimiento;
import com.paqrap.dominio.Nodo;
import com.paqrap.dominio.ParadaPlanificada;
import com.paqrap.dominio.Pedido;
import com.paqrap.dominio.Planificador;
import com.paqrap.dominio.Ruta;
import com.paqrap.dominio.TipoAveria;
import com.paqrap.dominio.TipoVehiculo;
import com.paqrap.dominio.UnidadTransporte;
import com.paqrap.entrada.CargadorRecursos;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * Orquesta la ejecución periódica de un {@link Planificador} (ALNS o IPSO, indistintamente — el
 * orquestador no conoce cuál) según la dinámica de "planificación programada":
 *
 * <ul>
 *   <li>{@code ta}: minutos reales que toma ejecutar una planificación.</li>
 *   <li>{@code sa}: minutos reales entre dos lanzamientos consecutivos de la planificación
 *       ({@code sa > ta}, para que la solución no "se caiga" — la planificación siguiente nunca
 *       debe alcanzar a la anterior).</li>
 *   <li>{@code k}: constante de proporcionalidad entre tiempo simulado y tiempo real. La
 *       sensación de ejecución "más rápida" (p.ej. el escenario de 5 días o de colapso) no se
 *       logra acelerando el algoritmo ni con ningún criterio de optimización adicional — se logra
 *       consumiendo más datos por ciclo: cada {@code sa} minutos reales, el reloj simulado avanza
 *       {@code sa * k} minutos.</li>
 * </ul>
 *
 * <p>Esta dinámica está pensada para el contexto de "planificación programada"; para otros tipos
 * de planificación (p.ej. reactiva pura ante incidencias) habría que revisitar el concepto.
 */
public class OrquestadorOperacion {

    private static final Logger log = LoggerFactory.getLogger(OrquestadorOperacion.class);
    /** Referencia fija (medianoche) para medir ciclos de recarga; ver {@link #recargarAlmacenesSiCorrespondeMedianoche}. */
    private static final LocalDateTime EPOCA_RECARGA = LocalDateTime.of(2000, 1, 1, 0, 0);

    private final float sa;
    private final float ta;
    private final float k;
    private final float tiempoMaximoComputoSegundos;
    private volatile ContextoProblema contextoProblema;
    /**
     * Universo completo de bloqueos conocidos, guardado aparte de {@code contextoProblema} para
     * que cada lote pueda recortarlo fresco a su propio horizonte (ver {@link #bloqueosDelLote})
     * -- si se recortara una sola vez al construir el orquestador, un pedido que llegue después
     * (sintético o de un archivo nuevo) con un plazo fuera de esa ventana inicial podría
     * planificarse ignorando un bloqueo real que sí le aplica.
     */
    private final List<Bloqueo> todosLosBloqueos;
    /**
     * Universo completo de mantenimientos conocidos, con el mismo tratamiento que
     * {@link #todosLosBloqueos}: se acumula aparte de {@code contextoProblema} porque
     * {@link #cargarMantenimientoSiFalta} agrega bimestres nuevos a medida que el reloj avanza.
     */
    private final List<Mantenimiento> todosLosMantenimientos;
    private final List<SolicitudOperacion> solicitudesPendientes = new CopyOnWriteArrayList<>();

    /**
     * Cuándo se devuelven al planificador las rutas en curso (además de las que dejan de llegar a
     * tiempo). Propiedad del sistema {@code paqrap.abandono}:
     * <ul>
     *   <li>{@code urgencia:H} (por defecto {@code urgencia:4}): solo las rutas cuyo camino pendiente
     *       cruza un bloqueo nuevo; pero si hay un pedido sin ruta que vence en menos de H horas, se
     *       liberan todas las rutas no protegidas para que el planificador reacomode la flota.</li>
     *   <li>{@code liberar:H}: como urgencia, pero libera solo el vehículo más cercano a cada urgente.
     *       Medido (16 fechas, 5 días, con recarga en almacén): reemplaza 62 % de las rutas en vez de
     *       86 %, pero colapsa antes (1,59 días vs 1,86; liberar:2 1,38). Reacomodar toda la flota
     *       rinde más que el ahorro de no cambiar destinos, así que no es el valor por defecto.</li>
     *   <li>{@code afectadas}: solo las rutas cuyo camino cruza un bloqueo nuevo.</li>
     *   <li>{@code todas}: comportamiento anterior, cualquier bloqueo nuevo libera todas.</li>
     * </ul>
     * Comparación con el banco de 5 días (7 fechas, 2026-2028): "urgencia:4" colapsa igual o más
     * tarde que "todas" con carga alta (2027-08: 3,25 vs 2,77 días; 2027-11: 2,29 vs 1,95; 2028-06:
     * 1,62 vs 1,62) y con carga normal abandona ~90 % menos rutas, con menor costo.
     */
    private final String modoAbandono = System.getProperty("paqrap.abandono", "urgencia:4");

    /** Lotes que se calculan de inmediato al iniciar (ver iniciarCicloPeriodico). */
    private int lotesPrecalculados = 1;

    public void setLotesPrecalculados(int lotesPrecalculados) {
        this.lotesPrecalculados = Math.max(1, lotesPrecalculados);
    }

    /** Hora común del mapa (ver {@link RelojVisual}); detenido hasta publicar los lotes iniciales. */
    private volatile RelojVisual reloj;
    /** Lotes que faltan publicar antes de echar a andar el reloj (el colchón inicial). */
    private int lotesHastaArrancarReloj;
    private volatile Consumer<RelojVisual> alCambiarReloj;

    public RelojVisual getReloj() {
        return reloj;
    }

    public void setAlCambiarReloj(Consumer<RelojVisual> alCambiarReloj) {
        this.alCambiarReloj = alCambiarReloj;
    }

    private void anclarReloj(long ahoraMs, LocalDateTime anclaSimulada, boolean corriendo) {
        long version = reloj == null ? 1 : reloj.version() + 1;
        reloj = new RelojVisual(ahoraMs, anclaSimulada, k, corriendo, version);
    }

    private void avisarCambioReloj() {
        Consumer<RelojVisual> oyente = alCambiarReloj;
        if (oyente != null && reloj != null) {
            try {
                oyente.accept(reloj);
            } catch (RuntimeException ex) {
                log.warn("No se pudo avisar el cambio de reloj: {}", ex.getMessage());
            }
        }
    }

    /**
     * Al cerrar cada lote: arranca el reloj con el último lote del colchón inicial y, si el cálculo
     * se atrasó (el mapa ya alcanzó el inicio de este lote y quedó esperando), lo vuelve a anclar en
     * ese punto para que todos sigan desde donde se detuvieron, sin saltar hacia adelante.
     */
    private void actualizarRelojAlCerrarLote(LocalDateTime inicioLote) {
        long ahoraMs = System.currentTimeMillis();
        if (!reloj.corriendo()) {
            if (!pausado && --lotesHastaArrancarReloj <= 0) {
                anclarReloj(ahoraMs, reloj.anclaSimulada(), true);
            }
            return;
        }
        if (reloj.instanteEn(ahoraMs).isAfter(inicioLote)) {
            anclarReloj(ahoraMs, inicioLote, true);
        }
    }

    /** Hora que muestra el mapa ahora mismo (común a todos los navegadores). */
    public LocalDateTime instanteVisible() {
        RelojVisual r = reloj;
        if (r == null) {
            return contextoProblema.marcaTiempoActual();
        }
        LocalDateTime visible = r.instanteEn(System.currentTimeMillis());
        LocalDateTime marca = contextoProblema.marcaTiempoActual();
        return visible.isAfter(marca) ? marca : visible;
    }

    /**
     * Carga bajo demanda los datos oficiales del curso (pedidos, bloqueos, mantenimiento) a medida
     * que el reloj simulado los necesita, para que la operación no dependa de que alguien suba
     * archivos por la API mes a mes -- ver {@link #asegurarDatosOficialesCargados}. {@code null}
     * desactiva la carga automática (p. ej. en pruebas que arman su propio {@code ContextoProblema}
     * completo a mano); en ese caso el comportamiento es el mismo que antes de introducir esto:
     * solo se usan los datos con los que se construyó el orquestador o los subidos manualmente vía
     * {@code ServicioPlanificacion#recibirArchivo}.
     */
    private final CargadorRecursos cargadorRecursos;
    /**
     * Instante de arranque elegido para ESTA ejecución (fijo, no se mueve con
     * {@code contextoProblema.marcaTiempoActual()}). Pedidos históricos con {@code fechaIngreso}
     * anterior a este instante no pertenecen a esta ejecución -- no son "backlog vencido", son de
     * antes de que este run empezara (p. ej. un turno anterior no simulado aquí). Sin este corte,
     * arrancar un DIA_A_DIA a media mañana incorporaría de golpe todo lo de la madrugada, incluidos
     * pedidos cuyo plazo (fechaLimite, que nunca se toca) ya venció antes de que el reloj de esta
     * ejecución siquiera empezara a correr -- confirmado empíricamente con datos reales del curso.
     */
    private final LocalDateTime instanteInicioEscenario;
    private final Set<YearMonth> mesesPedidosCargados = new HashSet<>();
    private final Set<YearMonth> mesesBloqueosCargados = new HashSet<>();
    private final Set<String> bimestresMantenimientoCargados = new HashSet<>();
    private final Set<Bloqueo> bloqueosNotificados = new HashSet<>();
    private Set<Bloqueo> bloqueosEnUltimaPlanificacion = Set.of();
    /** Pedidos recién cargados de un archivo oficial, pendientes de incorporarse al próximo lote. */
    private final List<Pedido> pedidosPorIncorporar = new ArrayList<>();

    private final Planificador planificador;
    private final GestorLogSimulacion gestorLog;
    private final MotorSimulacion motorSimulacion;
    // Historial de consulta por ejecución; los entregados salen del pool de planificación,
    // pero siguen disponibles para el mapa y las listas con su estado final.
    private final java.util.Map<String, Pedido> historialPedidos = new java.util.LinkedHashMap<>();

    public List<Pedido> getPedidosRecibidos() {
        return historialPedidos.values().stream()
                .filter(p -> !p.getFechaIngreso().isAfter(contextoProblema.marcaTiempoActual()))
                .toList();
    }

    private final ReporteDesempeno reporte = new ReporteDesempeno();

    private EjecucionEscenario ejecucionActual;
    private volatile ScheduledExecutorService programador;
    private volatile Thread hiloLote;
    private volatile boolean detenido = true;
    private volatile boolean pausado = false;
    private boolean cierreCompletado = false;
    private volatile boolean loteInterrumpido = false;

    public boolean fueLoteInterrumpido() {
        return loteInterrumpido;
    }

    private volatile List<Ruta> ultimasRutas = List.of();
    private volatile List<com.paqrap.simulador.EventoSimulacion> ultimosEventos = List.of();
    private final List<EventoSimulacion> eventosIncidenciaLote = new ArrayList<>();
    private volatile LocalDateTime anclaUltimoLote;
    private LocalDateTime fechaFinSimulada;

    public OrquestadorOperacion(Planificador planificador, GestorLogSimulacion gestorLog, float sa, float ta,
            float k, float tiempoMaximoComputoSegundos, ContextoProblema contextoInicial,
            CargadorRecursos cargadorRecursos) {
        this.planificador = planificador;
        this.gestorLog = gestorLog;
        this.motorSimulacion = new MotorSimulacion(gestorLog);
        this.sa = sa;
        this.ta = ta;
        this.k = k;
        this.tiempoMaximoComputoSegundos = tiempoMaximoComputoSegundos;
        this.instanteInicioEscenario = contextoInicial.marcaTiempoActual();
        this.todosLosBloqueos = new ArrayList<>(contextoInicial.bloqueos());
        this.todosLosMantenimientos = new ArrayList<>(contextoInicial.mantenimientos());
        this.cargadorRecursos = cargadorRecursos;
        // Averías de arranque (ajustesIniciales): ya vienen aplicadas en la flota.
        for (UnidadTransporte unidad : contextoInicial.vehiculos()) {
            if (unidad.getEstado() == EstadoUnidad.AVERIADO) {
                registrarAveriaEnHistorial(unidad);
            }
        }

        LocalDateTime inicioMinuto = instanteInicioEscenario.truncatedTo(java.time.temporal.ChronoUnit.MINUTES);
        List<Pedido> pedidosValidos = new ArrayList<>();
        for (Pedido p : contextoInicial.pedidos()) {
            if (p.getFechaIngreso().isBefore(inicioMinuto)) {
                if (p.getEstado() == EstadoPedido.ENTREGADA || !p.getEntregasParciales().isEmpty()) {
                    pedidosValidos.add(p);
                }
            } else if (!p.getFechaIngreso().isAfter(instanteInicioEscenario)) {
                pedidosValidos.add(p);
            } else {
                this.pedidosPorIncorporar.add(p);
            }
        }
        this.contextoProblema = new ContextoProblema(contextoInicial.marcaTiempoActual(),
                pedidosValidos, contextoInicial.bloqueos(), contextoInicial.mantenimientos(),
                contextoInicial.almacenes(), contextoInicial.vehiculos(), contextoInicial.ciudad(),
                contextoInicial.configuracionOperacion());
    }

    /**
     * Verifica que {@code sa > ta} (la planificación siguiente no debe alcanzar a la anterior) y
     * que los parámetros temporales sean positivos.
     *
     * @return {@code true} si la configuración es válida para iniciar el ciclo periódico
     */
    public boolean esConfiguracionValida() {
        return sa > ta && ta > 0 && sa > 0 && k > 0;
    }

    /**
     * Encola un cambio de configuración "en caliente" para aplicarse cuando el reloj simulado
     * alcance {@link SolicitudOperacion#tiempoSimuladoProgramado()}.
     *
     * @param solicitud cambio a aplicar
     */
    public void encolarSolicitud(SolicitudOperacion solicitud) {
        solicitudesPendientes.add(solicitud);
    }

    /**
     * Incorpora nuevos pedidos, bloqueos o mantenimientos a una ejecución en curso.
     *
     * <p>No entran los pedidos que ingresaron antes del inicio de la simulación ni los que ya están
     * vencidos al subirlos: un pedido vencido se daría por incumplido al instante y detendría la
     * simulación por algo que el operador no pudo evitar. Se devuelven contados para avisarle.
     */
    public synchronized com.paqrap.exposicion.ResumenIncorporacion incorporarDatos(List<Pedido> pedidos,
            List<Bloqueo> bloqueos, List<Mantenimiento> mantenimientos) {
        int incorporados = 0;
        int programados = 0;
        int anteriores = 0;
        int vencidos = 0;
        if (pedidos != null && !pedidos.isEmpty()) {
            LocalDateTime ahora = contextoProblema.marcaTiempoActual();
            LocalDateTime inicioMinuto = instanteInicioEscenario.truncatedTo(java.time.temporal.ChronoUnit.MINUTES);
            List<Pedido> paraAgregarAlContexto = new ArrayList<>();
            LocalDateTime ejemploAnterior = null;
            LocalDateTime ejemploVencido = null;
            for (Pedido p : pedidos) {
                if (p.getFechaIngreso().isBefore(inicioMinuto)) {
                    anteriores++;
                    if (ejemploAnterior == null) ejemploAnterior = p.getFechaIngreso();
                    continue;
                }
                if (p.getFechaLimite() != null && !p.getFechaLimite().isAfter(ahora)) {
                    vencidos++;
                    if (ejemploVencido == null) ejemploVencido = p.getFechaLimite();
                    continue;
                }
                if (!p.getFechaIngreso().isAfter(ahora)) {
                    incorporados++;
                    historialPedidos.put(p.getIdPedido(), p);
                    paraAgregarAlContexto.add(p);
                } else {
                    programados++;
                    pedidosPorIncorporar.add(p);
                }
            }
            if (anteriores > 0 || vencidos > 0) {
                log.info("incorporarDatos: {} anteriores al inicio (inicio={}, ejemploIngreso={}), {} vencidos (ahora={}, ejemploLimite={})",
                        anteriores, instanteInicioEscenario, ejemploAnterior, vencidos, ahora, ejemploVencido);
            }
            if (!paraAgregarAlContexto.isEmpty()) {
                List<Pedido> nuevos = new ArrayList<>(contextoProblema.pedidos());
                nuevos.addAll(paraAgregarAlContexto);
                this.contextoProblema = new ContextoProblema(contextoProblema.marcaTiempoActual(),
                        nuevos, contextoProblema.bloqueos(), contextoProblema.mantenimientos(),
                        contextoProblema.almacenes(), contextoProblema.vehiculos(), contextoProblema.ciudad(),
                        contextoProblema.configuracionOperacion());
            }
        }
        if (bloqueos != null && !bloqueos.isEmpty()) {
            todosLosBloqueos.addAll(bloqueos);
        }
        if (mantenimientos != null && !mantenimientos.isEmpty()) {
            todosLosMantenimientos.addAll(mantenimientos);
        }
        return new com.paqrap.exposicion.ResumenIncorporacion(incorporados, programados, anteriores, vencidos);
    }

    /**
     * Inicia el ciclo periódico: cada {@code sa} minutos reales se ejecuta
     * {@link #ejecutarSiguienteLote()}.
     *
     * @param tipoEscenario escenario de evaluación a ejecutar
     * @return el registro de la ejecución iniciada
     * @throws IllegalStateException si {@link #esConfiguracionValida()} es falso
     */
    public EjecucionEscenario iniciarCicloPeriodico(TipoEscenario tipoEscenario) {
        if (!esConfiguracionValida()) {
            throw new IllegalStateException("Configuración inválida: se requiere sa > ta > 0 y k > 0 (sa=" + sa
                    + ", ta=" + ta + ", k=" + k + ")");
        }
        this.ejecucionActual = new EjecucionEscenario(UUID.randomUUID().toString(), tipoEscenario,
                contextoProblema.marcaTiempoActual(), sa, k);
        this.fechaFinSimulada = tipoEscenario == TipoEscenario.CINCO_DIAS
                ? contextoProblema.marcaTiempoActual().plusDays(5)
                : null;
        this.ejecucionActual.iniciar();
        // Historial completo de eventos de esta ejecución en disco (evidencia); en memoria solo los recientes.
        gestorLog.iniciarArchivo("ejecucion-" + tipoEscenario + "-"
                + contextoProblema.marcaTiempoActual().toLocalDate() + "-" + ejecucionActual.getIdEjecucion());
        // Antes del primer lote: quien persiste la ejecución la registra aquí, así las averías y
        // solicitudes que se guarden después ya tienen a qué ejecución apuntar.
        Consumer<EjecucionEscenario> oyenteInicio = alIniciar;
        if (oyenteInicio != null) {
            try {
                oyenteInicio.accept(ejecucionActual);
            } catch (Exception ex) {
                log.error("Falló el registro del inicio de la ejecución {}", ejecucionActual.getIdEjecucion(), ex);
            }
        }
        this.detenido = false;
        this.cierreCompletado = false;
        this.loteInterrumpido = false;
        this.bloqueosNotificados.clear();
        this.bloqueosEnUltimaPlanificacion = Set.of();
        this.reloj = null;
        anclarReloj(System.currentTimeMillis(), contextoProblema.marcaTiempoActual(), false);
        this.lotesHastaArrancarReloj = lotesPrecalculados;
        this.historialTramos.clear();
        notificarCierreDeLote();

        this.programador = Executors.newSingleThreadScheduledExecutor();
        long periodoMs = Math.round(sa * 60_000.0);
        // Pre-calcula los lotes iniciales de colchón sin esperar sa segundos reales entre ellos: así el
        // visualizador llena su buffer anti-saltos en < 1 s. Cada lote precalculado agrega sa*k de
        // desfase entre el mapa y el servidor (3 lotes = 37,5 min simulados en 5 días), por eso es un
        // parámetro: el visualizador ya no pierde ninguno porque se publican numerados.
        int precalcular = lotesPrecalculados;
        programador.execute(() -> {
            for (int i = 0; i < precalcular && !detenido; i++) {
                ejecutarLoteProtegido();
            }
        });
        programador.scheduleAtFixedRate(this::ejecutarLoteProtegido, periodoMs, periodoMs, TimeUnit.MILLISECONDS);
        return ejecucionActual;
    }

    /**
     * Bug real corregido (confirmado en vivo: el reloj simulado se congelaba sin ningún rastro en
     * los logs). {@code ScheduledExecutorService.scheduleAtFixedRate} cancela TODAS las
     * ejecuciones futuras de una tarea periódica si esta lanza una excepción no capturada -- en
     * silencio, sin loguear nada, el {@code Future} simplemente queda cancelado y nadie lo
     * observa. Un solo lote con un dato borde (p. ej. un pedido con coordenadas fuera de la
     * ciudad) mataba la ejecución completa para siempre, indistinguible desde fuera de una
     * ejecución sana pero sin pedidos que repartir. Envolver aquí evita que un lote fallido tumbe
     * el ciclo: se loguea el error y el siguiente lote programado sigue intentando con normalidad.
     */
    private void ejecutarLoteProtegido() {
        try {
            ejecutarSiguienteLote();
        } catch (Exception ex) {
            if (detenido) {
                loteInterrumpido = true;
                Thread.interrupted();
                log.info("Lote de planificación interrumpido al detener la ejecución {}: {}",
                        ejecucionActual != null ? ejecucionActual.getIdEjecucion() : "?", ex.getMessage());
            } else {
                log.error("Lote de planificación falló en la ejecución {}; el ciclo periódico continúa en el próximo lote",
                        ejecucionActual != null ? ejecucionActual.getIdEjecucion() : "?", ex);
            }
        }
    }

    /**
     * Pausa el ciclo periódico: los lotes programados siguen "disparando" cada {@code sa} minutos
     * reales, pero {@link #ejecutarSiguienteLote()} no hace nada mientras {@code pausado} sea
     * verdadero — a diferencia de {@link #detener()}, es reversible (no apaga el
     * {@link ScheduledExecutorService}).
     *
     * @throws IllegalStateException si el ciclo no está en curso
     */
    public synchronized void pausar() {
        if (detenido || ejecucionActual == null) {
            throw new IllegalStateException("No hay una ejecución en curso para pausar");
        }
        pausado = true;
        ejecucionActual.setEstado(EstadoEjecucion.PAUSADA);
        // El mapa se detiene en la hora que muestra ahora (la misma para todos).
        if (reloj != null && reloj.corriendo()) {
            anclarReloj(System.currentTimeMillis(), instanteVisible(), false);
            avisarCambioReloj();
        }
    }

    /**
     * Reanuda un ciclo previamente pausado con {@link #pausar()}.
     *
     * @throws IllegalStateException si el ciclo no está en curso o no está pausado
     */
    public synchronized void reanudar() {
        if (detenido || ejecucionActual == null) {
            throw new IllegalStateException("No hay una ejecución en curso para reanudar");
        }
        pausado = false;
        ejecucionActual.setEstado(EstadoEjecucion.EN_CURSO);
        if (reloj != null && !reloj.corriendo() && lotesHastaArrancarReloj <= 0) {
            anclarReloj(System.currentTimeMillis(), reloj.anclaSimulada(), true);
            avisarCambioReloj();
            // El ciclo siguió "disparando" en pausa: el próximo lote puede caer hasta sa después. Si el
            // colchón quedó corto, se calcula uno ya para que el mapa no se quede esperando.
            double colchonHoras = Duration.between(reloj.anclaSimulada(), contextoProblema.marcaTiempoActual())
                    .toSeconds() / 3600.0;
            if (colchonHoras < (sa / 60.0) * k && programador != null) {
                programador.execute(this::ejecutarLoteProtegido);
            }
        }
    }

    public boolean estaPausado() {
        return pausado;
    }

    /**
     * Recorta {@link #todosLosBloqueos} al horizonte real de {@code pedidos} (desde el ingreso
     * más temprano hasta el plazo más lejano) -- ver {@link Bloqueo#filtrarEnHorizonte}.
     */
    private List<Bloqueo> bloqueosDelLote(List<Pedido> pedidos, LocalDateTime instanteReferencia) {
        LocalDateTime desde = pedidos.stream().map(Pedido::getFechaIngreso).min(LocalDateTime::compareTo)
                .orElse(instanteReferencia);
        LocalDateTime hasta = pedidos.stream().map(Pedido::getFechaLimite).max(LocalDateTime::compareTo)
                .orElse(instanteReferencia.plusHours(48));
        return Bloqueo.filtrarEnHorizonte(todosLosBloqueos, desde, hasta);
    }

    /**
     * Asegura que los datos oficiales del curso estén cargados para el mes de {@code instante}.
     * Bloqueos y mantenimiento se cargan también un mes por adelantado -- el margen extra evita
     * que un lote aterrice justo en un mes aún no cargado cuando {@code sa * k} avanza varias
     * horas de una sola vez (p. ej. escenario de colapso logístico), y no tiene costo: son datos
     * de disponibilidad/tránsito, no candidatos a planificar. Pedidos, en cambio, SOLO se cargan
     * del mes actual: adelantarlos inflaría el problema que ve el planificador con pedidos de un
     * mes que ni siquiera ha empezado (confirmado empíricamente -- precargar +1 mes duplicó el
     * tamaño de la instancia del primer lote y disparó su tiempo de cómputo varias veces). No hace
     * nada si no hay {@link #cargadorRecursos} configurado (carga automática desactivada).
     */
    private void asegurarDatosOficialesCargados(LocalDateTime instante) {
        if (cargadorRecursos == null) {
            return;
        }
        cargarPedidosSiFalta(YearMonth.from(instante));
        for (YearMonth mes : List.of(YearMonth.from(instante), YearMonth.from(instante).plusMonths(1))) {
            cargarBloqueosSiFalta(mes);
            int mes1Bimestre = ((mes.getMonthValue() - 1) / 2) * 2 + 1;
            cargarMantenimientoSiFalta(mes.getYear(), mes1Bimestre);
        }
    }

    /**
     * Carga el archivo oficial de pedidos del mes dado, si aún no se había cargado. A diferencia
     * de bloqueos/mantenimiento, no hay reciclaje cíclico entre años -- el profesor confirmó que
     * ningún algoritmo agota los pedidos ya provistos por el curso (2026-2028), así que un mes sin
     * archivo real simplemente no aporta pedidos nuevos (se registra, no se trata como error).
     *
     * <p>Descarta de una los pedidos con {@code fechaIngreso} anterior a
     * {@link #instanteInicioEscenario}: no pertenecen a esta ejecución (ver el comentario del
     * campo), así que ni siquiera entran a {@link #pedidosPorIncorporar}.
     */
    private void cargarPedidosSiFalta(YearMonth mes) {
        if (!mesesPedidosCargados.add(mes)) {
            return;
        }
        try {
            cargadorRecursos.cargarPedidos(mes.getYear(), mes.getMonthValue()).getPedidos().stream()
                    .filter(p -> !p.getFechaIngreso().isBefore(instanteInicioEscenario))
                    .forEach(pedidosPorIncorporar::add);
        } catch (IOException ex) {
            log.info("Sin pedidos oficiales para {} (fuera del rango provisto por el curso): {}", mes,
                    ex.getMessage());
        }
    }

    /** Carga los bloqueos oficiales del mes dado (con reciclaje cíclico de año, ver {@link CargadorRecursos}). */
    private void cargarBloqueosSiFalta(YearMonth mes) {
        if (!mesesBloqueosCargados.add(mes)) {
            return;
        }
        try {
            todosLosBloqueos.addAll(cargadorRecursos.cargarBloqueos(mes.getYear(), mes.getMonthValue()).getBloqueos());
        } catch (IOException ex) {
            log.warn("No se pudieron cargar los bloqueos oficiales de {}: {}", mes, ex.getMessage());
        }
    }

    /** Carga el mantenimiento oficial del bimestre {@code [mes1, mes1+1]} de {@code anio} (plantilla reutilizada). */
    private void cargarMantenimientoSiFalta(int anio, int mes1) {
        String clave = anio + "-" + mes1;
        if (!bimestresMantenimientoCargados.add(clave)) {
            return;
        }
        try {
            todosLosMantenimientos.addAll(
                    cargadorRecursos.cargarMantenimiento(anio, mes1, mes1 + 1, contextoProblema.vehiculos()));
        } catch (IOException ex) {
            log.warn("No se pudo cargar el mantenimiento oficial del bimestre {}-{} de {}: {}", mes1, mes1 + 1,
                    anio, ex.getMessage());
        }
    }

    /**
     * Ejecuta un ciclo: aplica solicitudes vencidas, invoca al planificador, simula el avance de
     * {@code sa * k} minutos de tiempo simulado y actualiza el contexto y el reporte de
     * desempeño. Se detiene automáticamente si detecta un pedido incumplido (falla dura: la
     * política de entrega a tiempo es irrenunciable).
     */
    public synchronized void ejecutarSiguienteLote() {
        if (detenido || pausado) {
            return;
        }
        hiloLote = Thread.currentThread();
        try {
            ejecutarSiguienteLoteInterno();
        } finally {
            hiloLote = null;
        }
    }

    private void ejecutarSiguienteLoteInterno() {
        if (detenido || pausado) {
            return;
        }

        // Desglose de tiempo por fase (bug real en investigacion: reporte directo de hasta 157s
        // reales sin que el reloj avance, mientras la CPU del contenedor estaba casi en 0% -- no
        // es un bloqueo/deadlock, es alguna fase tomando mucho mas de lo esperado. El log anterior
        // solo media planificador.planificarRutas(), que en el lote sospechoso dio 0.000s -- la
        // demora esta en otra parte de este metodo. Se mide cada fase para encontrar cual.
        long tInicioLote = System.currentTimeMillis();
        eventosIncidenciaLote.clear();
        asegurarDatosOficialesCargados(contextoProblema.marcaTiempoActual());
        registrarBloqueosActivos();
        long tDespuesCarga = System.currentTimeMillis();
        aplicarSolicitudesVencidas();
        liberarAveriasVencidas(contextoProblema.marcaTiempoActual());
        aplicarMantenimientos(contextoProblema.marcaTiempoActual());
        long tDespuesSolicitudes = System.currentTimeMillis();

        // Q&A oficial del curso (fila 16, respuesta sobre CAMBIO_VELOCIDAD en caliente): "todo
        // vehículo en el almacén o en ruta es vuelto a planificar en cada iteración, al margen que
        // luego de la planificación mantenga la misma ruta o cambie" -- a diferencia de la versión
        // anterior de este método (que protegía toda ruta EN_EJECUCION de principio a fin), cada
        // lote abandona la ruta de TODO vehículo que no esté en medio de un handoff físico real
        // (ver más abajo) y libera sus pedidos aún no entregados al mismo pool que compite el
        // planificador; si nada cambió, lo más probable es que el planificador le devuelva la
        // misma secuencia -- "cumple" la regla igual, sin desperdiciar cómputo artificialmente.
        //
        // Única excepción deliberada: un vehículo ActividadVehiculo.ENTREGANDO (ya llegó al
        // destino y está a mitad del servicio de 1h) no se toca -- no tiene sentido de negocio
        // "replanificar" un paquete que ya está en la puerta del cliente a mitad de entrega. Su
        // ruta completa (incluidas las paradas aún no visitadas DESPUÉS de esta) se protege tal
        // cual hasta que termine ese servicio; se vuelve candidata a replanificación recién en el
        // lote donde ya no esté ENTREGANDO.
        List<Ruta> rutasEnEjecucion = contextoProblema.vehiculos().stream()
                .map(UnidadTransporte::rutaEnEjecucion)
                .filter(java.util.Objects::nonNull)
                .toList();
        //
        // Revisión posterior (reporte directo con capturas: "este vehículo cambiaba de ruta a cada
        // rato", "nunca llegó al destino que me marcaba"): abandonar TODA ruta en cada lote hacía
        // que el planificador redistribuyera la flota desde cero cada sa segundos -- con IPSO, cuyo
        // agrupamiento depende de la posición de cada vehículo, las asignaciones se intercambiaban
        // entre lotes y los vehículos zigzagueaban sin llegar nunca. La regla pide RE-EVALUAR a
        // todos en cada iteración, no cambiarles la ruta siempre ("al margen que luego mantenga la
        // misma ruta o cambie"): ahora una ruta en curso se mantiene si sigue siendo factible (ver
        // sigueSiendoFactible) y solo se replanifica si dejó de serlo.
        LocalDateTime instanteEvaluacion = contextoProblema.marcaTiempoActual();
        Set<Bloqueo> bloqueosActuales = todosLosBloqueos.stream()
                .filter(b -> b.estaVigente(instanteEvaluacion)).collect(java.util.stream.Collectors.toSet());
        // Antes, CUALQUIER bloqueo nuevo en la ciudad abandonaba la ruta de toda la flota (medido:
        // 105 rutas abandonadas en 6 lotes de 5 días, y el bloqueo solo tocaba el camino de 1). Ahora
        // solo se abandona la ruta cuyo camino pendiente pasa por un bloqueo nuevo; el resto sigue
        // si todavía llega a tiempo (sigueSiendoFactible ya considera todos los bloqueos vigentes).
        Set<Bloqueo> bloqueosPrevios = bloqueosEnUltimaPlanificacion;
        Set<Nodo> nodosBloqueosNuevos = bloqueosActuales.stream()
                .filter(b -> !bloqueosPrevios.contains(b))
                .flatMap(b -> b.getSecuenciaNodos().stream())
                .collect(java.util.stream.Collectors.toSet());
        bloqueosEnUltimaPlanificacion = bloqueosActuales;
        boolean modoLiberar = modoAbandono.startsWith("liberar:");
        double horasUrgencia = modoAbandono.startsWith("urgencia:") ? Double.parseDouble(modoAbandono.substring(9))
                : modoLiberar ? Double.parseDouble(modoAbandono.substring(8)) : -1;
        Set<Pedido> pedidosConRuta = rutasEnEjecucion.stream().flatMap(r -> r.getSecuenciaParadas().stream())
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA).map(ParadaPlanificada::getPedido)
                .collect(java.util.stream.Collectors.toSet());
        List<Pedido> urgentesSinRuta = horasUrgencia <= 0 ? List.of() : contextoProblema.pedidos().stream()
                .filter(p -> p.getEstado() == EstadoPedido.PENDIENTE && !pedidosConRuta.contains(p)
                        && p.getFechaLimite().isBefore(instanteEvaluacion.plusMinutes(Math.round(horasUrgencia * 60))))
                .sorted(java.util.Comparator.comparing(Pedido::getFechaLimite))
                .toList();
        boolean hayUrgenteSinRuta = !urgentesSinRuta.isEmpty();
        java.util.function.Predicate<Ruta> protegida = r ->
                r.getUnidadTransporte().getActividadActual() == com.paqrap.dominio.ActividadVehiculo.ENTREGANDO
                        || r.getUnidadTransporte().getActividadActual() == com.paqrap.dominio.ActividadVehiculo.TRASVASANDO
                        // Entrega a medias (servicio iniciado y no terminado): nunca se abandona.
                        || r.getSecuenciaParadas().stream().anyMatch(p -> p.getHoraInicioServicio() != null
                                && p.getEstado() != EstadoParada.CUMPLIDA);
        // Rutas que ya salieron cargadas: por defecto SÍ se pueden reorganizar. Regla del profesor:
        // "no existe replanificación; en cada corte los vehículos en ruta son almacenes móviles y se
        // resuelve el problema completo". El producto es uno solo (P): lo que lleva a bordo una unidad
        // liberada sirve a cualquier pedido sin volver a cargar (ClusterizadorPedidos usa aBordo como
        // stock), así que un pedido que "cambia de vehículo" no es un paquete que salta de camión.
        // Probado fijar esas rutas (paqrap.fijarCargadas=true) en el banco de 5 días, 16 fechas
        // (2026-11-19): colapso medio 1,96 → 1,43 días, peor en las 16 fechas. Se deja como opción.
        boolean fijarCargadas = Boolean.parseBoolean(System.getProperty("paqrap.fijarCargadas", "false"));
        java.util.function.Predicate<Ruta> yaCargada = r -> fijarCargadas
                && !r.tieneCargaPendiente() && !r.tieneTrasvasePendiente()
                && r.getUnidadTransporte().getCargaABordo() > 0;
        Set<Ruta> liberadasPorUrgencia = modoLiberar
                ? rutasALiberarPorUrgencia(urgentesSinRuta, rutasEnEjecucion.stream().filter(protegida.negate()).toList(),
                        instanteEvaluacion)
                : Set.of();
        List<Ruta> rutasEnCurso = rutasEnEjecucion.stream()
                .filter(r -> protegida.test(r)
                        || (yaCargada.test(r) && sigueSiendoFactible(r, instanteEvaluacion))
                        || (("todas".equals(modoAbandono)
                                        ? nodosBloqueosNuevos.isEmpty()
                                        : modoLiberar
                                                ? !liberadasPorUrgencia.contains(r) && !caminoPendienteCruza(r, nodosBloqueosNuevos, List.copyOf(bloqueosPrevios), instanteEvaluacion)
                                                : !hayUrgenteSinRuta && !caminoPendienteCruza(r, nodosBloqueosNuevos, List.copyOf(bloqueosPrevios), instanteEvaluacion))
                                && sigueSiendoFactible(r, instanteEvaluacion)))
                .toList();
        abandonarRutasParaReplanificar(rutasEnEjecucion, rutasEnCurso);
        List<Pedido> pedidosDelLote = new ArrayList<>(contextoProblema.pedidos());
        // pedidosPorIncorporar puede traer de golpe el archivo de un mes entero (p. ej. 5000
        // pedidos) apenas se auto-carga -- solo se le entregan al planificador los que ya
        // "llegaron" (fechaIngreso <= instante de este lote); el resto se queda en la cola para
        // que lotes futuros los incorporen cuando su momento llegue. Sin este filtro, el
        // planificador vería de una todo el mes desde el primer lote, igual que pasaba con los
        // bloqueos antes de recortarlos por horizonte (ver bloqueosDelLote).
        if (!pedidosPorIncorporar.isEmpty()) {
            LocalDateTime ahora = contextoProblema.marcaTiempoActual();
            List<Pedido> liberadosAhora = pedidosPorIncorporar.stream()
                    .filter(p -> !p.getFechaIngreso().isAfter(ahora))
                    .toList();
            pedidosDelLote.addAll(liberadosAhora);
            pedidosPorIncorporar.removeAll(liberadosAhora);
        }

        pedidosDelLote.forEach(p -> historialPedidos.put(p.getIdPedido(), p));

        // Recorta el universo completo de bloqueos al horizonte real de ESTE lote (desde el
        // ingreso más temprano hasta el plazo más lejano de los pedidos vigentes) -- evita que
        // cada consulta de distancia tenga que descartar, una y otra vez, bloqueos de meses que
        // no tienen nada que ver con lo que se está planificando ahora mismo.
        List<Bloqueo> bloqueosDelLote = bloqueosDelLote(pedidosDelLote, contextoProblema.marcaTiempoActual());

        // Trasvase: antes del planificador, rescatar la carga de las unidades averiadas que siguen
        // en el sitio. Lo rescatado no se le ofrece al planificador (ya tiene unidad asignada).
        List<Ruta> rutasTrasvase = PlanificadorTrasvase.planificar(contextoProblema.vehiculos(),
                new PlanificadorTrasvase.ContextoProblemaVista(contextoProblema.marcaTiempoActual(),
                        contextoProblema.ciudad(), bloqueosDelLote, todosLosMantenimientos,
                        contextoProblema.configuracionOperacion()));
        for (Ruta rescate : rutasTrasvase) {
            rescate.getUnidadTransporte().agregarRuta(rescate);
            log.info("Trasvase planificado: {} recoge de {} los pedidos {}", rescate.getUnidadTransporte(),
                    rescate.getOrigenTrasvase(), rescate.getSecuenciaParadas().stream()
                            .map(p -> p.getPedido().getIdPedido()).toList());
        }

        // Entregas parciales: un pedido puede ir repartido entre varias unidades. Se marca cuánto de
        // cada uno ya va en rutas que siguen (en curso o de trasvase) y al planificador se le ofrece
        // solo lo que falta -- incluidos los pedidos de una ruta recién abandonada, que vuelven a competir.
        java.util.Map<Pedido, Integer> comprometido = new java.util.HashMap<>();
        java.util.stream.Stream.concat(rutasEnCurso.stream(), rutasTrasvase.stream())
                .flatMap(r -> r.getSecuenciaParadas().stream())
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA && p.getEstado() != EstadoParada.REASIGNADA)
                .forEach(p -> comprometido.merge(p.getPedido(), p.getCantidadAEntregar(), Integer::sum));
        pedidosDelLote.forEach(p -> p.setCantidadComprometida(comprometido.getOrDefault(p, 0)));
        List<Pedido> pedidosParaPlanificar = pedidosDelLote.stream()
                .filter(p -> p.cantidadPorPlanificar() > 0)
                .toList();
        ContextoProblema contextoDelLote = new ContextoProblema(contextoProblema.marcaTiempoActual(),
                pedidosParaPlanificar, bloqueosDelLote, todosLosMantenimientos,
                contextoProblema.almacenes(), contextoProblema.vehiculos(), contextoProblema.ciudad(),
                contextoProblema.configuracionOperacion());

        if (detenido || Thread.currentThread().isInterrupted()) {
            loteInterrumpido = true;
            Thread.interrupted();
            return;
        }

        long inicioMs = System.currentTimeMillis();
        List<Ruta> rutasNuevas = planificador.planificarRutas(contextoDelLote);
        if (detenido || Thread.currentThread().isInterrupted()) {
            loteInterrumpido = true;
            Thread.interrupted();
            return;
        }
        // Ni ALNS ni IPSO registran la ruta que crean en UnidadTransporte.getRutas() -- sin esto,
        // UnidadTransporte.rutaEnEjecucion() (de donde sale rutasEnCurso arriba) siempre
        // encontraba una lista vacía y devolvía null, así que el fix de continuidad entre lotes
        // nunca se activaba en la práctica (bug real, confirmado: esta línea faltaba por completo
        // en todo el código antes de este fix).
        for (Ruta ruta : rutasNuevas) {
            ruta.getUnidadTransporte().agregarRuta(ruta);
            // Red de seguridad para cualquier planificador (IPSO ya lo programa con su elección de
            // almacén): una ruta con paquetes que parte fuera de un almacén primero pasa a cargar.
            Nodo posicion = ruta.getUnidadTransporte().getPosicion();
            if (!ruta.getSecuenciaParadas().isEmpty() && ruta.getAlmacenCarga() == null && !ruta.tieneTrasvasePendiente()
                    && ruta.cargaTotal() > ruta.getUnidadTransporte().getCargaABordo()
                    && contextoProblema.almacenes().stream().noneMatch(a -> a.getPosicion().equals(posicion))) {
                Almacen carga = Almacen.masCercanoConStock(contextoProblema.almacenes(), posicion);
                if (carga != null) {
                    ruta.programarCarga(carga);
                }
            }
            // Si el planificador atendió con stock de almacén un pedido que también estaba a bordo
            // de una unidad averiada, esos paquetes pasan a ser sobrantes: vuelven al central con ella.
            for (ParadaPlanificada parada : ruta.getSecuenciaParadas()) {
                contextoProblema.vehiculos().forEach(u -> u.quitarCargaVarada(parada.getPedido()));
            }
        }
        double segundosComputo = (System.currentTimeMillis() - inicioMs) / 1000.0;
        // Instrumentacion temporal para recalibrar ConfiguracionALNS.maxIteraciones contra carga
        // real (pedido directo: "recalibremos" tras encontrar que el 350 actual nunca se valido
        // empiricamente -- el experimento historico solo igualo el presupuesto con IPSO a 300,
        // nunca lo tuneo). getUltimaIteracionMejora() ya existia en SolucionadorALNS como
        // diagnostico de convergencia; nunca se habia conectado a logging en produccion. Si la
        // mejora deja de ocurrir mucho antes de maxIteraciones en lotes reales pesados, es
        // evidencia directa de presupuesto desperdiciado.
        if (planificador instanceof com.paqrap.alns.SolucionadorALNS alns) {
            log.info("Convergencia ALNS: ultima mejora en iteracion {} ({} pedidos en este lote)",
                    alns.getUltimaIteracionMejora(), pedidosParaPlanificar.size());
        }
        // INFO siempre (no solo al exceder el presupuesto): visibilidad operativa real del costo
        // de cada lote -- antes solo se sabia si se disparaba el warning de "supera el
        // presupuesto", sin ningun numero para los casos normales. Util para calibrar sa/ta contra
        // datos reales (p. ej. los meses mas pesados del curso, 2027-2028, que plafonan en 5000
        // pedidos/mes) sin tener que instrumentar el codigo cada vez.
        log.info("Lote planificado: {} pedidos ofrecidos, {} rutas nuevas, {}s de computo",
                pedidosParaPlanificar.size(), rutasNuevas.size(), String.format(java.util.Locale.US, "%.3f", segundosComputo));
        if (segundosComputo > tiempoMaximoComputoSegundos) {
            log.warn("La planificación tomó {}s, supera el presupuesto de {}s", segundosComputo,
                    tiempoMaximoComputoSegundos);
        }

        List<Ruta> todasLasRutas = new ArrayList<>(rutasEnCurso);
        todasLasRutas.addAll(rutasTrasvase);
        todasLasRutas.addAll(rutasNuevas);

        double horasAvance = (sa / 60.0) * k;
        if (fechaFinSimulada != null) {
            long segundosRestantes = Duration.between(contextoProblema.marcaTiempoActual(), fechaFinSimulada)
                    .getSeconds();
            horasAvance = Math.min(horasAvance, Math.max(0, segundosRestantes) / 3600.0);
        }
        List<Pedido> noAsignados = pedidosNoAsignados(todasLasRutas, pedidosDelLote);
        anclaUltimoLote = contextoProblema.marcaTiempoActual();
        long tAntesSimular = System.currentTimeMillis();
        ultimosEventos = new ArrayList<>(
                motorSimulacion.simularRutas(todasLasRutas, noAsignados, contextoDelLote, 0.0, horasAvance));
        ultimasRutas = todasLasRutas;
        registrarTramosDelLote(todasLasRutas, anclaUltimoLote,
                anclaUltimoLote.plusSeconds(Math.round(horasAvance * 3600.0)));
        long tDespuesSimular = System.currentTimeMillis();

        // Costo de lo RECORRIDO en el lote. Antes se sumaba el costo estimado completo de cada ruta
        // nueva (ida, regreso al punto de partida y, con IPSO, penalizaciones) y no se descontaba si
        // la ruta se abandonaba: cada reorganización lo inflaba (medido: S/ 23 404 contra ~4 452).
        reporte.sumarCosto(motorSimulacion.getCostoRecorrido());
        reporte.incrementarEntregados(motorSimulacion.getPedidosCompletados().size());

        LocalDateTime instanteAnterior = contextoProblema.marcaTiempoActual();
        LocalDateTime nuevoInstante = instanteAnterior.plusSeconds(Math.round(horasAvance * 3600.0));
        if (fechaFinSimulada != null && nuevoInstante.isAfter(fechaFinSimulada)) {
            nuevoInstante = fechaFinSimulada;
        }
        registrarBloqueosQueComienzan(instanteAnterior, nuevoInstante);
        ultimosEventos.addAll(eventosIncidenciaLote);

        recargarAlmacenesSiCorrespondeMedianoche(instanteAnterior, nuevoInstante);

        List<Pedido> pedidosVigentes = actualizarEstadosYFiltrarPendientes(pedidosDelLote, nuevoInstante, todasLasRutas);
        long tFinLote = System.currentTimeMillis();
        // Desglose completo del lote -- ver el comentario de tInicioLote. "simular" es
        // MotorSimulacion.simularRutas (recorre TODAS las rutas en_curso+nuevas, llama
        // CalculadorDistancia por cada tramo -- la sospecha principal con rutasEnCurso creciendo
        // sin tope en escenarios largos); "cierre" cubre recarga de almacenes + estados de pedidos.
        log.info("Desglose de lote: carga={}ms solicitudes={}ms planificar={}ms simular={}ms cierre={}ms TOTAL={}ms"
                        + " ({} rutas en curso, {} rutas nuevas)",
                tDespuesCarga - tInicioLote, tDespuesSolicitudes - tDespuesCarga, Math.round(segundosComputo * 1000),
                tDespuesSimular - tAntesSimular, tFinLote - tDespuesSimular, tFinLote - tInicioLote,
                rutasEnCurso.size(), rutasNuevas.size());

        // Se guarda con el universo COMPLETO (todosLosBloqueos/todosLosMantenimientos), no con las
        // versiones recortadas de este lote -- así el próximo lote vuelve a recortar fresco según
        // sus propios pedidos vigentes.
        contextoProblema = new ContextoProblema(nuevoInstante, pedidosVigentes, todosLosBloqueos,
                todosLosMantenimientos, contextoProblema.almacenes(), contextoProblema.vehiculos(),
                contextoProblema.ciudad(), contextoProblema.configuracionOperacion());
        actualizarRelojAlCerrarLote(instanteAnterior);

        boolean hayIncumplimiento = pedidosVigentes.stream().anyMatch(p -> p.getEstado() == EstadoPedido.INCUMPLIDA);
        if (hayIncumplimiento) {
            reporte.incrementarIncumplidos(1);
            ejecucionActual.setEstado(EstadoEjecucion.DETENIDA_POR_INCUMPLIMIENTO);
            detener();
            notificarCierreDeLote();
            return;
        }

        if (fechaFinSimulada != null && !nuevoInstante.isBefore(fechaFinSimulada)) {
            detener();
            notificarCierreDeLote();
            return;
        }

        ejecucionActual.setEstado(EstadoEjecucion.EN_CURSO);
        notificarCierreDeLote();
    }

    /**
     * Callback que se invoca en ESTE hilo (el del ciclo periódico) justo al cerrar cada lote,
     * cuando el estado ya quedó consistente -- ver {@code ServicioPlanificacionImpl}, que lo usa
     * para publicar una instantánea inmutable del estado.
     *
     * <p>Bug real corregido: las consultas REST/WebSocket leían directamente los objetos mutables
     * del dominio desde otro hilo, sin sincronización, mientras este hilo los modificaba a medio
     * lote ({@code abandonarRutasParaReplanificar} deja vehículos {@code DISPONIBLE} y rutas
     * {@code REEMPLAZADA} ANTES de planificar; {@code MotorSimulacion} mueve posiciones vehículo
     * por vehículo). Una consulta que caía en ese intervalo devolvía un estado a medias -- p. ej.
     * un vehículo en ruta sin ruta activa -- y el visualizador perdía su camino real.
     */
    private volatile Runnable alCerrarLote;

    public void setAlCerrarLote(Runnable alCerrarLote) {
        this.alCerrarLote = alCerrarLote;
    }

    /** Se invoca una vez, al crear la ejecución y antes de su primer lote. */
    private volatile Consumer<EjecucionEscenario> alIniciar;
    /** Se invoca por cada avería aplicada (al iniciar o en caliente), en el hilo del orquestador. */
    private volatile Consumer<RegistroAveria> alRegistrarAveria;
    /** Se invoca por cada solicitud vencida, se haya aplicado o descartado por error. */
    private volatile Consumer<SolicitudProcesada> alProcesarSolicitud;

    public void setAlIniciar(Consumer<EjecucionEscenario> alIniciar) {
        this.alIniciar = alIniciar;
    }

    public void setAlRegistrarAveria(Consumer<RegistroAveria> alRegistrarAveria) {
        this.alRegistrarAveria = alRegistrarAveria;
    }

    public void setAlProcesarSolicitud(Consumer<SolicitudProcesada> alProcesarSolicitud) {
        this.alProcesarSolicitud = alProcesarSolicitud;
    }

    /** Resultado de procesar una solicitud en caliente: {@code detalle} explica un descarte. */
    public record SolicitudProcesada(SolicitudOperacion solicitud, boolean aplicada, String detalle) {
    }

    /**
     * Cuántas solicitudes que cambian la configuración (todas menos {@code AVERIA}) se aplicaron de
     * verdad. Quien persiste la configuración maestra la guarda cuando este número cambia, no al
     * programar la solicitud (que puede aplicarse varios lotes después).
     */
    private volatile long cambiosConfiguracionAplicados;

    public long getCambiosConfiguracionAplicados() {
        return cambiosConfiguracionAplicados;
    }

    private void notificarCierreDeLote() {
        Runnable callback = alCerrarLote;
        if (callback != null) {
            try {
                callback.run();
            } catch (Exception ex) {
                log.error("Falló la publicación del estado al cerrar el lote", ex);
            }
        }
        // El archivo .jsonl se vuelca a disco en cada lote: un apagado brusco pierde a lo sumo el
        // lote en curso (antes, hasta 499 eventos).
        gestorLog.volcar();
    }

    /**
     * Descarta los bloqueos que ya terminaron hace más de un margen. Antes cada mes cargado se
     * quedaba para siempre en {@link #todosLosBloqueos} (y en {@link #bloqueosNotificados}), y cada
     * lote los recorría todos al filtrar, notificar y calcular caminos: en un colapso de meses, la
     * lista crecía con todos los meses ya pasados. El margen (al menos 2 h, o dos lotes) conserva
     * los que el mapa aún reproduce del lote anterior.
     */
    private void purgarBloqueosVencidos(LocalDateTime ahora) {
        double horasLote = (sa / 60.0) * k;
        LocalDateTime limite = ahora.minusMinutes(Math.round(Math.max(2.0, 2 * horasLote) * 60));
        todosLosBloqueos.removeIf(b -> b.getFechaFin().isBefore(limite));
        bloqueosNotificados.removeIf(b -> b.getFechaFin().isBefore(limite));
    }

    private void registrarBloqueosActivos() {
        LocalDateTime ahora = contextoProblema.marcaTiempoActual();
        purgarBloqueosVencidos(ahora);
        todosLosBloqueos.stream()
                .filter(bloqueo -> bloqueo.estaVigente(ahora))
                .filter(bloqueo -> bloqueosNotificados.add(bloqueo))
                .forEach(bloqueo -> eventosIncidenciaLote.add(
                        motorSimulacion.registrarBloqueoCalle(0.0, contextoProblema, bloqueo)));
    }

    private void registrarBloqueosQueComienzan(LocalDateTime desde, LocalDateTime hasta) {
        todosLosBloqueos.stream()
                .filter(bloqueo -> !bloqueo.getFechaInicio().isBefore(desde)
                        && !bloqueo.getFechaInicio().isAfter(hasta))
                .filter(bloqueo -> bloqueosNotificados.add(bloqueo))
                .forEach(bloqueo -> {
                    double horasDesdeInicio = java.time.Duration.between(desde, bloqueo.getFechaInicio())
                            .toSeconds() / 3600.0;
                    eventosIncidenciaLote.add(
                            motorSimulacion.registrarBloqueoCalle(horasDesdeInicio, contextoProblema, bloqueo));
                });
    }

    /** Detiene el ciclo periódico. Si la ejecución no terminó por incumplimiento, la marca {@code FINALIZADA}. */
    public void detener() {
        detenerSiActivo(EstadoEjecucion.FINALIZADA);
    }

    /**
     * Detiene el ciclo periódico de forma idempotente.
     *
     * @return {@code true} si esta llamada ejecutó el cierre, o {@code false} si ya estaba cerrada.
     */
    public boolean detenerSiActivo() {
        return detenerSiActivo(EstadoEjecucion.FINALIZADA);
    }

    /**
     * Detiene el ciclo porque el backend se apaga: la ejecución queda {@code INTERRUMPIDA} con motivo
     * {@code REINICIO_SERVIDOR}, y el reporte final se arma igual con lo simulado hasta aquí.
     */
    public void detenerPorApagado() {
        detenido = true;
        interrumpirProgramadorSiExterno();
        synchronized (this) {
            if (cierreCompletado) {
                return;
            }
            motivoForzado = "REINICIO_SERVIDOR";
            ejecutarCierreSincronizado(EstadoEjecucion.INTERRUMPIDA);
        }
    }

    private String motivoForzado;

    private boolean detenerSiActivo(EstadoEjecucion estadoFinal) {
        detenido = true;
        interrumpirProgramadorSiExterno();
        synchronized (this) {
            if (cierreCompletado) {
                return false;
            }
            ejecutarCierreSincronizado(estadoFinal);
            return true;
        }
    }

    private void interrumpirProgramadorSiExterno() {
        ScheduledExecutorService exec = programador;
        if (exec == null) {
            return;
        }
        // Si quien detiene es un hilo externo (p. ej. petición HTTP), interrumpimos al hilo del lote
        // para abortar cuanto antes la planificación en curso; si es el propio hilo del lote (colapso
        // o fin de periodo), solo hacemos shutdown() para no auto-interrumpir el cierre/BD.
        if (Thread.currentThread() != hiloLote) {
            exec.shutdownNow();
        } else {
            exec.shutdown();
        }
    }

    private void ejecutarCierreSincronizado(EstadoEjecucion estadoFinal) {
        cierreCompletado = true;
        if (programador != null) {
            programador.shutdown();
        }
        if (ejecucionActual != null && ejecucionActual.getEstado() != EstadoEjecucion.DETENIDA_POR_INCUMPLIMIENTO
                && ejecucionActual.getEstado() != EstadoEjecucion.INTERRUMPIDA) {
            ejecucionActual.setEstado(estadoFinal);
        }
        if (ejecucionActual != null) {
            ejecucionActual.registrarFin();
            notificarCierreDeLote();
        }
        gestorLog.cerrar();
    }

    public String getMotivoFinalizacion() {
        if (ejecucionActual.getEstado() == EstadoEjecucion.DETENIDA_POR_INCUMPLIMIENTO) return "COLAPSO";
        if (motivoForzado != null) return motivoForzado;
        if (fechaFinSimulada != null && !contextoProblema.marcaTiempoActual().isBefore(fechaFinSimulada))
            return "PERIODO_COMPLETADO";
        return "PARADA_MANUAL";
    }

    public ContextoProblema getContextoProblema() {
        return contextoProblema;
    }

    public ReporteDesempeno getReporte() {
        return reporte;
    }

    /** Una avería ocurrida en la ejecución (provocada en caliente o al iniciar). */
    public record RegistroAveria(String idUnidad, String tipoVehiculo, TipoAveria tipo, LocalDateTime inicio,
            LocalDateTime finEstimado, LocalDateTime trasladoAlmacen, int x, int y) {
    }

    /** Historial de averías de la ejecución; solo crece (una por avería aplicada). */
    private final List<RegistroAveria> historialAverias = new CopyOnWriteArrayList<>();

    public List<RegistroAveria> getHistorialAverias() {
        return List.copyOf(historialAverias);
    }

    private void registrarAveriaEnHistorial(UnidadTransporte unidad) {
        Averia a = unidad.getAveriaActual();
        if (a == null) return;
        RegistroAveria registro = new RegistroAveria(unidad.getIdUnidad(), unidad.getTipoVehiculo().getId(), a.tipo(),
                a.fechaInicio(), a.fechaFinEstimada(), a.fechaTrasladoAlmacen(), unidad.getPosicion().x(),
                unidad.getPosicion().y());
        historialAverias.add(registro);
        Consumer<RegistroAveria> oyente = alRegistrarAveria;
        if (oyente != null) {
            try {
                oyente.accept(registro);
            } catch (Exception ex) {
                log.error("No se pudo registrar la avería de {}: {}", registro.idUnidad(), ex.getMessage());
            }
        }
    }

    /**
     * Copia del calendario de mantenimientos conocido. Llamar desde el hilo del orquestador (p. ej.
     * en el aviso de cierre de lote): {@code todosLosMantenimientos} crece en ese hilo.
     */
    public List<Mantenimiento> getMantenimientos() {
        return List.copyOf(todosLosMantenimientos);
    }

    public EjecucionEscenario getEjecucionActual() {
        return ejecucionActual;
    }

    /** @return las rutas calculadas en el último lote ejecutado (vacío si aún no corrió ninguno) */
    public List<Ruta> getUltimasRutas() {
        return ultimasRutas;
    }

    /** @return los eventos de simulación generados en el último lote ejecutado */
    public List<com.paqrap.simulador.EventoSimulacion> getUltimosEventos() {
        return ultimosEventos;
    }

    /** @return el instante simulado desde el cual {@link #getUltimosEventos()} mide sus horas relativas */
    public LocalDateTime getAnclaUltimoLote() {
        return anclaUltimoLote;
    }

    private List<Pedido> pedidosNoAsignados(List<Ruta> rutas, List<Pedido> todosPedidos) {
        var asignados = rutas.stream()
                .flatMap(r -> r.getSecuenciaParadas().stream())
                .map(ParadaPlanificada::getPedido)
                .collect(java.util.stream.Collectors.toSet());
        return todosPedidos.stream().filter(p -> !asignados.contains(p)).toList();
    }

    private List<Pedido> actualizarEstadosYFiltrarPendientes(List<Pedido> pedidos, LocalDateTime nuevoInstante,
            List<Ruta> rutas) {
        // Bug real corregido (reproducido: CINCO_DIAS desde 2027-08-01, PED-2027-08-0217): el
        // plazo se cumple con la LLEGADA -- MotorSimulacion evalúa "a tiempo" contra
        // horaInicioServicio, el plazo excluye la hora de entrega --, pero Pedido.actualizarEstado
        // solo ve paradas CUMPLIDA (servicio terminado). Un vehículo que llegaba a las 14:08 con
        // plazo 14:18 dejaba el pedido INCUMPLIDA a las 14:30, a mitad del servicio, y detenía la
        // simulación. Un pedido con servicio iniciado dentro del plazo sigue PENDIENTE hasta que
        // ese servicio termine.
        // Con entregas parciales, un pedido solo está a salvo si TODAS sus unidades ya se entregaron o
        // están en servicio iniciado a tiempo (no basta con que haya llegado una de sus partes).
        java.util.Map<Pedido, Integer> enServicioATiempo = new java.util.HashMap<>();
        rutas.stream()
                .filter(r -> r.getEstado() == EstadoRuta.EN_EJECUCION)
                .flatMap(r -> r.getSecuenciaParadas().stream())
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA && p.getEstado() != EstadoParada.REASIGNADA
                        && p.getHoraInicioServicio() != null
                        && !p.getHoraInicioServicio().isAfter(p.getPedido().getFechaLimite()))
                .forEach(p -> enServicioATiempo.merge(p.getPedido(), p.getCantidadAEntregar(), Integer::sum));
        List<Pedido> vigentes = new ArrayList<>();
        for (Pedido pedido : pedidos) {
            boolean llegoATiempo = enServicioATiempo.containsKey(pedido)
                    && pedido.cantidadEntregadaTotal() + enServicioATiempo.get(pedido) >= pedido.getCantidadSolicitada();
            pedido.actualizarEstado(llegoATiempo ? pedido.getFechaLimite() : nuevoInstante);
            if (pedido.getEstado() == EstadoPedido.PENDIENTE) {
                vigentes.add(pedido);
            } else if (pedido.getEstado() == EstadoPedido.INCUMPLIDA) {
                vigentes.add(pedido);
            }
        }
        return vigentes;
    }

    /**
     * Recarga cada almacén intermedio una vez por cada límite de su propia
     * {@code frecuenciaRecargaHoras} cruzado entre {@code desde} y {@code hasta} -- no una sola vez
     * sin importar cuántos límites saltó el lote. Con {@code AlmacenIntermedio.recargar()} siendo
     * idempotente (reset directo a capacidadMaxima) el resultado final da igual para un lote que
     * cruza un solo límite, pero esto queda semánticamente correcto ante un {@code k} lo bastante
     * agresivo como para que un solo lote cruce varios -- relevante sobre todo para
     * {@code COLAPSO_LOGISTICO}, cuyo K=75 es solo el valor ilustrativo del profesor, no uno
     * calibrado, y ese escenario en particular incentiva acelerar mucho el reloj para no esperar
     * días reales de prueba.
     *
     * <p>Los límites se miden desde una referencia fija ({@link #EPOCA_RECARGA}, medianoche) en vez
     * de llevar un campo de "última recarga" por almacén: con la frecuencia default de 24h esto
     * reproduce exactamente el cruce de medianoche de antes, y generaliza a cualquier frecuencia
     * sin estado mutable adicional.
     */
    private void recargarAlmacenesSiCorrespondeMedianoche(LocalDateTime desde, LocalDateTime hasta) {
        for (var almacen : contextoProblema.almacenes()) {
            if (almacen instanceof AlmacenIntermedio intermedio) {
                long minutosPorCiclo = (long) (intermedio.getFrecuenciaRecargaHoras() * 60);
                long cicloDesde = Math.floorDiv(java.time.Duration.between(EPOCA_RECARGA, desde).toMinutes(), minutosPorCiclo);
                long cicloHasta = Math.floorDiv(java.time.Duration.between(EPOCA_RECARGA, hasta).toMinutes(), minutosPorCiclo);
                for (long ciclo = cicloDesde + 1; ciclo <= cicloHasta; ciclo++) {
                    intermedio.recargar(EPOCA_RECARGA.plusMinutes(ciclo * minutosPorCiclo));
                }
            }
        }
    }

    /**
     * Aplica las solicitudes cuyo {@code tiempoSimuladoProgramado} ya se alcanzó. Implementados:
     * {@code AVERIA}, {@code CAMBIO_VELOCIDAD}, {@code CAMBIO_CAPACIDAD},
     * {@code CAMBIO_CAPACIDAD_ALMACEN}, {@code CAMBIO_POSICION_ALMACEN},
     * {@code CAMBIO_CANTIDAD_VEHICULOS}, {@code CAMBIO_FRECUENCIA_RECARGA} y
     * {@code CAMBIO_CONFIGURACION_OPERACION}. {@code CAMBIO_CONFIGURACION_CIUDAD} se rechaza antes
     * de llegar aquí (ver {@code ServicioPlanificacionImpl.programarSolicitud}): cambiar las
     * dimensiones de la ciudad en caliente deja posiciones ya existentes (vehículos, almacenes,
     * pedidos) fuera de la grilla nueva, y {@code CalculadorDistancia} lanza
     * {@code IllegalStateException} para TODO cálculo de ruta que las toque -- una caída sistémica,
     * no un error localizado. Esta configuración solo puede fijarse antes de iniciar la ejecución.
     */
    private void aplicarSolicitudesVencidas() {
        LocalDateTime ahora = contextoProblema.marcaTiempoActual();
        List<SolicitudOperacion> vencidas = solicitudesPendientes.stream()
                .filter(s -> !s.tiempoSimuladoProgramado().isAfter(ahora))
                .toList();

        for (SolicitudOperacion solicitud : vencidas) {
            // Bug real corregido (confirmado en vivo): una solicitud mal formada (p. ej.
            // valorNuevo que no matchea el enum esperado) lanzaba una excepcion que: (a) nunca
            // llegaba a la linea de abajo que la retira de solicitudesPendientes, asi que se
            // reintentaba en CADA lote futuro para siempre, y (b) escapaba de este metodo y de
            // ejecutarSiguienteLote() entera, abortando el lote ANTES de llegar al codigo que
            // avanza el reloj simulado -- una sola solicitud rota dejaba el reloj congelado para
            // siempre, no solo descartaba esa solicitud. Aislar el fallo por solicitud (no por
            // lote entero, ver ejecutarLoteProtegido) y retirarla de la cola SIEMPRE, se aplicara
            // o no, es lo que evita ambos efectos.
            boolean aplicada = true;
            String detalle = null;
            try {
                switch (solicitud.tipoSolicitud()) {
                    case AVERIA -> aplicarAveria(solicitud);
                    case CAMBIO_VELOCIDAD -> aplicarCambioVelocidad(solicitud);
                    case CAMBIO_CAPACIDAD -> aplicarCambioCapacidad(solicitud);
                    case CAMBIO_CAPACIDAD_ALMACEN -> aplicarCambioCapacidadAlmacen(solicitud);
                    case CAMBIO_POSICION_ALMACEN -> aplicarCambioPosicionAlmacen(solicitud);
                    case CAMBIO_CANTIDAD_VEHICULOS -> aplicarCambioCantidadVehiculos(solicitud);
                    case CAMBIO_FRECUENCIA_RECARGA -> aplicarCambioFrecuenciaRecarga(solicitud);
                    case CAMBIO_CONFIGURACION_OPERACION -> aplicarCambioConfiguracionOperacion(solicitud);
                    default -> {
                        aplicada = false;
                        detalle = "Tipo de solicitud aún no implementado";
                        log.warn("Tipo de solicitud aún no implementado: {}", solicitud.tipoSolicitud());
                    }
                }
            } catch (Exception ex) {
                aplicada = false;
                detalle = ex.getMessage();
                log.error("Solicitud {} sobre {} descartada por error al aplicarla: {}", solicitud.tipoSolicitud(),
                        solicitud.entidadObjetivo(), ex.getMessage());
            }
            solicitudesPendientes.remove(solicitud);
            if (aplicada && solicitud.tipoSolicitud() != TipoSolicitud.AVERIA) {
                cambiosConfiguracionAplicados++;
                // Sin esto el .jsonl no dejaba rastro de ningún cambio de configuración en caliente.
                gestorLog.registrarEvento(new EventoSimulacion(0.0, TipoEvento.CAMBIO_CONFIGURACION, null, null, -1,
                        -1, "Cambio aplicado: " + solicitud.tipoSolicitud() + " sobre " + solicitud.entidadObjetivo(),
                        "valorNuevo=" + solicitud.valorNuevo() + " instante=" + ahora));
            }
            Consumer<SolicitudProcesada> oyente = alProcesarSolicitud;
            if (oyente != null) {
                try {
                    oyente.accept(new SolicitudProcesada(solicitud, aplicada, detalle));
                } catch (Exception ex) {
                    log.error("No se pudo registrar la solicitud {}: {}", solicitud.tipoSolicitud(), ex.getMessage());
                }
            }
        }
    }

    /**
     * Marca {@code EN_MANTENIMIENTO} cada unidad cuyo mantenimiento programado cubre el instante
     * dado, y la libera de vuelta a {@code DISPONIBLE} cuando la ventana termina. A diferencia de
     * los bloqueos, no requiere recorte de horizonte por rendimiento: es un barrido O(mantenimientos)
     * sobre una lista pequeña (archivo bimensual), no una consulta repetida por cálculo de distancia.
     */
    private void aplicarMantenimientos(LocalDateTime instante) {
        // Bug real corregido (reproducido: CINCO_DIAS desde 2026-10-21, PED-2026-10-3973 incumplido
        // con TM04 parado 7h en la puerta del cliente): la ventana se evaluaba registro por
        // registro, y una unidad tiene VARIOS (la plantilla se repite cada bimestre). El registro
        // de hoy la ponía EN_MANTENIMIENTO y le quitaba la ruta; el de otra fecha, fuera de
        // ventana, la devolvía a DISPONIBLE en el mismo recorrido -- así recibía una ruta nueva
        // cada lote, que el lote siguiente volvía a quitarle, y el servicio de 1h nunca terminaba.
        // Ahora se decide una sola vez por unidad: en mantenimiento si CUALQUIER registro la cubre.
        Set<UnidadTransporte> enVentana = new HashSet<>();
        Set<UnidadTransporte> conRegistros = new java.util.LinkedHashSet<>();
        for (Mantenimiento mantenimiento : todosLosMantenimientos) {
            conRegistros.add(mantenimiento.vehiculoAfectado());
            if (!instante.isBefore(mantenimiento.fechaInicio()) && instante.isBefore(mantenimiento.fechaFinCalculada())) {
                enVentana.add(mantenimiento.vehiculoAfectado());
            }
        }
        for (UnidadTransporte unidad : conRegistros) {
            boolean dentroDeVentana = enVentana.contains(unidad);
            if (dentroDeVentana && unidad.getEstado() != EstadoUnidad.AVERIADO
                    && unidad.getEstado() != EstadoUnidad.EN_MANTENIMIENTO) {
                // Igual que en aplicarAveria: si entra a mantenimiento con una ruta EN_EJECUCION,
                // la abandona -- sus paradas pendientes quedan REASIGNADA para que otro vehículo
                // las retome el próximo lote, en vez de dejarla EN_EJECUCION para siempre.
                Ruta rutaEnCurso = unidad.rutaEnEjecucion();
                if (rutaEnCurso != null) {
                    // Vuelve al central con lo que lleve: esos paquetes regresan al stock, y si iba a
                    // un rescate sin haber recogido, la carga sigue en la unidad averiada.
                    devolverCargaSiTrasvasePendiente(rutaEnCurso);
                    rutaEnCurso.setEstado(EstadoRuta.REEMPLAZADA);
                    long liberadas = rutaEnCurso.getSecuenciaParadas().stream()
                            .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                            .peek(p -> p.setEstado(EstadoParada.REASIGNADA))
                            .count();
                    eventosIncidenciaLote.add(motorSimulacion.registrarReplanificacion(0.0, contextoProblema,
                            unidad.getIdUnidad(), (int) liberadas, "mantenimiento programado"));
                }
                unidad.setEstado(EstadoUnidad.EN_MANTENIMIENTO);
                unidad.setActividadActual(com.paqrap.dominio.ActividadVehiculo.INACTIVO);
            } else if (!dentroDeVentana && unidad.getEstado() == EstadoUnidad.EN_MANTENIMIENTO) {
                unidad.setEstado(EstadoUnidad.DISPONIBLE);
            }
        }
    }

    /**
     * Abandona toda ruta EN_EJECUCION que no esté en {@code protegidas} (ver el comentario de
     * {@code ejecutarSiguienteLote} sobre la regla oficial de replanificación por iteración): la
     * marca {@code REEMPLAZADA}, sus paradas aún no cumplidas quedan {@code REASIGNADA} (mismo
     * mecanismo que ya usan {@code aplicarAveria}/{@code aplicarMantenimientos}) y la unidad vuelve
     * a {@code DISPONIBLE} en su posición ACTUAL -- no en el almacén -- para competir de nuevo por
     * una asignación en este mismo lote. No se emite evento de incidencia: a diferencia de una
     * avería o un mantenimiento, esto no es un incidente que el visualizador deba alertar, ocurre
     * en todo lote por diseño.
     *
     * <p>Simplificación de alcance heredada (ver {@code EvaluadorCostos}, que ya no modela un
     * tramo de regreso al almacén): si el planificador arma una ruta NUEVA para esta unidad con
     * pedidos distintos a los que llevaba, el dominio no exige una visita a almacén antes de
     * "cargarlos" -- se asume disponibilidad instantánea de inventario en la posición actual del
     * vehículo, igual que el resto del sistema asume tiempo de carga despreciable. Aceptable para
     * el alcance simplificado del curso; si se necesita modelar la recarga física entre tramos,
     * este es el punto a revisar.
     */
    /**
     * Modo {@code liberar:H}: en vez de liberar TODA la flota cuando existe algún pedido urgente sin
     * ruta (en saturación eso ocurre en casi cada lote, y medido: 1439 de 1694 rutas terminaban
     * reemplazadas, con vehículos cambiando de destino una y otra vez), se libera solo un vehículo
     * por urgente: el más cercano a su destino, salvo que ya haya uno libre más cerca.
     */
    private Set<Ruta> rutasALiberarPorUrgencia(List<Pedido> urgentes, List<Ruta> liberables, LocalDateTime ahora) {
        Set<Ruta> liberadas = new HashSet<>();
        List<UnidadTransporte> libres = new ArrayList<>(contextoProblema.vehiculos().stream()
                .filter(u -> u.estaDisponibleParaRuta(ahora) && u.rutaEnEjecucion() == null).toList());
        List<Ruta> candidatas = new ArrayList<>(liberables);
        for (Pedido urgente : urgentes) {
            Nodo destino = urgente.getDestino();
            java.util.function.ToIntFunction<UnidadTransporte> distancia = u ->
                    Math.abs(u.getPosicion().x() - destino.x()) + Math.abs(u.getPosicion().y() - destino.y());
            UnidadTransporte libreCercana = libres.stream()
                    .min(java.util.Comparator.comparingInt(distancia)).orElse(null);
            Ruta rutaCercana = candidatas.stream()
                    .min(java.util.Comparator.comparingInt(r -> distancia.applyAsInt(r.getUnidadTransporte())))
                    .orElse(null);
            if (rutaCercana == null && libreCercana == null) {
                break;
            }
            if (rutaCercana != null && (libreCercana == null
                    || distancia.applyAsInt(rutaCercana.getUnidadTransporte()) < distancia.applyAsInt(libreCercana))) {
                liberadas.add(rutaCercana);
                candidatas.remove(rutaCercana);
            } else {
                libres.remove(libreCercana); // ya hay una unidad libre más cerca: no hace falta liberar otra
            }
        }
        return liberadas;
    }

    private void abandonarRutasParaReplanificar(List<Ruta> rutasEnEjecucion, List<Ruta> protegidas) {
        for (Ruta ruta : rutasEnEjecucion) {
            if (protegidas.contains(ruta)) {
                continue;
            }
            devolverCargaSiTrasvasePendiente(ruta);
            ruta.setEstado(EstadoRuta.REEMPLAZADA);
            ruta.getSecuenciaParadas().stream()
                    .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                    .forEach(p -> p.setEstado(EstadoParada.REASIGNADA));
            ruta.getUnidadTransporte().setEstado(EstadoUnidad.DISPONIBLE);
        }
    }

    /**
     * true si el camino que le falta a la ruta (con los bloqueos que ya conocía) pasa por algún nodo
     * de un bloqueo recién vigente. Solo esas rutas se devuelven al planificador por el bloqueo.
     */
    private boolean caminoPendienteCruza(Ruta ruta, Set<Nodo> nodosBloqueosNuevos, List<Bloqueo> bloqueosPrevios,
            LocalDateTime ahora) {
        if (nodosBloqueosNuevos.isEmpty()) {
            return false;
        }
        List<Nodo> puntos = new ArrayList<>();
        puntos.add(ruta.getUnidadTransporte().getPosicion());
        if (ruta.tieneTrasvasePendiente()) {
            puntos.add(ruta.getPuntoTrasvase());
        }
        ruta.getSecuenciaParadas().stream()
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                .forEach(p -> puntos.add(p.getPedido().getDestino()));
        for (int i = 0; i + 1 < puntos.size(); i++) {
            try {
                for (Nodo n : com.paqrap.dominio.CalculadorDistancia.caminoMasCorto(contextoProblema.ciudad(),
                        bloqueosPrevios, ahora, puntos.get(i), puntos.get(i + 1))) {
                    if (nodosBloqueosNuevos.contains(n)) {
                        return true;
                    }
                }
            } catch (IllegalStateException sinCamino) {
                return true;
            }
        }
        return false;
    }

    /**
     * Si se abandona un rescate antes de recoger la carga, los paquetes nunca salieron de la unidad
     * averiada: vuelven a su carga varada (mientras siga en el sitio) para que otro lote los rescate.
     */
    /**
     * Ruta abandonada antes de pasar a cargar: el planificador ya había descontado su carga del
     * almacén, pero los paquetes nunca salieron. La reserva se devuelve al instante. (Si ya había
     * cargado, los paquetes siguen a bordo de la unidad -- cargaABordo -- y vuelven al almacén
     * cuando ella llegue a uno, ver MotorSimulacion.)
     */
    private void devolverReservaSiNoCargo(Ruta ruta) {
        if (!ruta.tieneCargaPendiente()) {
            return;
        }
        int reservado = ruta.getSecuenciaParadas().stream()
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                .mapToInt(ParadaPlanificada::getCantidadAEntregar).sum();
        ruta.getAlmacenCarga().reponerStock(reservado, contextoProblema.marcaTiempoActual());
        ruta.marcarCargaRealizada(); // ya no hay reserva que devolver (evita hacerlo dos veces)
    }

    private void devolverCargaSiTrasvasePendiente(Ruta ruta) {
        devolverReservaSiNoCargo(ruta);
        if (!ruta.tieneTrasvasePendiente()) {
            return;
        }
        UnidadTransporte origen = ruta.getOrigenTrasvase();
        Averia averia = origen.getAveriaActual();
        boolean sigueEnSitio = origen.getEstado() == EstadoUnidad.AVERIADO && averia != null
                && (averia.fechaTrasladoAlmacen() == null
                        || contextoProblema.marcaTiempoActual().isBefore(averia.fechaTrasladoAlmacen()));
        if (!sigueEnSitio) {
            return;
        }
        ruta.getSecuenciaParadas().stream()
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                .forEach(p -> origen.agregarCargaVarada(p.getPedido(), p.getCantidadAEntregar()));
    }

    /**
     * Al averiarse una unidad, lo que aún no entregó queda a bordo: se vuelve su carga varada
     * (disponible para trasvase). Si iba camino a un rescate sin haber recogido nada, no lleva
     * esos paquetes: siguen en la unidad de origen.
     */
    private void registrarCargaVarada(UnidadTransporte unidad, Ruta rutaAbandonada) {
        if (rutaAbandonada.tieneCargaPendiente()) {
            // Iba a cargar: los paquetes de esta ruta siguen en el almacén (se libera la reserva);
            // lo que ya llevara a bordo de antes sigue en cargaABordo.
            devolverReservaSiNoCargo(rutaAbandonada);
            return;
        }
        if (rutaAbandonada.tieneTrasvasePendiente()) {
            devolverCargaSiTrasvasePendiente(rutaAbandonada);
            return;
        }
        unidad.setCargaABordo(0); // lo de la ruta queda registrado como carga varada (trasvase)
        rutaAbandonada.getSecuenciaParadas().stream()
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                .forEach(p -> unidad.agregarCargaVarada(p.getPedido(), p.getCantidadAEntregar()));
    }

    /**
     * Re-evaluación de una ruta en curso (regla del Q&A: todo vehículo se vuelve a planificar en
     * cada iteración): sigue siendo válida si la unidad sigue operativa, existe camino transitable
     * con los bloqueos vigentes hasta cada parada pendiente, y a la velocidad ACTUAL de su tipo
     * (puede haber cambiado en caliente) llega a cada una antes de su plazo -- contando el servicio
     * de las paradas previas y el refrigerio pendiente del turno. Si algo de eso falla, la ruta se
     * abandona y sus pedidos vuelven a competir en este mismo lote.
     */
    private boolean sigueSiendoFactible(Ruta ruta, LocalDateTime ahora) {
        UnidadTransporte unidad = ruta.getUnidadTransporte();
        if (unidad.getEstado() != EstadoUnidad.EN_RUTA) {
            return false;
        }
        var operacion = contextoProblema.configuracionOperacion();
        double velocidad = unidad.getTipoVehiculo().getVelocidadKmH();
        long servicioSeg = Math.round(operacion.tiempoServicioClienteHoras() * 3600.0);
        long refrigerioSeg = Math.round(operacion.duracionRefrigerioHoras() * 3600.0);
        LocalDateTime t = unidad.getDisponibleDesde() != null && unidad.getDisponibleDesde().isAfter(ahora)
                ? unidad.getDisponibleDesde()
                : ahora;
        // Mismo criterio que MotorSimulacion: el refrigerio pendiente se toma a más tardar en su
        // último inicio permitido; uno ya en curso termina antes de seguir.
        LocalDateTime turno = operacion.inicioTurnoQueContiene(ahora);
        LocalDateTime refrigerioMasTardio = operacion.inicioRefrigerioMasTardio(turno);
        boolean refrigerioPendiente = !(turno.equals(unidad.getTiempoInicioTurnoActual()) && unidad.isRefrigerioTomado());
        if (unidad.getHoraRefrigerioProgramada() != null) {
            LocalDateTime fin = unidad.getHoraRefrigerioProgramada().plusSeconds(refrigerioSeg);
            t = fin.isAfter(t) ? fin : t;
            refrigerioPendiente = false;
        }
        Nodo posicion = unidad.getPosicion();
        // Rescate todavía sin recoger: primero el viaje a la unidad averiada y el trasvase.
        if (ruta.tieneTrasvasePendiente()) {
            UnidadTransporte origen = ruta.getOrigenTrasvase();
            Averia averiaOrigen = origen.getAveriaActual();
            if (origen.getEstado() != EstadoUnidad.AVERIADO || averiaOrigen == null
                    || (averiaOrigen.fechaTrasladoAlmacen() != null && !ahora.isBefore(averiaOrigen.fechaTrasladoAlmacen()))) {
                return false; // la carga ya no está en el sitio
            }
            long trasvaseSeg = Math.round(operacion.tiempoTrasvaseHoras() * 3600.0);
            if (ruta.getInicioTrasvase() == null) {
                double kmPunto;
                try {
                    kmPunto = com.paqrap.dominio.CalculadorDistancia.distanciaKm(contextoProblema.ciudad(),
                            todosLosBloqueos, t, posicion, ruta.getPuntoTrasvase());
                } catch (IllegalStateException sinCamino) {
                    return false;
                }
                t = t.plusSeconds(Math.round(kmPunto / velocidad * 3600.0) + trasvaseSeg);
            } else {
                LocalDateTime fin = ruta.getInicioTrasvase().plusSeconds(trasvaseSeg);
                t = fin.isAfter(t) ? fin : t;
            }
            posicion = ruta.getPuntoTrasvase();
        }
        // Todavía camino al almacén a cargar: primero ese tramo.
        if (ruta.tieneCargaPendiente()) {
            Nodo almacen = ruta.getAlmacenCarga().getPosicion();
            try {
                double kmAlmacen = com.paqrap.dominio.CalculadorDistancia.distanciaKm(contextoProblema.ciudad(),
                        todosLosBloqueos, t, posicion, almacen);
                t = t.plusSeconds(Math.round(kmAlmacen / velocidad * 3600.0));
            } catch (IllegalStateException sinCamino) {
                return false;
            }
            posicion = almacen;
        }
        for (ParadaPlanificada parada : ruta.getSecuenciaParadas()) {
            if (parada.getEstado() == EstadoParada.CUMPLIDA) {
                continue;
            }
            Nodo destino = parada.getPedido().getDestino();
            if (parada.getHoraInicioServicio() != null) {
                LocalDateTime finServicio = parada.getHoraInicioServicio().plusSeconds(servicioSeg);
                t = finServicio.isAfter(t) ? finServicio : t;
                posicion = destino;
                continue;
            }
            if (refrigerioPendiente && !t.isBefore(refrigerioMasTardio)) {
                t = t.plusSeconds(refrigerioSeg);
                refrigerioPendiente = false;
            }
            double km;
            try {
                km = com.paqrap.dominio.CalculadorDistancia.distanciaKm(contextoProblema.ciudad(), todosLosBloqueos, t,
                        posicion, destino);
            } catch (IllegalStateException sinCamino) {
                return false;
            }
            LocalDateTime llegada = t.plusSeconds(Math.round(km / velocidad * 3600.0));
            // Refrigerio tomado en el camino si el viaje cruza su último inicio permitido (ver
            // MotorSimulacion.recorrerCamino).
            if (refrigerioPendiente && llegada.isAfter(refrigerioMasTardio)) {
                llegada = llegada.plusSeconds(refrigerioSeg);
                refrigerioPendiente = false;
            }
            if (llegada.isAfter(parada.getPedido().getFechaLimite())) {
                return false;
            }
            t = llegada.plusSeconds(servicioSeg);
            posicion = destino;
        }
        return true;
    }

    /**
     * Devuelve a {@code DISPONIBLE} las unidades cuya avería ya terminó. Sin esto ninguna unidad
     * salía nunca de {@code AVERIADO}: {@code estaDisponibleParaRuta} exige {@code DISPONIBLE}, y el
     * único otro punto que lo asigna (fin de ruta en MotorSimulacion) jamás corre para una unidad
     * sin ruta -- cada avería retiraba el vehículo de la flota por el resto del escenario.
     */
    private void liberarAveriasVencidas(LocalDateTime instante) {
        for (UnidadTransporte unidad : contextoProblema.vehiculos()) {
            Averia averia = unidad.getAveriaActual();
            if (unidad.getEstado() == EstadoUnidad.AVERIADO && averia != null) {
                if (averia.fechaTrasladoAlmacen() != null && !instante.isBefore(averia.fechaTrasladoAlmacen())) {
                    contextoProblema.almacenes().stream()
                            .filter(AlmacenCentral.class::isInstance)
                            .findFirst()
                            .ifPresent(central -> unidad.setPosicion(central.getPosicion()));
                    // Averías 2 y 3: lo que nadie recogió llega al central con la unidad (inventario
                    // infinito: no hay stock que reponer).
                    unidad.vaciarCargaVarada();
                    unidad.setCargaABordo(0);
                }
                if (!instante.isBefore(averia.fechaFinEstimada())) {
                    // Avería 1: reparada en el sitio. Lo que nadie rescató sigue físicamente a bordo:
                    // pasa a cargaABordo, así la unidad puede entregarlo sin volver a cargar o lo
                    // devuelve al almacén al que llegue. Sus pedidos ya compiten en el planificador.
                    int aBordo = unidad.getCargaVarada().stream().mapToInt(ParadaPlanificada::getCantidadAEntregar).sum();
                    unidad.setCargaABordo(Math.min(unidad.getTipoVehiculo().getCapacidad(), unidad.getCargaABordo() + aBordo));
                    unidad.vaciarCargaVarada();
                    unidad.setAveriaActual(null);
                    unidad.setEstado(EstadoUnidad.DISPONIBLE);
                    // Reparada en la calle: si este lote no le asignan nada, debe volver al almacén
                    // (con INACTIVO el simulador la daba por estacionada en uno y quedaba quieta ahí).
                    Nodo pos = unidad.getPosicion();
                    boolean enAlmacen = contextoProblema.almacenes().stream().anyMatch(a -> a.getPosicion().equals(pos));
                    unidad.setActividadActual(enAlmacen ? com.paqrap.dominio.ActividadVehiculo.INACTIVO
                            : com.paqrap.dominio.ActividadVehiculo.VIAJANDO);
                }
            }
        }
    }

    /**
     * Lo que hizo cada unidad en los últimos lotes: su recorrido y la ruta que siguió. Sirve para
     * aplicar una avería en la hora que mostraba el mapa al hacer clic, que va detrás del backend
     * (ver {@link #retrocederUnidadA}). Se guardan pocos lotes: el colchón del mapa más margen.
     */
    private record TramoLote(LocalDateTime inicio, LocalDateTime fin, List<UnidadTransporte.PuntoTrayectoria> puntos,
            Ruta ruta) {
    }

    private static final int TRAMOS_CONSERVADOS = 4;
    private final java.util.Map<String, java.util.ArrayDeque<TramoLote>> historialTramos = new java.util.HashMap<>();

    private void registrarTramosDelLote(List<Ruta> rutas, LocalDateTime inicio, LocalDateTime fin) {
        java.util.Map<UnidadTransporte, Ruta> rutaPorUnidad = new java.util.HashMap<>();
        rutas.forEach(r -> rutaPorUnidad.put(r.getUnidadTransporte(), r));
        for (UnidadTransporte unidad : contextoProblema.vehiculos()) {
            java.util.ArrayDeque<TramoLote> tramos = historialTramos.computeIfAbsent(unidad.getIdUnidad(),
                    id -> new java.util.ArrayDeque<>());
            tramos.addLast(new TramoLote(inicio, fin, unidad.getTrayectoriaLote(), rutaPorUnidad.get(unidad)));
            while (tramos.size() > TRAMOS_CONSERVADOS) {
                tramos.removeFirst();
            }
        }
    }

    /**
     * Devuelve la unidad al estado que tenía en {@code instante} (anterior a la hora del backend):
     * su posición y carga de ese momento, y deshace lo que hizo después: entregas, kilómetros y
     * costo, salida de almacén y la ruta que le dieron. Así la avería ocurre donde el operador la
     * vio en el mapa. Sus pedidos vuelven a quedar libres para el próximo lote.
     *
     * @return false si no se puede (no hay historial de ese momento, o en ese tramo hizo un
     *         trasvase, que involucra a otra unidad): la avería se aplica entonces en la hora actual
     */
    private boolean retrocederUnidadA(UnidadTransporte unidad, LocalDateTime instante) {
        java.util.ArrayDeque<TramoLote> tramos = historialTramos.get(unidad.getIdUnidad());
        if (tramos == null || tramos.isEmpty() || tramos.getFirst().inicio().isAfter(instante)
                || (unidad.getEstado() != EstadoUnidad.EN_RUTA && unidad.getEstado() != EstadoUnidad.DISPONIBLE)) {
            return false;
        }
        UnidadTransporte.PuntoTrayectoria base = null;
        List<UnidadTransporte.PuntoTrayectoria> posteriores = new ArrayList<>();
        Ruta rutaEnInstante = null;
        List<Ruta> rutas = new ArrayList<>();
        for (TramoLote tramo : tramos) {
            if (tramo.ruta() != null && !rutas.contains(tramo.ruta()) && tramo.fin().isAfter(instante)) {
                rutas.add(tramo.ruta());
            }
            if (!tramo.inicio().isAfter(instante) && tramo.fin().isAfter(instante)) {
                rutaEnInstante = tramo.ruta();
            }
            for (UnidadTransporte.PuntoTrayectoria p : tramo.puntos()) {
                if (p.instante().isAfter(instante)) {
                    posteriores.add(p);
                } else {
                    base = p;
                }
            }
        }
        if (base == null || base.actividad() == com.paqrap.dominio.ActividadVehiculo.TRASVASANDO
                || posteriores.stream().anyMatch(p -> p.actividad() == com.paqrap.dominio.ActividadVehiculo.TRASVASANDO)
                || rutas.stream().anyMatch(r -> r.getInicioTrasvase() != null && r.getInicioTrasvase().isAfter(instante))) {
            return false;
        }

        // Entregas posteriores: la unidad nunca llegó a hacerlas.
        int revertidas = 0;
        List<Pedido> reabiertos = new ArrayList<>();
        for (Ruta ruta : rutas) {
            for (ParadaPlanificada parada : ruta.getSecuenciaParadas()) {
                if (parada.getEstado() == EstadoParada.CUMPLIDA && parada.getFechaEntregada() != null
                        && parada.getFechaEntregada().isAfter(instante)) {
                    parada.setEstado(EstadoParada.PLANIFICADA);
                    parada.setFechaEntregada(null);
                    parada.getPedido().getEntregasParciales().remove(parada);
                    reabiertos.add(parada.getPedido());
                    revertidas++;
                }
                if (parada.getHoraInicioServicio() != null && parada.getHoraInicioServicio().isAfter(instante)) {
                    parada.setHoraInicioServicio(null);
                }
            }
        }
        reporte.incrementarEntregados(-revertidas);
        reabiertos.forEach(p -> p.actualizarEstado(contextoProblema.marcaTiempoActual()));

        // Cuadras recorridas después: se descuentan del costo.
        int cuadras = 0;
        Nodo previo = base.nodo();
        for (UnidadTransporte.PuntoTrayectoria p : posteriores) {
            if (!p.nodo().equals(previo)) {
                cuadras++;
                previo = p.nodo();
            }
        }
        reporte.sumarCosto(-cuadras * contextoProblema.ciudad().distanciaEntreNodos()
                * unidad.getTipoVehiculo().getCostoPorKm());

        // Rutas cargadas en un almacén después: esos paquetes nunca salieron de él.
        for (Ruta ruta : rutas) {
            if (ruta.getAlmacenCarga() != null && !ruta.tieneCargaPendiente() && ruta.getFechaDespacho() != null
                    && ruta.getFechaDespacho().isAfter(instante)) {
                int cargado = ruta.getSecuenciaParadas().stream()
                        .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                        .mapToInt(ParadaPlanificada::getCantidadAEntregar).sum();
                ruta.getAlmacenCarga().reponerStock(cargado, contextoProblema.marcaTiempoActual());
            }
        }

        // Lo que llevaba a bordo en ese instante queda varado para un trasvase, salvo lo que ya
        // atiende otra unidad (lo tomó en un lote posterior) o ya está entregado.
        Set<Pedido> atendidosPorOtras = new HashSet<>();
        for (UnidadTransporte otra : contextoProblema.vehiculos()) {
            Ruta enCurso = otra == unidad ? null : otra.rutaEnEjecucion();
            if (enCurso != null) {
                enCurso.getSecuenciaParadas().stream()
                        .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA && p.getEstado() != EstadoParada.REASIGNADA)
                        .forEach(p -> atendidosPorOtras.add(p.getPedido()));
            }
        }
        boolean cargadaEnInstante = rutaEnInstante != null && base.cargaABordo() > 0
                && (rutaEnInstante.getFechaDespacho() == null || !rutaEnInstante.getFechaDespacho().isAfter(instante));
        List<ParadaPlanificada> aBordo = !cargadaEnInstante ? List.of() : rutaEnInstante.getSecuenciaParadas().stream()
                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                .filter(p -> p.getPedido().getEstado() != EstadoPedido.ENTREGADA)
                .filter(p -> !atendidosPorOtras.contains(p.getPedido()))
                .toList();

        // Sus rutas se abandonan: los pedidos que no entregó vuelven al planificador.
        int liberadas = 0;
        for (Ruta ruta : rutas) {
            if (ruta.getEstado() == EstadoRuta.EN_EJECUCION) {
                devolverCargaSiTrasvasePendiente(ruta);
                ruta.setEstado(EstadoRuta.REEMPLAZADA);
            }
            for (ParadaPlanificada parada : ruta.getSecuenciaParadas()) {
                if (parada.getEstado() != EstadoParada.CUMPLIDA && parada.getEstado() != EstadoParada.REASIGNADA) {
                    parada.setEstado(EstadoParada.REASIGNADA);
                    liberadas++;
                }
            }
        }
        unidad.vaciarCargaVarada();
        if (aBordo.isEmpty()) {
            unidad.setCargaABordo(base.cargaABordo());
        } else {
            unidad.setCargaABordo(0);
            aBordo.forEach(p -> unidad.agregarCargaVarada(p.getPedido(), p.getCantidadAEntregar()));
        }

        // Pedidos reabiertos: vuelven al conjunto que ve el planificador.
        if (!reabiertos.isEmpty()) {
            List<Pedido> pedidos = new ArrayList<>(contextoProblema.pedidos());
            for (Pedido pedido : reabiertos) {
                if (!pedidos.contains(pedido)) {
                    pedidos.add(pedido);
                }
            }
            contextoProblema = new ContextoProblema(contextoProblema.marcaTiempoActual(), pedidos,
                    contextoProblema.bloqueos(), contextoProblema.mantenimientos(), contextoProblema.almacenes(),
                    contextoProblema.vehiculos(), contextoProblema.ciudad(), contextoProblema.configuracionOperacion());
        }

        unidad.setPosicion(base.nodo());
        unidad.setDisponibleDesde(null);
        unidad.setEnRetorno(false, null, null);
        unidad.revertirSalidasAlmacenPosterioresA(instante);
        tramos.clear();
        log.info("Avería de {} aplicada a las {} en {}: {} entregas deshechas, {} cuadras descontadas, {} paradas liberadas",
                unidad.getIdUnidad(), instante, base.nodo(), revertidas, cuadras, liberadas);
        eventosIncidenciaLote.add(motorSimulacion.registrarReplanificacion(0.0, contextoProblema,
                unidad.getIdUnidad(), liberadas, "avería a las " + instante.toLocalTime()));
        return true;
    }

    private void aplicarAveria(SolicitudOperacion solicitud) {
        contextoProblema.vehiculos().stream()
                .filter(u -> u.getIdUnidad().equalsIgnoreCase(solicitud.entidadObjetivo()))
                .findFirst()
                .ifPresent(unidad -> {
                    TipoAveria tipo = TipoAveria.valueOf(solicitud.valorNuevo());
                    LocalDateTime marcaActual = contextoProblema.marcaTiempoActual();
                    LocalDateTime programado = solicitud.tiempoSimuladoProgramado();
                    // La hora que veía el operador al hacer clic queda detrás del backend: la unidad
                    // vuelve a ese instante y la avería ocurre ahí (si no se puede, en la hora actual).
                    boolean retroactiva = marcaActual != null && programado.isBefore(marcaActual)
                            && retrocederUnidadA(unidad, programado);
                    LocalDateTime ahora = retroactiva ? programado
                            : marcaActual != null && marcaActual.isAfter(programado) ? marcaActual : programado;
                    LocalDateTime fin = contextoProblema.configuracionOperacion().finIndisponibilidadAveria(tipo, ahora);
                    // Si la unidad ya venía con una ruta EN_EJECUCION, la avería la abandona: se
                    // marca REEMPLAZADA y sus paradas aún no cumplidas quedan REASIGNADA, para que
                    // el pedido (que sigue PENDIENTE) vuelva a estar disponible y el próximo lote
                    // se lo ofrezca a otro vehículo -- sin esto, la ruta quedaría EN_EJECUCION para
                    // siempre y MotorSimulacion seguiría intentando avanzar un vehículo averiado.
                    Ruta rutaEnCurso = unidad.rutaEnEjecucion();
                    if (rutaEnCurso != null) {
                        registrarCargaVarada(unidad, rutaEnCurso);
                        rutaEnCurso.setEstado(EstadoRuta.REEMPLAZADA);
                        long liberadas = rutaEnCurso.getSecuenciaParadas().stream()
                                .filter(p -> p.getEstado() != EstadoParada.CUMPLIDA)
                                .peek(p -> p.setEstado(EstadoParada.REASIGNADA))
                                .count();
                        eventosIncidenciaLote.add(motorSimulacion.registrarReplanificacion(0.0, contextoProblema,
                                unidad.getIdUnidad(), (int) liberadas, "avería " + tipo));
                    }

                    // Tipo 1 permanece 2h en el lugar y se repara ahí mismo. Tipo 2 y Tipo 3
                    // permanecen 4h en el lugar de la avería y, cumplidas esas 4h, son llevadas de
                    // manera instantánea al almacén central junto con los paquetes no trasvasados.
                    int permanenciaEnSitioHoras = tipo == TipoAveria.TIPO_1 ? 2 : 4;
                    LocalDateTime fechaTraslado = tipo == TipoAveria.TIPO_1
                            ? null
                            : ahora.plusHours(permanenciaEnSitioHoras);
                    unidad.setAveriaActual(new Averia(tipo, ahora, fin, permanenciaEnSitioHoras, fechaTraslado));
                    unidad.setEstado(EstadoUnidad.AVERIADO);
                    unidad.setActividadActual(com.paqrap.dominio.ActividadVehiculo.INACTIVO);
                    registrarAveriaEnHistorial(unidad);
                    reporte.incrementarAverias();
                    eventosIncidenciaLote.add(motorSimulacion.registrarAveriaVehiculo(0.0, contextoProblema,
                            unidad.getIdUnidad(), unidad.getPosicion(), tipo.name()));
                });
    }

    private void aplicarCambioVelocidad(SolicitudOperacion solicitud) {
        double nuevaVelocidad = Double.parseDouble(solicitud.valorNuevo());
        contextoProblema.vehiculos().stream()
                .map(UnidadTransporte::getTipoVehiculo)
                .filter(tv -> tv.getId().equalsIgnoreCase(solicitud.entidadObjetivo()))
                .forEach(tv -> tv.setVelocidadKmH(nuevaVelocidad));
    }

    /** {@code entidadObjetivo}: id de {@link TipoVehiculo} (p. ej. "AUTO"). {@code valorNuevo}: nueva capacidad entera. */
    private void aplicarCambioCapacidad(SolicitudOperacion solicitud) {
        int nuevaCapacidad = Integer.parseInt(solicitud.valorNuevo());
        contextoProblema.vehiculos().stream()
                .map(UnidadTransporte::getTipoVehiculo)
                .filter(tv -> tv.getId().equalsIgnoreCase(solicitud.entidadObjetivo()))
                .forEach(tv -> tv.setCapacidad(nuevaCapacidad));
    }

    /**
     * {@code entidadObjetivo}: nombre del almacén (p. ej. "Nor-Oeste"; no aplica a "Central", que
     * tiene stock infinito y no tiene capacidad máxima que ajustar). {@code valorNuevo}: nueva
     * capacidad máxima entera.
     */
    private void aplicarCambioCapacidadAlmacen(SolicitudOperacion solicitud) {
        int nuevaCapacidad = Integer.parseInt(solicitud.valorNuevo());
        contextoProblema.almacenes().stream()
                .filter(AlmacenIntermedio.class::isInstance)
                .map(AlmacenIntermedio.class::cast)
                .filter(a -> a.getNombre().equalsIgnoreCase(solicitud.entidadObjetivo()))
                .forEach(a -> a.setCapacidadMaxima(nuevaCapacidad));
    }

    /**
     * {@code entidadObjetivo}: nombre del almacén ("Central" o el nombre de un intermedio).
     * {@code valorNuevo}: nueva posición en formato {@code "x,y"}. Se descarta si la posición cae
     * fuera de la grilla de {@code Ciudad}: lo contrario deja un almacén en un nodo inválido y
     * {@code CalculadorDistancia} lanza {@code IllegalStateException} para toda ruta que lo toque
     * en el siguiente lote -- mismo riesgo sistémico que {@code CAMBIO_CONFIGURACION_CIUDAD}, solo
     * que localizado a un almacén en vez de a toda la ciudad.
     */
    private void aplicarCambioPosicionAlmacen(SolicitudOperacion solicitud) {
        String[] partes = solicitud.valorNuevo().split(",");
        Nodo nuevaPosicion = new Nodo(Integer.parseInt(partes[0].trim()), Integer.parseInt(partes[1].trim()));
        if (!contextoProblema.ciudad().esNodoValido(nuevaPosicion)) {
            log.warn("Posición {} fuera de los límites de la ciudad; se descarta el cambio de posición del almacén {}",
                    nuevaPosicion, solicitud.entidadObjetivo());
            return;
        }
        contextoProblema.almacenes().stream()
                .filter(a -> nombreAlmacen(a).equalsIgnoreCase(solicitud.entidadObjetivo()))
                .forEach(a -> a.setPosicion(nuevaPosicion));
    }

    /** Mismo criterio que {@code EnsambladorRespuestas.aAlmacenDTO}: el central no tiene nombre propio. */
    private String nombreAlmacen(Almacen almacen) {
        return almacen instanceof AlmacenIntermedio intermedio ? intermedio.getNombre() : "Central";
    }

    /**
     * {@code entidadObjetivo}: id de {@link TipoVehiculo} (p. ej. "MOTO"). {@code valorNuevo}:
     * cantidad TOTAL deseada de unidades de ese tipo (no un delta). Si aumenta, las unidades
     * nuevas arrancan en la posición de la primera unidad existente de ese tipo, disponibles
     * desde ya; si disminuye, se retiran primero las unidades ya disponibles (nunca una que esté
     * {@code EN_RUTA}, para no abandonar una entrega a mitad de camino) -- si no hay suficientes
     * disponibles para retirar, se retira lo que se pueda y se deja un warning.
     */
    private void aplicarCambioCantidadVehiculos(SolicitudOperacion solicitud) {
        int cantidadDeseada = Integer.parseInt(solicitud.valorNuevo());
        List<UnidadTransporte> actuales = contextoProblema.vehiculos();
        List<UnidadTransporte> delTipo = actuales.stream()
                .filter(u -> u.getTipoVehiculo().getId().equalsIgnoreCase(solicitud.entidadObjetivo()))
                .toList();
        if (delTipo.isEmpty()) {
            log.warn("No existe flota del tipo {} para ajustar su cantidad", solicitud.entidadObjetivo());
            return;
        }

        TipoVehiculo tipo = delTipo.get(0).getTipoVehiculo();
        List<UnidadTransporte> nuevaLista = new ArrayList<>(actuales);
        int diferencia = cantidadDeseada - delTipo.size();

        if (diferencia > 0) {
            // Toda unidad nueva parte del almacén central (regla del caso), no de donde esté la
            // primera unidad del tipo -- esa podía ir a mitad de una ruta. Ids en formato TTNN
            // (TA11, TM16...) continuando el mayor correlativo existente.
            Nodo posicionInicial = contextoProblema.almacenes().stream()
                    .filter(AlmacenCentral.class::isInstance)
                    .findFirst()
                    .map(Almacen::getPosicion)
                    .orElseThrow();
            String prefijo = "T" + tipo.getId().charAt(0);
            int mayorCorrelativo = delTipo.stream()
                    .map(UnidadTransporte::getIdUnidad)
                    .filter(id -> id.length() > 2 && id.substring(2).chars().allMatch(Character::isDigit))
                    .mapToInt(id -> Integer.parseInt(id.substring(2)))
                    .max()
                    .orElse(0);
            for (int i = 1; i <= diferencia; i++) {
                String nuevoId = String.format("%s%02d", prefijo, mayorCorrelativo + i);
                nuevaLista.add(new UnidadTransporte(nuevoId, tipo, posicionInicial, contextoProblema.marcaTiempoActual()));
            }
        } else if (diferencia < 0) {
            List<UnidadTransporte> aRetirar = delTipo.stream()
                    .filter(u -> u.estaDisponibleParaRuta(contextoProblema.marcaTiempoActual()))
                    .limit(-diferencia)
                    .toList();
            if (aRetirar.size() < -diferencia) {
                log.warn("Se pidieron retirar {} unidades de tipo {}, pero solo {} están disponibles sin abandonar una entrega",
                        -diferencia, solicitud.entidadObjetivo(), aRetirar.size());
            }
            nuevaLista.removeAll(aRetirar);
        }

        contextoProblema = new ContextoProblema(contextoProblema.marcaTiempoActual(), contextoProblema.pedidos(),
                contextoProblema.bloqueos(), contextoProblema.mantenimientos(), contextoProblema.almacenes(),
                nuevaLista, contextoProblema.ciudad(), contextoProblema.configuracionOperacion());
    }

    /**
     * {@code entidadObjetivo}: nombre de almacén intermedio (no aplica al Central, que no tiene
     * recarga). {@code valorNuevo}: nueva frecuencia de recarga en horas.
     */
    private void aplicarCambioFrecuenciaRecarga(SolicitudOperacion solicitud) {
        double nuevaFrecuencia = Double.parseDouble(solicitud.valorNuevo());
        contextoProblema.almacenes().stream()
                .filter(AlmacenIntermedio.class::isInstance)
                .map(AlmacenIntermedio.class::cast)
                .filter(a -> a.getNombre().equalsIgnoreCase(solicitud.entidadObjetivo()))
                .forEach(a -> a.setFrecuenciaRecargaHoras(nuevaFrecuencia));
    }

    /**
     * {@code entidadObjetivo}: nombre de un campo de {@link com.paqrap.dominio.ConfiguracionOperacion}
     * (p. ej. "duracionTurnoHoras"). {@code valorNuevo}: nuevo valor numérico. Afecta solo
     * restricciones evaluadas por {@code VerificadorRestricciones} al planificar -- a diferencia de
     * {@code CAMBIO_CONFIGURACION_CIUDAD}, no invalida posiciones ya existentes ni rompe
     * {@code CalculadorDistancia}, por eso sí se permite en caliente.
     */
    private void aplicarCambioConfiguracionOperacion(SolicitudOperacion solicitud) {
        var actual = contextoProblema.configuracionOperacion();
        double valor = Double.parseDouble(solicitud.valorNuevo());
        var nueva = switch (solicitud.entidadObjetivo()) {
            case "duracionTurnoHoras" -> new com.paqrap.dominio.ConfiguracionOperacion(valor,
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(),
                    actual.maxParadasPorRuta());
            case "horaInicioTurno" -> new com.paqrap.dominio.ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    valor, actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(),
                    actual.maxParadasPorRuta());
            case "tiempoServicioClienteHoras" -> new com.paqrap.dominio.ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), valor, actual.duracionRefrigerioHoras(), actual.margenRefrigerioHoras(),
                    actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(), actual.maxParadasPorRuta());
            case "duracionRefrigerioHoras" -> new com.paqrap.dominio.ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), valor, actual.margenRefrigerioHoras(),
                    actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(), actual.maxParadasPorRuta());
            case "margenRefrigerioHoras" -> new com.paqrap.dominio.ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    valor, actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(), actual.maxParadasPorRuta());
            case "tiempoCargaAlmacenHoras" -> new com.paqrap.dominio.ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), valor, actual.tiempoTrasvaseHoras(), actual.maxParadasPorRuta());
            case "tiempoTrasvaseHoras" -> new com.paqrap.dominio.ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), valor, actual.maxParadasPorRuta());
            case "maxParadasPorRuta" -> new com.paqrap.dominio.ConfiguracionOperacion(actual.duracionTurnoHoras(),
                    actual.horaInicioTurno(), actual.tiempoServicioClienteHoras(), actual.duracionRefrigerioHoras(),
                    actual.margenRefrigerioHoras(), actual.tiempoCargaAlmacenHoras(), actual.tiempoTrasvaseHoras(),
                    (int) valor);
            default -> null;
        };
        if (nueva == null) {
            log.warn("Campo de configuración de operación desconocido: {}", solicitud.entidadObjetivo());
            return;
        }
        contextoProblema = new ContextoProblema(contextoProblema.marcaTiempoActual(), contextoProblema.pedidos(),
                contextoProblema.bloqueos(), contextoProblema.mantenimientos(), contextoProblema.almacenes(),
                contextoProblema.vehiculos(), contextoProblema.ciudad(), nueva);
    }
}
