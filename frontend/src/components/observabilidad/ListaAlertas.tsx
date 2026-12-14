import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight02Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import type { AlertaItem } from "@/api/observabilidad";

const SEVERIDAD: Record<
  string,
  { etiqueta: string; clase: string }
> = {
  critica: {
    etiqueta: "CRÍTICA",
    clase: "bg-destructive/10 text-destructive",
  },
  alta: {
    etiqueta: "ALTA",
    clase: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  media: {
    etiqueta: "MEDIA",
    clase: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  },
  baja: {
    etiqueta: "BAJA",
    clase: "bg-muted text-muted-foreground",
  },
};

function severidadDe(clave: string) {
  return (
    SEVERIDAD[clave] ?? {
      etiqueta: clave.toUpperCase(),
      clase: "bg-muted text-muted-foreground",
    }
  );
}

/**
 * Alertas abiertas con su runbook. `accion_sugerida` y `ruta_ui` vienen del
 * servidor: la UI no reconstruye umbrales ni decide severidades.
 */
export function ListaAlertas({
  items,
  hrefHistorial,
}: {
  items: AlertaItem[];
  hrefHistorial?: string;
}) {
  if (items.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
        <HugeiconsIcon
          icon={CheckmarkCircle02Icon}
          size={18}
          strokeWidth={2}
          aria-hidden
        />
        Sin alertas abiertas — todos los procesos dentro de umbral.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">
          Alertas abiertas ({items.length})
        </h2>
        {hrefHistorial ? (
          <a
            href={hrefHistorial}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Ver historial
            <HugeiconsIcon
              icon={ArrowRight02Icon}
              size={12}
              strokeWidth={2}
              aria-hidden
            />
          </a>
        ) : null}
      </div>
      <ul className="flex flex-col divide-y rounded-xl border">
        {items.map((alerta) => {
          const severidad = severidadDe(alerta.severidad);
          return (
            <li key={alerta.id} className="flex flex-col gap-1 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tracking-wide ${severidad.clase}`}
                >
                  {severidad.etiqueta}
                </span>
                <span className="text-sm font-medium">{alerta.mensaje}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {alerta.valor_actual ? (
                  <span>Valor: {alerta.valor_actual}</span>
                ) : null}
                {alerta.umbral ? <span>Umbral: {alerta.umbral}</span> : null}
                {alerta.veces > 1 ? <span>Repetida ×{alerta.veces}</span> : null}
              </div>
              {alerta.accion_sugerida ? (
                <p className="text-xs text-muted-foreground">
                  Acción: {alerta.accion_sugerida}
                </p>
              ) : null}
              {alerta.ruta_ui ? (
                <a
                  href={alerta.ruta_ui}
                  className="inline-flex w-fit items-center gap-1 text-xs font-medium text-foreground underline-offset-4 hover:underline"
                >
                  Investigar
                  <HugeiconsIcon
                    icon={ArrowRight02Icon}
                    size={12}
                    strokeWidth={2}
                    aria-hidden
                  />
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
