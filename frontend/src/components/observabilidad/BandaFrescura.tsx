import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { TooltipHint } from "@/components/TooltipHint";
import type { FrescuraFuente } from "@/api/observabilidad";

export type EstadoFrescura = FrescuraFuente["estado"];

const TONO: Record<EstadoFrescura, string> = {
  ok: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  atrasado: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  sin_dato: "bg-muted text-muted-foreground",
};

const PUNTO: Record<EstadoFrescura, string> = {
  ok: "bg-emerald-500",
  atrasado: "bg-amber-500",
  sin_dato: "bg-muted-foreground",
};

const ETIQUETA: Record<EstadoFrescura, string> = {
  ok: "al día",
  atrasado: "atrasado",
  sin_dato: "sin dato",
};

function ayuda(fuente: FrescuraFuente): string {
  const edad =
    fuente.lag_min === null
      ? "sin dato de antigüedad"
      : `hace ${fuente.lag_min} min`;
  const motivo =
    fuente.motivo === "etl_error"
      ? " · el ETL falló"
      : fuente.motivo === "origen_sin_actividad"
        ? " · sin actividad en el origen"
        : "";
  const mart =
    fuente.mart_estancado && fuente.mart_lag_min !== null
      ? ` · mart sin refrescar hace ${fuente.mart_lag_min} min`
      : "";
  return `${fuente.fuente}: ${edad} · umbral ${fuente.umbral_min} min · ETL ${
    fuente.etl_estado ?? "N/D"
  }${motivo}${mart}`;
}

/**
 * Banda superior de confianza: estado de cada fuente + salud del ETL.
 *
 * Presentacional: el estado llega decidido por el servidor; aquí solo se
 * pinta texto + color (el estado nunca depende solo del color) y el detalle
 * en `TooltipHint` (nunca `title` nativo).
 */
export function BandaFrescura({
  fuentes,
  cargando = false,
}: {
  fuentes: FrescuraFuente[];
  cargando?: boolean;
}) {
  const atrasadas = useMemo(
    () => fuentes.filter((f) => f.estado === "atrasado").length,
    [fuentes],
  );

  if (cargando) {
    return (
      <div
        className="flex flex-wrap items-center gap-2"
        role="status"
        aria-busy="true"
      >
        <span className="text-xs text-muted-foreground">
          Verificando frescura de datos…
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs uppercase tracking-wide text-muted-foreground">
        Frescura
      </span>
      {fuentes.map((fuente) => (
        <TooltipHint key={fuente.fuente} content={ayuda(fuente)}>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${TONO[fuente.estado]}`}
          >
            <span
              aria-hidden
              className={`size-1.5 rounded-full ${PUNTO[fuente.estado]}`}
            />
            {fuente.fuente}: {ETIQUETA[fuente.estado]}
          </span>
        </TooltipHint>
      ))}
      {fuentes.length === 0 ? (
        <span className="text-xs text-muted-foreground">Sin fuentes</span>
      ) : null}
      {atrasadas > 0 ? (
        <Badge variant="outline" className="text-amber-700 dark:text-amber-400">
          {atrasadas} fuente{atrasadas === 1 ? "" : "s"} con dato atrasado
        </Badge>
      ) : null}
    </div>
  );
}
