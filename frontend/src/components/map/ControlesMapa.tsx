import React from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';

interface Props {
  onAcercar: () => void;
  onAlejar: () => void;
  onEncuadrar: () => void;
}

const boton =
  'flex h-10 w-10 items-center justify-center text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 ' +
  'focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ' +
  'dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white';

const grupo =
  'flex flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-lg ' +
  'dark:border-[var(--color-sidebar-border)] dark:bg-[var(--color-sidebar-background)]';

/**
 * Controles del mapa con el estilo de la app (reemplazan los +/− por defecto de Leaflet, blancos y
 * de 30 px): acercar/alejar de a un paso completo y volver a ver toda la ciudad. Capas y filtros
 * viven en el panel flotante Filtros (PanelFiltrosMapa). Botones de 40 px con rótulo para mouse,
 * toque y lector de pantalla.
 */
export const ControlesMapa: React.FC<Props> = ({ onAcercar, onAlejar, onEncuadrar }) => {
  return (
    <div data-panel-mapa className="absolute left-3 top-3 z-[1100] flex flex-col gap-2" role="toolbar" aria-label="Controles del mapa">
      <div className={`${grupo} divide-y divide-slate-200 dark:divide-[var(--color-sidebar-border)]`}>
        <button type="button" className={boton} onClick={onAcercar} title="Acercar (tecla +)" aria-label="Acercar">
          <Plus className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" className={boton} onClick={onAlejar} title="Alejar (tecla −)" aria-label="Alejar">
          <Minus className="h-5 w-5" aria-hidden />
        </button>
      </div>

      <div className={grupo}>
        <button type="button" className={boton} onClick={onEncuadrar} title="Ver toda la ciudad" aria-label="Ver toda la ciudad">
          <Maximize2 className="h-[18px] w-[18px]" aria-hidden />
        </button>
      </div>
    </div>
  );
};
