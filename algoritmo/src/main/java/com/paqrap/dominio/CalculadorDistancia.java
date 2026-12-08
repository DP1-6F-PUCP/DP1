package com.paqrap.dominio;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Servicio de dominio, sin estado, que calcula distancias y caminos sobre la red vial.
 *
 * <p>Estrategia en 3 pasos, de más barato a más caro:
 * <ol>
 *   <li><b>Filtro temporal</b>: solo se consideran los bloqueos vigentes en {@code instante}.</li>
 *   <li><b>Camino directo</b>: se prueba el camino Manhattan (X→Y o Y→X, O(dx+dy)) sobre una
 *       grilla compilada de bloqueos en memoria contigua (sin asignaciones).</li>
 *   <li><b>A* primitivo con heurística Manhattan</b>: solo si ambos caminos directos están
 *       bloqueados. Opera sobre arreglos planos reutilizables por hilo, y cachea las distancias
 *       por par de nodos para el mismo conjunto de bloqueos vigentes.</li>
 * </ol>
 */
public final class CalculadorDistancia {

    private static final byte FORBID_H = 1;
    private static final byte FORBID_V = 2;
    private static final int MAX_GRILLAS_CACHEADAS = 64;
    private static final int MAX_DISTANCIAS_POR_GRILLA = 8192;

    private record ClaveGrilla(Ciudad ciudad, List<Bloqueo> vigentes) {
    }

    private static final Map<ClaveGrilla, GrillaBloqueos> CACHE_GRILLAS = new ConcurrentHashMap<>();
    private static final ThreadLocal<ScratchAStar> SCRATCH = ThreadLocal.withInitial(ScratchAStar::new);

    private CalculadorDistancia() {
    }

    /**
     * Calcula la distancia en kilómetros entre dos nodos, considerando los bloqueos vigentes.
     */
    public static double distanciaKm(Ciudad ciudad, List<Bloqueo> bloqueos, LocalDateTime instante, Nodo origen,
            Nodo destino) {
        if (origen.equals(destino)) {
            return 0.0;
        }
        List<Bloqueo> vigentes = filtrarVigentes(bloqueos, instante);
        if (vigentes.isEmpty()) {
            return (Math.abs(origen.x() - destino.x()) + Math.abs(origen.y() - destino.y()));
        }
        return distanciaConBloqueos(ciudad, vigentes, origen, destino);
    }

    /**
     * Calcula el camino más corto transitable entre dos nodos, considerando los bloqueos vigentes.
     */
    public static List<Nodo> caminoMasCorto(Ciudad ciudad, List<Bloqueo> bloqueos, LocalDateTime instante,
            Nodo origen, Nodo destino) {
        List<Bloqueo> vigentes = filtrarVigentes(bloqueos, instante);
        return caminoConBloqueos(ciudad, vigentes, origen, destino);
    }

    /** Camino conservador ante bloqueos que empiezan mientras se recorre la siguiente cuadra. */
    public static List<Nodo> caminoMasCortoEnIntervalo(Ciudad ciudad, List<Bloqueo> bloqueos,
            LocalDateTime desde, LocalDateTime hasta, Nodo origen, Nodo destino) {
        return caminoConBloqueos(ciudad, Bloqueo.filtrarEnHorizonte(bloqueos, desde, hasta), origen, destino);
    }

    /** Una calle cerrada tampoco se puede cruzar por un nodo perpendicular de paso. */
    public static boolean esPasoTransitable(List<Bloqueo> bloqueos, LocalDateTime desde, LocalDateTime hasta,
            Nodo origen, Nodo destino, boolean esDestinoFinal) {
        List<Bloqueo> vigentes = Bloqueo.filtrarEnHorizonte(bloqueos, desde, hasta);
        if (vigentes.isEmpty()) {
            return true;
        }
        for (int i = 0; i < vigentes.size(); i++) {
            Bloqueo b = vigentes.get(i);
            if (!permiteExtremosBloqueo(b, origen, destino) || b.interfiereCon(origen, destino)
                    || (!esDestinoFinal && b.getSecuenciaNodos().contains(destino))) {
                return false;
            }
        }
        return true;
    }

