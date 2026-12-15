import { useMemo } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowRight02Icon,
  ArrowUp01Icon,
  CheckmarkCircle02Icon,
} from "@hugeicons/core-free-icons";
import type { AlertaItem } from "@/api/observabilidad";
import { ordenarAlertasPorSeveridad, plural, tituloRegla } from "./etiquetas";
import { resolverDestinoAlerta } from "./rutas";

const SEVERIDAD: Record<
  string,
  { etiqueta: string; clase: string; punto: string }
> = {
  critica: {
    etiqueta: "Crítica",
    clase: "border border-destructive/30 bg-destructive/10 text-destructive",
    punto: "bg-destructive",
  },
  alta: {
    etiqueta: "Alta",
    clase:
      "border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    punto: "bg-amber-500",
  },
  media: {
    etiqueta: "Media",
    clase:
      "border border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300",
    punto: "bg-sky-500",
  },
  baja: {
    etiqueta: "Baja",
    clase: "border border-border bg-muted text-muted-foreground",
    punto: "bg-muted-foreground",
  },
};

function severidadDe(clave: string) {
  return (
    SEVERIDAD[clave.toLowerCase()] ?? {
      etiqueta: clave,
      clase: "border border-border bg-muted text-muted-foreground",
      punto: "bg-muted-foreground",
    }
  );
}

/**
 * Alertas abiertas ordenadas por severidad con acción recomendada y enlace
 * verificado hacia la vista donde corresponde investigar.
 */
export function ListaAlertas({
  items,
  hrefHistorial,
  onVerFuentes,
}: {
  items: AlertaItem[];
  hrefHistorial?: string;
  /** Callback para enfocar la banda de actualización de datos en alertas de fuentes. */
  onVerFuentes?: () => void;
}) {
  const ordenadas = useMemo(() => ordenarAlertasPorSeveridad(items), [items]);

  if (ordenadas.length === 0) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3.5 text-sm text-emerald-700 dark:text-emerald-400">
        <HugeiconsIcon
          icon={CheckmarkCircle02Icon}
          size={18}
          strokeWidth={2}
          aria-hidden
        />
        Sin alertas activas: todos los procesos operan dentro de los umbrales
        esperados.
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Alertas activas">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">
            Alertas activas ({ordenadas.length})
          </h2>
          <span className="text-xs text-muted-foreground">
            Ordenadas por prioridad
          </span>
        </div>
        {hrefHistorial ? (
          <a
            href={hrefHistorial}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Ver historial completo
            <HugeiconsIcon
              icon={ArrowRight02Icon}
              size={12}
              strokeWidth={2}
              aria-hidden
            />
          </a>
        ) : null}
      </div>

      <ul className="flex flex-col divide-y rounded-xl border bg-card">
        {ordenadas.map((alerta) => {
          const severidad = severidadDe(alerta.severidad);
          const destino = resolverDestinoAlerta(alerta);
          return (
            <li
              key={alerta.id}
              className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${severidad.clase}`}
                  >
                    <span
                      aria-hidden
                      className={`size-1.5 rounded-full ${severidad.punto}`}
                    />
                    {severidad.etiqueta}
                  </span>
                  <span className="text-sm font-semibold text-foreground">
                    {tituloRegla(alerta.clave)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    · {alerta.proceso}
                  </span>
                </div>

                <p className="text-sm text-foreground/90">{alerta.mensaje}</p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {alerta.valor_actual ? (
                    <span>
                      <strong className="font-medium text-foreground">
                        Valor actual:
                      </strong>{" "}
                      {alerta.valor_actual}
                    </span>
                  ) : null}
                  {alerta.umbral ? (
                    <span>
                      <strong className="font-medium text-foreground">
                        Umbral:
                      </strong>{" "}
                      {alerta.umbral}
                    </span>
                  ) : null}
                  {alerta.veces > 1 ? (
                    <span>
                      Detectada en {plural(alerta.veces, "ciclo", "ciclos")}
                    </span>
                  ) : null}
                </div>

                {alerta.accion_sugerida ? (
                  <p className="rounded-lg bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
                    <strong className="font-medium text-foreground">
                      Acción recomendada:
                    </strong>{" "}
                    {alerta.accion_sugerida}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center sm:pt-0.5">
                {destino.enfocarFuentes && onVerFuentes ? (
                  <button
                    type="button"
                    onClick={onVerFuentes}
                    className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {destino.etiqueta}
                    <HugeiconsIcon
                      icon={ArrowUp01Icon}
                      size={12}
                      strokeWidth={2}
                      aria-hidden
                    />
                  </button>
                ) : destino.href ? (
                  <a
                    href={destino.href}
                    className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {destino.etiqueta}
                    <HugeiconsIcon
                      icon={ArrowRight02Icon}
                      size={12}
                      strokeWidth={2}
                      aria-hidden
                    />
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
