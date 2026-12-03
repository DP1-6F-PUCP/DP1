package com.paqrap.exposicion;

import com.paqrap.dominio.Nodo;
import com.paqrap.simulador.EjecucionEscenario;
import com.paqrap.simulador.SolicitudOperacion;
import com.paqrap.simulador.TipoEscenario;
import com.paqrap.simulador.TipoSolicitud;

import java.time.LocalDateTime;
import java.util.List;

/**
 * Puerto de entrada de la capa de Exposición: el contrato que consumiría un controlador REST (o
 * cualquier otro cliente) para operar el sistema sin conocer el dominio interno directamente.
 */
public interface ServicioPlanificacion {

    /**
     * Procesa un archivo de entrada oficial del curso (ventas, bloqueos o mantenimiento),
     * incorporando su contenido al estado del sistema.
     *
     * @param archivo nombre y contenido del archivo recibido
     */
    void recibirArchivo(ArchivoEntrada archivo);

    /**
     * Procesa un archivo de entrada especificando explícitamente su tipo de contenido.
     *
     * @param archivo nombre y contenido del archivo recibido
     * @param tipoExplicito tipo de archivo indicado por el invocador
     */
    default void recibirArchivo(ArchivoEntrada archivo, com.paqrap.dominio.TipoArchivo tipoExplicito) {
        recibirArchivo(archivo);
    }

    /**
     * Igual que {@link #recibirArchivo(ArchivoEntrada, com.paqrap.dominio.TipoArchivo)}, y además
     * informa qué pasó con los pedidos en la simulación en curso.
     *
     * @return el resumen, o {@code null} si no hay una simulación en curso (todo queda para la próxima)
     */
    default ResumenIncorporacion recibirArchivoConResumen(ArchivoEntrada archivo,
            com.paqrap.dominio.TipoArchivo tipoExplicito) {
        recibirArchivo(archivo, tipoExplicito);
        return null;
    }

    /**
     * Limpia de memoria los pedidos, bloqueos y mantenimientos cargados previamente.
     */
    void limpiarArchivosCargados();

    /**
     * Borra todos los datos de entrada, también los estándar precargados (prueba de "sistema sin
     * datos"). Una simulación en curso conserva lo que ya incorporó; los meses que cargue después
     * llegan vacíos.
     */
    default void limpiarTodosLosDatos() {
        limpiarArchivosCargados();
    }

    /** Archivos cargados vigentes (estándar y manuales), para listarlos y borrarlos uno a uno. */
    default List<RepositorioOperacion.ImportacionVigente> listarArchivosCargados() {
        return List.of();
    }

    /**
     * Borra un archivo cargado y sus datos. Una simulación en curso conserva lo que ya incorporó.
     *
     * @throws IllegalArgumentException si no existe una carga vigente con ese id
     */
    default void borrarArchivoCargado(String idImportacion) {
        throw new UnsupportedOperationException("Sin base de datos no se pueden borrar archivos sueltos.");
    }

    /**
     * @return las rutas actualmente vigentes de la ejecución en curso
     */
    List<RutaDTO> consultarRutasVigentes();

    /**
     * @return una instantánea completa del estado operativo (rutas, vehículos, almacenes,
     *         bloqueos, eventos recientes, métricas) para el visualizador
     */
    EstadoOperacionDTO consultarEstadoOperacion();

    /**
     * Lotes publicados de la ejecución activa con número de secuencia mayor o igual a {@code desde}
     * (se conservan los últimos). El visualizador los pide cuando detecta un hueco en la numeración.
     */
    List<EstadoOperacionDTO> consultarLotesDesde(long desde);

    /**
     * Calendario de mantenimientos conocido por la ejecución activa (o vacío si no hay), con inicio
     * en {@code [desde, hasta)} cuando se indican.
     */
    default List<MantenimientoDTO> consultarMantenimientos(LocalDateTime desde, LocalDateTime hasta) {
        return List.of();
    }

    /** Averías ocurridas en la ejecución activa, en orden de ocurrencia (vacío si no hay ejecución). */
    default List<AveriaRegistroDTO> consultarHistorialAverias() {
        return List.of();
    }

    /** Recibe cada lote en el momento en que se publica (lo usa el WebSocket para empujarlo sin demora). */
    void suscribirPublicaciones(java.util.function.Consumer<EstadoOperacionDTO> oyente);