    private static List<Bloqueo> filtrarVigentes(List<Bloqueo> bloqueos, LocalDateTime instante) {
        if (bloqueos == null || bloqueos.isEmpty()) {
            return List.of();
        }
        List<Bloqueo> vigentes = null;
        for (int i = 0; i < bloqueos.size(); i++) {
            Bloqueo b = bloqueos.get(i);
            if (b.estaVigente(instante)) {
                if (vigentes == null) {
                    vigentes = new ArrayList<>(4);
                }
                vigentes.add(b);
            }
        }
        return vigentes != null ? vigentes : List.of();
    }

    private static boolean permiteExtremosBloqueo(Bloqueo b, Nodo origen, Nodo destino) {
        List<Nodo> seq = b.getSecuenciaNodos();
        return (!seq.contains(origen) || b.permiteAccesoPerpendicular(origen, destino))
                && (!seq.contains(destino) || b.permiteAccesoPerpendicular(destino, origen));
    }

    private static GrillaBloqueos obtenerGrilla(Ciudad ciudad, List<Bloqueo> vigentes) {
        ClaveGrilla clave = new ClaveGrilla(ciudad, vigentes);
        GrillaBloqueos grilla = CACHE_GRILLAS.get(clave);
        if (grilla != null) {
            return grilla;
        }
        if (CACHE_GRILLAS.size() >= MAX_GRILLAS_CACHEADAS) {
            CACHE_GRILLAS.clear();
        }
        GrillaBloqueos nueva = new GrillaBloqueos(ciudad, vigentes);
        CACHE_GRILLAS.putIfAbsent(clave, nueva);
        return nueva;
    }

    private static double distanciaConBloqueos(Ciudad ciudad, List<Bloqueo> vigentes, Nodo origen, Nodo destino) {
        GrillaBloqueos grilla = obtenerGrilla(ciudad, vigentes);
        if (!grilla.soporta(origen) || !grilla.soporta(destino)) {
            List<Nodo> camino = caminoConBloqueos(ciudad, vigentes, origen, destino);
            return camino.size() < 2 ? 0.0 : (camino.size() - 1) * (double) ciudad.distanciaEntreNodos();
        }
        int idxA = grilla.indice(origen);
        int idxB = grilla.indice(destino);
        if (idxA == idxB) {
            return 0.0;
        }
        long key = ((long) Math.min(idxA, idxB) << 32) | (Math.max(idxA, idxB) & 0xFFFFFFFFL);
        Double cacheada = grilla.cacheDistancias.get(key);
        if (cacheada != null) {
            if (Double.isNaN(cacheada)) {
                throw new IllegalStateException("No existe camino transitable entre " + origen + " y " + destino);
            }
            return cacheada;
        }

        if (grilla.manhattanXYLibrado(idxA, idxB) || grilla.manhattanYXLibrado(idxA, idxB)) {
            double dist = (Math.abs(origen.x() - destino.x()) + Math.abs(origen.y() - destino.y()));
            grilla.guardarDistancia(key, dist);
            return dist;
        }

        int saltos = ejecutarAStarSaltos(grilla, idxA, idxB);
        if (saltos < 0) {
            grilla.guardarDistancia(key, Double.NaN);
            throw new IllegalStateException("No existe camino transitable entre " + origen + " y " + destino);
        }
        double dist = saltos * (double) grilla.paso;
        grilla.guardarDistancia(key, dist);
        return dist;
    }

    private static List<Nodo> caminoConBloqueos(Ciudad ciudad, List<Bloqueo> vigentes, Nodo origen, Nodo destino) {
        if (vigentes.isEmpty()) {
            return caminoManhattan(ciudad, origen, destino, true);
        }
        GrillaBloqueos grilla = obtenerGrilla(ciudad, vigentes);
        if (!grilla.soporta(origen) || !grilla.soporta(destino)) {
            throw new IllegalStateException("No existe camino transitable entre " + origen + " y " + destino);
        }
        int idxA = grilla.indice(origen);
        int idxB = grilla.indice(destino);
        if (idxA == idxB) {
            return List.of(origen);
        }
        if (grilla.manhattanXYLibrado(idxA, idxB)) {
            return caminoManhattan(ciudad, origen, destino, true);
        }
        if (grilla.manhattanYXLibrado(idxA, idxB)) {
            return caminoManhattan(ciudad, origen, destino, false);
        }

        ScratchAStar scratch = SCRATCH.get();
        scratch.asegurarCapacidad(grilla.totalNodos);
        int saltos = ejecutarAStar(grilla, idxA, idxB, scratch);
        if (saltos < 0) {
            throw new IllegalStateException("No existe camino transitable entre " + origen + " y " + destino);
        }
        List<Nodo> camino = new ArrayList<>(saltos + 1);
        int actual = idxB;
        while (actual != idxA) {
            camino.add(grilla.nodoDe(actual));
            actual = scratch.predecesor[actual];
        }
        camino.add(origen);
        Collections.reverse(camino);
        return camino;
    }

