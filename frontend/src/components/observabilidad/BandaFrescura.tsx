import { useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { TooltipHint } from "@/components/TooltipHint";
import type { FrescuraFuente } from "@/api/observabilidad";
import { descripcionFuente, nombreFuente, plural } from "./etiquetas";
import { fmtDuracion } from "./formato";

export type EstadoFrescura = FrescuraFuente["estado"];

const ETIQUETA: Record<EstadoFrescura, string> = {
  ok: "actualizado",
  atrasado: "desactualizado",
  sin_dato: "sin datos",
};

function esFalloEtl(fuente: FrescuraFuente): boolean {
  return (
    fuente.mart_estancado ||
    fuente.motivo === "etl_error" ||
    (fuente.etl_estado ?? "").toUpperCase() === "ERROR"
  );
}

function claseChip(fuente: FrescuraFuente): string {
  if (esFalloEtl(fuente)) {
    return "border border-destructive/30 bg-destructive/10 text-destructive";
  }
  if (fuente.estado === "ok") {
    return "border border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  }
  if (fuente.estado === "atrasado") {
    return "border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400";
  }
  return "border border-border bg-muted text-muted-foreground";
}

function clasePunto(fuente: FrescuraFuente): string {
  if (esFalloEtl(fuente)) return "bg-destructive";
  if (fuente.estado === "ok") return "bg-emerald-500";
  if (fuente.estado === "atrasado") return "bg-amber-500";
  return "bg-muted-foreground";
}

/** Explicación en lenguaje formal y claro del estado de una fuente. */
export function ayudaActualizacion(fuente: FrescuraFuente): string {
  const nombre = nombreFuente(fuente.fuente);
  const desc = descripcionFuente(fuente.fuente);
  const prefijo = desc ? `${nombre} (${fuente.fuente}) — ${desc} ` : `${nombre}: `;
  const limite = `límite esperado: ${fmtDuracion(fuente.umbral_min)}`;
  const etl = fuente.etl_estado ?? "N/D";

  if (fuente.mart_estancado) {
    const desde =
      fuente.mart_lag_min !== null
        ? ` desde hace ${fmtDuracion(fuente.mart_lag_min)}`
        : "";
    const ultimo =
      fuente.lag_min !== null
        ? ` Último dato registrado: hace ${fmtDuracion(fuente.lag_min)}.`
        : "";
    return `${prefijo}Los datos de observabilidad no se actualizan${desde} (proceso automático: ${etl}).${ultimo} La información mostrada puede estar desactualizada.`;
  }
  if (fuente.estado === "sin_dato" || fuente.lag_min === null) {
    return `${prefijo}Sin datos registrados (${limite}).`;
  }
  const edad = fmtDuracion(fuente.lag_min);
  if (
    fuente.motivo === "etl_error" ||
    (fuente.etl_estado ?? "").toUpperCase() === "ERROR"
  ) {
    return `${prefijo}El proceso automático de carga presentó un error; el último dato disponible es de hace ${edad} (${limite}).`;
  }
  if (fuente.motivo === "origen_sin_actividad") {
    return `${prefijo}Sin registros nuevos desde hace ${edad} (${limite}). El proceso automático funciona correctamente.`;
  }
  return `${prefijo}Actualizado; último registro hace ${edad} (${limite}; proceso automático: ${etl}).`;
}

/**
 * Banda superior de confianza: resume el estado de actualización de las fuentes
 * y distingue visualmente una falta de actividad en el origen frente a un fallo
 * del proceso automático (ETL).
 */
export function BandaFrescura({
  fuentes,
  cargando = false,
  resaltado = false,
}: {
  fuentes: FrescuraFuente[];
  cargando?: boolean;
  /** Resalta brevemente la banda cuando el usuario navega desde una alerta de fuentes. */
  resaltado?: boolean;
}) {
  const [abiertoMovil, setAbiertoMovil] = useState(false);

  const resumen = useMemo(() => {
    const actualizadas = fuentes.filter((f) => f.estado === "ok").length;
    const atrasadas = fuentes.filter((f) => f.estado === "atrasado").length;
    const conErrorEtl = fuentes.filter((f) => esFalloEtl(f)).length;
    const martEstancado = fuentes.find((f) => f.mart_estancado) ?? null;
    return { actualizadas, atrasadas, conErrorEtl, martEstancado };
  }, [fuentes]);

  if (cargando) {
    return (
      <div
        id="actualizacion-datos"
        className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-2.5"
        role="status"
        aria-busy="true"
      >
        <span className="text-xs text-muted-foreground">
          Verificando actualización de datos…
        </span>
      </div>
    );
  }

  return (
    <section
      id="actualizacion-datos"
      aria-label="Actualización de datos"
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border bg-card px-4 py-3 transition-shadow",
        resaltado && "ring-2 ring-amber-500/60",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Actualización de datos
          </span>
          {fuentes.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {resumen.actualizadas} de {fuentes.length} al día
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Sin fuentes</span>
          )}
          {resumen.martEstancado ? (
            <Badge
              variant="outline"
              className="border-destructive/40 bg-destructive/5 text-destructive"
            >
              Datos sin actualizar
              {resumen.martEstancado.mart_lag_min !== null
                ? ` hace ${fmtDuracion(resumen.martEstancado.mart_lag_min)}`
                : ""}
            </Badge>
          ) : resumen.conErrorEtl > 0 ? (
            <Badge
              variant="outline"
              className="border-destructive/40 bg-destructive/5 text-destructive"
            >
              {plural(resumen.conErrorEtl, "proceso con error", "procesos con error")}
            </Badge>
          ) : resumen.atrasadas > 0 ? (
            <Badge
              variant="outline"
              className="h-auto whitespace-normal border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400"
            >
              {plural(
                resumen.atrasadas,
                "fuente desactualizada",
                "fuentes desactualizadas",
              )}
              {" · proceso automático operativo"}
            </Badge>
          ) : fuentes.length > 0 ? (
            <Badge
              variant="outline"
              className="border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400"
            >
              Todas las fuentes al día
            </Badge>
          ) : null}
        </div>

        {fuentes.length > 0 ? (
          <button
            type="button"
            onClick={() => setAbiertoMovil((prev) => !prev)}
            aria-expanded={abiertoMovil}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
          >
            {abiertoMovil ? "Ocultar fuentes" : "Ver fuentes"}
            <HugeiconsIcon
              icon={abiertoMovil ? ChevronUpIcon : ChevronDownIcon}
              size={14}
              strokeWidth={2}
              aria-hidden
            />
          </button>
        ) : null}
      </div>

      {fuentes.length > 0 ? (
        <div
          className={cn(
            "flex-wrap items-center gap-1.5",
            abiertoMovil ? "flex" : "hidden md:flex",
          )}
        >
          {fuentes.map((fuente) => (
            <TooltipHint
              key={fuente.fuente}
              content={ayudaActualizacion(fuente)}
            >
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${claseChip(fuente)}`}
              >
                <span
                  aria-hidden
                  className={`size-1.5 rounded-full ${clasePunto(fuente)}`}
                />
                <span>
                  {nombreFuente(fuente.fuente)}: {ETIQUETA[fuente.estado]}
                </span>
              </span>
            </TooltipHint>
          ))}
        </div>
      ) : null}
    </section>
  );
}