    /**
     * Avisos inmediatos entre lotes, para todos los navegadores: {@code RELOJ} (pausa o reanudación:
     * nueva ancla de la hora del mapa) y {@code AVERIA} (una unidad se detiene en {@code instante}).
     */
    record AvisoOperacionDTO(String tipo, String idEjecucion, com.paqrap.simulador.RelojVisual reloj,
            String idUnidad, java.time.LocalDateTime instante) {
    }

    default void suscribirAvisos(java.util.function.Consumer<AvisoOperacionDTO> oyente) {
    }

    /**
     * Historial paginado de pedidos de la ejecución activa, filtrable por estado, por texto (id de
     * pedido o de cliente) y por rango de fecha de ingreso. Pensado para buscar pedidos ya
     * entregados sin que el visualizador tenga que recibir la lista completa en cada lote.
     */
    PaginaPedidosDTO consultarHistorialPedidos(String estado, String texto, LocalDateTime desde, LocalDateTime hasta,
            int pagina, int tamano);

    /**
     * @return la configuración vigente del sistema (ciudad, operación, flota, almacenes)
     */
    ConfiguracionActualDTO consultarConfiguracionActual();

    /**
     * @param filtro filtro opcional a aplicar sobre los pedidos
     * @return los pedidos que cumplen el filtro dado
     */
    List<PedidoDTO> consultarPedidos(FiltroPedidos filtro);

    /**
     * Inicia una nueva ejecución de {@link com.paqrap.simulador.OrquestadorOperacion} para el
     * escenario dado, usando valores de {@code sa}/{@code ta}/{@code k} por defecto según
     * {@code tipo} (ver {@link #seleccionarEscenario(TipoEscenario, LocalDateTime, float, float, float, float)}
     * para calibrar explícitamente).
     *
     * @param tipo escenario de evaluación a ejecutar
     * @param fechaInicioSimulada instante simulado de inicio
     * @return el registro de la ejecución iniciada
     */
    EjecucionEscenario seleccionarEscenario(TipoEscenario tipo, LocalDateTime fechaInicioSimulada);

    /**
     * Variante de {@link #seleccionarEscenario(TipoEscenario, LocalDateTime)} que además aplica
     * {@code ajustesIniciales} (velocidad/capacidad de vehículo, flota, posición/capacidad/
     * frecuencia de almacén, configuración de ciudad u operación, incluso una avería de arranque)
     * antes del primer lote de planificación -- mismo catálogo de {@link TipoSolicitud} que
     * {@link #programarSolicitud}, pero sin restricción sobre {@code CAMBIO_CONFIGURACION_CIUDAD}
     * (ver su Javadoc: ese tipo solo se rechaza una vez la ejecución ya está en curso).
     *
     * @param tipo escenario de evaluación a ejecutar
     * @param fechaInicioSimulada instante simulado de inicio
     * @param ajustesIniciales cambios a aplicar antes de construir el contexto inicial; cada
     *         {@link SolicitudOperacion#tiempoSimuladoProgramado()} se ignora (se aplican todos
     *         en {@code fechaInicioSimulada})
     * @return el registro de la ejecución iniciada
     */
    EjecucionEscenario seleccionarEscenario(TipoEscenario tipo, LocalDateTime fechaInicioSimulada,
            List<SolicitudOperacion> ajustesIniciales);

    /**
     * Inicia una nueva ejecución, calibrando explícitamente la dinámica de planificación
     * programada: {@code ta} (minutos reales que toma una planificación), {@code sa} (minutos
     * reales entre lanzamientos, debe ser {@code sa > ta}) y {@code k} (constante de
     * proporcionalidad tiempo simulado / tiempo real — el profesor indicó valores referenciales
     * K=1 para día a día, y valores mayores calibrados empíricamente para escenarios acelerados).
     *
     * @param tipo escenario de evaluación a ejecutar
     * @param fechaInicioSimulada instante simulado de inicio
     * @param sa minutos reales entre lanzamientos de la planificación
     * @param ta minutos reales que toma ejecutar una planificación
     * @param k constante de proporcionalidad tiempo simulado / tiempo real
     * @param tiempoMaximoComputoSegundos presupuesto de cómputo, en segundos, antes de alertar
     * @param ajustesIniciales ver {@link #seleccionarEscenario(TipoEscenario, LocalDateTime, List)}
     * @return el registro de la ejecución iniciada
     */
    EjecucionEscenario seleccionarEscenario(TipoEscenario tipo, LocalDateTime fechaInicioSimulada, float sa, float ta,
            float k, float tiempoMaximoComputoSegundos, List<SolicitudOperacion> ajustesIniciales);