    private static List<Nodo> caminoManhattan(Ciudad ciudad, Nodo origen, Nodo destino, boolean primeroX) {
        int paso = ciudad.distanciaEntreNodos();
        List<Nodo> camino = new ArrayList<>();
        int x = origen.x();
        int y = origen.y();
        camino.add(new Nodo(x, y));
        int dirX = Integer.compare(destino.x(), x);
        int dirY = Integer.compare(destino.y(), y);
        if (primeroX) {
            while (x != destino.x()) {
                x += dirX * paso;
                camino.add(new Nodo(x, y));
            }
            while (y != destino.y()) {
                y += dirY * paso;
                camino.add(new Nodo(x, y));
            }
        } else {
            while (y != destino.y()) {
                y += dirY * paso;
                camino.add(new Nodo(x, y));
            }
            while (x != destino.x()) {
                x += dirX * paso;
                camino.add(new Nodo(x, y));
            }
        }
        return camino;
    }

    private static int ejecutarAStarSaltos(GrillaBloqueos grilla, int origenIdx, int destinoIdx) {
        ScratchAStar scratch = SCRATCH.get();
        scratch.asegurarCapacidad(grilla.totalNodos);
        return ejecutarAStar(grilla, origenIdx, destinoIdx, scratch);
    }

    private static int ejecutarAStar(GrillaBloqueos grilla, int origenIdx, int destinoIdx, ScratchAStar s) {
        int stamp = ++s.stampActual;
        if (stamp == Integer.MAX_VALUE) {
            Arrays.fill(s.cerradoStamp, 0);
            Arrays.fill(s.gStamp, 0);
            s.stampActual = 1;
            stamp = 1;
        }
        s.heapSize = 0;

        int cols = grilla.cols;
        int rows = grilla.rows;
        int destX = destinoIdx % cols;
        int destY = destinoIdx / cols;
        int origX = origenIdx % cols;
        int origY = origenIdx / cols;

        s.gStamp[origenIdx] = stamp;
        s.costoG[origenIdx] = 0;
        s.heapPush(origenIdx, Math.abs(origX - destX) + Math.abs(origY - destY));

        byte[] forbid = grilla.forbid;
        boolean[] bloqueado = grilla.esNodoBloqueado;

        while (s.heapSize > 0) {
            int actual = s.heapPop();
            if (s.cerradoStamp[actual] == stamp) {
                continue;
            }
            s.cerradoStamp[actual] = stamp;
            if (actual == destinoIdx) {
                return s.costoG[actual];
            }

            int ax = actual % cols;
            int ay = actual / cols;
            int nuevoG = s.costoG[actual] + 1;
            byte fActual = forbid[actual];

            // Derecha (+1, 0)
            if (ax + 1 < cols && (fActual & FORBID_H) == 0) {
                int v = actual + 1;
                if (s.cerradoStamp[v] != stamp && (forbid[v] & FORBID_H) == 0
                        && (!bloqueado[v] || v == destinoIdx)) {
                    if (s.gStamp[v] != stamp || nuevoG < s.costoG[v]) {
                        s.gStamp[v] = stamp;
                        s.costoG[v] = nuevoG;
                        s.predecesor[v] = actual;
                        s.heapPush(v, nuevoG + Math.abs((ax + 1) - destX) + Math.abs(ay - destY));
                    }
                }
            }
            // Izquierda (-1, 0)
            if (ax - 1 >= 0 && (fActual & FORBID_H) == 0) {
                int v = actual - 1;
                if (s.cerradoStamp[v] != stamp && (forbid[v] & FORBID_H) == 0
                        && (!bloqueado[v] || v == destinoIdx)) {
                    if (s.gStamp[v] != stamp || nuevoG < s.costoG[v]) {
                        s.gStamp[v] = stamp;
                        s.costoG[v] = nuevoG;
                        s.predecesor[v] = actual;
                        s.heapPush(v, nuevoG + Math.abs((ax - 1) - destX) + Math.abs(ay - destY));
                    }
                }
            }
            // Arriba (0, +1)
            if (ay + 1 < rows && (fActual & FORBID_V) == 0) {
                int v = actual + cols;
                if (s.cerradoStamp[v] != stamp && (forbid[v] & FORBID_V) == 0
                        && (!bloqueado[v] || v == destinoIdx)) {
                    if (s.gStamp[v] != stamp || nuevoG < s.costoG[v]) {
                        s.gStamp[v] = stamp;
                        s.costoG[v] = nuevoG;
                        s.predecesor[v] = actual;
                        s.heapPush(v, nuevoG + Math.abs(ax - destX) + Math.abs((ay + 1) - destY));
                    }
                }
            }
            // Abajo (0, -1)
            if (ay - 1 >= 0 && (fActual & FORBID_V) == 0) {
                int v = actual - cols;
                if (s.cerradoStamp[v] != stamp && (forbid[v] & FORBID_V) == 0
                        && (!bloqueado[v] || v == destinoIdx)) {
                    if (s.gStamp[v] != stamp || nuevoG < s.costoG[v]) {
                        s.gStamp[v] = stamp;
                        s.costoG[v] = nuevoG;
                        s.predecesor[v] = actual;
                        s.heapPush(v, nuevoG + Math.abs(ax - destX) + Math.abs((ay - 1) - destY));
                    }
                }
            }
        }
        return -1;
    }

