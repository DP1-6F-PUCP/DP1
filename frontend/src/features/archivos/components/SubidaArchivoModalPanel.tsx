import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Loader2, Upload, X } from 'lucide-react';
import { CategoriaArchivo, useSubidaArchivos } from '../hooks/useSubidaArchivos';

interface SubidaArchivoModalPanelProps {
  categoria: Extract<CategoriaArchivo, 'orders' | 'blockages'>;
  acento?: 'cyan' | 'amber';
}

const INFO_CATEGORIA: Record<Extract<CategoriaArchivo, 'orders' | 'blockages'>, {
  titulo: string;
  ejemplo: string;
  formato: string;
}> = {
  orders: {
    titulo: 'pedidos',
    ejemplo: 'ventas.202612.txt',
    formato: 'Formato por línea: ##d##h##m:x,y,cliente,cantidad,horas',
  },
  blockages: {
    titulo: 'bloqueos viales',
    ejemplo: '202612.bloqueadas.txt',
    formato: 'Formato por línea: ##d##h##m-##d##h##m:x1,y1,x2,y2,...',
  },
};

export const SubidaArchivoModalPanel: React.FC<SubidaArchivoModalPanelProps> = ({
  categoria,
  acento = 'cyan',
}) => {
  const queryClient = useQueryClient();
  const { procesarArchivos, estado, cerrarEstado, isUploading, uploadingCategory, uploadProgress } =
    useSubidaArchivos();
  const [arrastrando, setArrastrando] = useState(false);

  const info = INFO_CATEGORIA[categoria];
  const subiendo = uploadingCategory === categoria;

  useEffect(() => {
    if (!estado || estado.tipo === 'error') return;
    void queryClient.invalidateQueries({ queryKey: ['pedidos'] });
    void queryClient.invalidateQueries({ queryKey: ['estado-operacion'] });
  }, [estado, queryClient]);

  const alCambiarArchivo = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    await procesarArchivos(categoria, files);
  };

  const bordeActivo = acento === 'amber' ? 'border-amber-500 bg-amber-500/5' : 'border-cyan-500 bg-cyan-500/5';
  const bordeHover =
    acento === 'amber'
      ? 'border-slate-300 hover:border-amber-400 dark:border-slate-700 dark:hover:border-amber-500'
      : 'border-slate-300 hover:border-cyan-400 dark:border-slate-700 dark:hover:border-cyan-500';
  const iconoSpin = acento === 'amber' ? 'text-amber-500' : 'text-cyan-500';

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
        Los registros se incorporan de inmediato a la simulación activa. El mes de las fechas se toma del nombre del archivo.
      </p>

      {estado && (
        <div
          role={estado.tipo === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
            estado.tipo === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-100'
              : estado.tipo === 'info'
                ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100'
          }`}
        >
          {estado.tipo !== 'success' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          )}
          <span className="min-w-0 flex-1 break-words">{estado.mensaje}</span>
          <button
            type="button"
            onClick={cerrarEstado}
            aria-label="Cerrar mensaje"
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setArrastrando(true);
        }}
        onDragLeave={() => setArrastrando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastrando(false);
          const soltados = Array.from(e.dataTransfer.files ?? []);
          if (soltados.length > 0 && !isUploading) {
            void procesarArchivos(categoria, soltados);
          }
        }}
        className={`flex h-36 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 text-center text-xs transition ${
          arrastrando ? bordeActivo : bordeHover
        } ${isUploading && !subiendo ? 'cursor-not-allowed opacity-60' : ''}`}
      >
        {subiendo ? (
          <Loader2 className={`h-6 w-6 animate-spin ${iconoSpin}`} aria-hidden />
        ) : (
          <Upload className="h-6 w-6 text-slate-400" aria-hidden />
        )}
        <span className="font-semibold text-slate-800 dark:text-slate-100">
          {subiendo
            ? `Subiendo${uploadProgress ? ` ${uploadProgress.actual}/${uploadProgress.total}` : ''}…`
            : `Elegir o arrastrar archivos de ${info.titulo}`}
        </span>
        <span className="text-slate-500 dark:text-slate-400">
          Ej.: <span className="font-mono-code">{info.ejemplo}</span>
        </span>
        <span className="text-[11px] text-slate-400 dark:text-slate-500">{info.formato}</span>
        <input
          type="file"
          multiple
          accept=".txt"
          className="sr-only"
          disabled={isUploading}
          aria-label={`Subir archivos de ${info.titulo}`}
          onChange={(e) => void alCambiarArchivo(e)}
        />
      </label>
    </div>
  );
};