    /**
     * Encola un cambio de configuración "en caliente" sobre una ejecución en curso.
     *
     * @param ejecucion ejecución sobre la que aplica el cambio
     * @param tiempoSimulado momento simulado en que debe aplicarse
     * @param tipoSolicitud naturaleza del cambio
     * @param entidadObjetivo identificador de la entidad afectada
     * @param valorNuevo valor nuevo a aplicar, en formato textual
     */
    void programarSolicitud(EjecucionEscenario ejecucion, LocalDateTime tiempoSimulado, TipoSolicitud tipoSolicitud,
            String entidadObjetivo, String valorNuevo);

    /**
     * Pausa el ciclo periódico de la ejecución dada: los lotes programados siguen disparando
     * cada {@code sa} minutos reales, pero no hacen nada mientras esté pausada (reversible).
     *
     * @param idEjecucion id de la ejecución a pausar
     * @throws IllegalArgumentException si no hay una ejecución con ese id
     * @throws IllegalStateException si la ejecución no está en curso
     */
    void pausarEjecucion(String idEjecucion);

    /**
     * Reanuda una ejecución previamente pausada con {@link #pausarEjecucion(String)}.
     *
     * @param idEjecucion id de la ejecución a reanudar
     * @throws IllegalArgumentException si no hay una ejecución con ese id
     * @throws IllegalStateException si la ejecución no está en curso o no está pausada
     */
    void reanudarEjecucion(String idEjecucion);

    /**
     * Detiene definitivamente una ejecución (no reversible, a diferencia de pausar). La marca
     * {@code FINALIZADA} salvo que ya estuviera {@code DETENIDA_POR_INCUMPLIMIENTO}.
     *
     * @param idEjecucion id de la ejecución a detener
     * @throws IllegalArgumentException si no hay una ejecución con ese id
     */
    void detenerEjecucion(String idEjecucion);

    /**
     * @param idEjecucion id de la ejecución a consultar
     * @return el registro actual de la ejecución, reflejando su {@code EstadoEjecucion} vigente
     *         (incluyendo si se detuvo por incumplimiento) -- a diferencia de
     *         {@link #consultarEstadoOperacion()}, que no expone ese estado en absoluto
     * @throws IllegalArgumentException si no hay una ejecución con ese id
     */
    EjecucionEscenario consultarEjecucion(String idEjecucion);

    ReporteSimulacionDTO consultarReporteFinal(String idEjecucion);

    /**
     * Bug real corregido: sin este método no había forma de que un cliente nuevo (p. ej. una
     * pestaña recién abierta o recargada) descubriera que ya hay una ejecución activa -- solo
     * podía consultar {@link #consultarEjecucion(String)} si YA conocía el id, y tras un refresh
     * el frontend pierde ese id (no hay nada persistido). Sin esto, el único camino era que el
     * usuario volviera a hacer clic en "Iniciar ejecución" (que sí se une correctamente a la
     * activa, pero requiere acción manual cada vez) -- la promesa de "cualquier dispositivo se une
     * a la ejecución activa" no se cumplía sola al cargar la página.
     *
     * @return la ejecución activa (incluye {@code PAUSADA}) si existe, o {@code null} si no hay
     *         ninguna en curso
     */
    EjecucionEscenario consultarEjecucionActiva();

    /**
     * Apagado ordenado del backend: detiene la ejecución activa (si hay) como {@code INTERRUMPIDA},
     * con motivo {@code REINICIO_SERVIDOR}, y deja guardado su reporte con lo simulado hasta ahí.
     */
    default void detenerPorApagado() {
    }

    /** Ejecuciones pasadas (más reciente primero), para consultar sus reportes. */
    default List<ResumenEjecucionDTO> listarEjecuciones(int pagina, int tamano) {
        return List.of();
    }

    /** Incorpora un pedido individual en vivo sobre una ejecución activa (ingresa en el instante actual). */
    PedidoDTO crearPedidoEnVivo(String idEjecucion, String idCliente, int posX, int posY,
            int cantidadSolicitada, int horasLimite);

    /** Incorpora un bloqueo vial individual en vivo sobre una ejecución activa. */
    BloqueoDTO crearBloqueoEnVivo(String idEjecucion, List<Nodo> nodos,
            LocalDateTime fechaInicio, LocalDateTime fechaFin);
}