    private static final class GrillaBloqueos {
        final int minX;
        final int minY;
        final int paso;
        final int cols;
        final int rows;
        final int totalNodos;
        final byte[] forbid;
        final boolean[] esNodoBloqueado;
        final Map<Long, Double> cacheDistancias = new ConcurrentHashMap<>();

        GrillaBloqueos(Ciudad ciudad, List<Bloqueo> vigentes) {
            this.minX = ciudad.origen().x();
            this.minY = ciudad.origen().y();
            this.paso = Math.max(1, ciudad.distanciaEntreNodos());
            this.cols = ciudad.ancho() / paso + 1;
            this.rows = ciudad.alto() / paso + 1;
            this.totalNodos = cols * rows;
            this.forbid = new byte[totalNodos];
            this.esNodoBloqueado = new boolean[totalNodos];

            for (int bIdx = 0; bIdx < vigentes.size(); bIdx++) {
                List<Nodo> seq = vigentes.get(bIdx).getSecuenciaNodos();
                for (int i = 0; i < seq.size(); i++) {
                    Nodo n = seq.get(i);
                    if (soporta(n)) {
                        esNodoBloqueado[indice(n)] = true;
                    }
                }
                for (int i = 0; i < seq.size() - 1; i++) {
                    Nodo a = seq.get(i);
                    Nodo b = seq.get(i + 1);
                    byte flag = (a.y() == b.y()) ? FORBID_H : FORBID_V;
                    if (soporta(a)) {
                        forbid[indice(a)] |= flag;
                    }
                    if (soporta(b)) {
                        forbid[indice(b)] |= flag;
                    }
                }
            }
        }

        boolean soporta(Nodo n) {
            int dx = n.x() - minX;
            int dy = n.y() - minY;
            if (dx < 0 || dy < 0 || (dx % paso) != 0 || (dy % paso) != 0) {
                return false;
            }
            int cx = dx / paso;
            int cy = dy / paso;
            return cx < cols && cy < rows;
        }

        int indice(Nodo n) {
            return ((n.y() - minY) / paso) * cols + ((n.x() - minX) / paso);
        }

        Nodo nodoDe(int idx) {
            int cx = idx % cols;
            int cy = idx / cols;
            return new Nodo(minX + cx * paso, minY + cy * paso);
        }

        void guardarDistancia(long key, double dist) {
            if (cacheDistancias.size() < MAX_DISTANCIAS_POR_GRILLA) {
                cacheDistancias.putIfAbsent(key, dist);
            }
        }

        boolean manhattanXYLibrado(int origenIdx, int destinoIdx) {
            int ox = origenIdx % cols;
            int oy = origenIdx / cols;
            int dx = destinoIdx % cols;
            int dy = destinoIdx / cols;
            int stepX = Integer.compare(dx, ox);
            int stepY = Integer.compare(dy, oy);

            int cur = origenIdx;
            int cx = ox;
            while (cx != dx) {
                int next = cur + stepX;
                if (((forbid[cur] | forbid[next]) & FORBID_H) != 0
                        || (esNodoBloqueado[next] && next != destinoIdx)) {
                    return false;
                }
                cur = next;
                cx += stepX;
            }
            int cy = oy;
            while (cy != dy) {
                int next = cur + stepY * cols;
                if (((forbid[cur] | forbid[next]) & FORBID_V) != 0
                        || (esNodoBloqueado[next] && next != destinoIdx)) {
                    return false;
                }
                cur = next;
                cy += stepY;
            }
            return true;
        }

        boolean manhattanYXLibrado(int origenIdx, int destinoIdx) {
            int ox = origenIdx % cols;
            int oy = origenIdx / cols;
            int dx = destinoIdx % cols;
            int dy = destinoIdx / cols;
            int stepX = Integer.compare(dx, ox);
            int stepY = Integer.compare(dy, oy);

            int cur = origenIdx;
            int cy = oy;
            while (cy != dy) {
                int next = cur + stepY * cols;
                if (((forbid[cur] | forbid[next]) & FORBID_V) != 0
                        || (esNodoBloqueado[next] && next != destinoIdx)) {
                    return false;
                }
                cur = next;
                cy += stepY;
            }
            int cx = ox;
            while (cx != dx) {
                int next = cur + stepX;
                if (((forbid[cur] | forbid[next]) & FORBID_H) != 0
                        || (esNodoBloqueado[next] && next != destinoIdx)) {
                    return false;
                }
                cur = next;
                cx += stepX;
            }
            return true;
        }
    }

    private static final class ScratchAStar {
        int[] costoG = new int[0];
        int[] predecesor = new int[0];
        int[] cerradoStamp = new int[0];
        int[] gStamp = new int[0];
        int stampActual = 0;

        int[] heapNodo = new int[256];
        int[] heapF = new int[256];
        int heapSize = 0;

        void asegurarCapacidad(int totalNodos) {
            if (costoG.length < totalNodos) {
                costoG = new int[totalNodos];
                predecesor = new int[totalNodos];
                cerradoStamp = new int[totalNodos];
                gStamp = new int[totalNodos];
                stampActual = 0;
            }
        }

        void heapPush(int nodo, int f) {
            if (heapSize == heapNodo.length) {
                int nuevaCap = heapNodo.length * 2;
                heapNodo = Arrays.copyOf(heapNodo, nuevaCap);
                heapF = Arrays.copyOf(heapF, nuevaCap);
            }
            int i = heapSize++;
            while (i > 0) {
                int parent = (i - 1) >>> 1;
                if (heapF[parent] <= f) {
                    break;
                }
                heapNodo[i] = heapNodo[parent];
                heapF[i] = heapF[parent];
                i = parent;
            }
            heapNodo[i] = nodo;
            heapF[i] = f;
        }

        int heapPop() {
            int res = heapNodo[0];
            int n = --heapSize;
            if (n > 0) {
                int nodo = heapNodo[n];
                int f = heapF[n];
                int i = 0;
                int half = n >>> 1;
                while (i < half) {
                    int child = (i << 1) + 1;
                    int right = child + 1;
                    if (right < n && heapF[right] < heapF[child]) {
                        child = right;
                    }
                    if (f <= heapF[child]) {
                        break;
                    }
                    heapNodo[i] = heapNodo[child];
                    heapF[i] = heapF[child];
                    i = child;
                }
                heapNodo[i] = nodo;
                heapF[i] = f;
            }
            return res;
        }
    }
}
