import type { ReactNode } from "react";
import { fmtFechaCorta } from "./formato";

export type DiasRango = 7 | 30 | 90;

const OPCIONES: { dias: DiasRango; etiqueta: string; etiquetaCorta: string }[] = [
  { dias: 7, etiqueta: "Últimos 7 días", etiquetaCorta: "7 días" },
  { dias: 30, etiqueta: "Últimos 30 días", etiquetaCorta: "30 días" },
  { dias: 90, etiqueta: "Últimos 90 días", etiquetaCorta: "90 días" },
];

/** Filtro compartido de ventana de fechas (el servidor valida hasta 93 días). */
export function FiltroRango({
  dias,
  onChange,
  rango,
  children,
}: {
  dias: DiasRango;
  onChange: (dias: DiasRango) => void;
  /** Rango efectivo calculado (`desde` y `hasta` en YYYY-MM-DD) para dar contexto. */
  rango?: { desde: string; hasta: string };
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Período
        </span>

        {/* En móvil compacto, un selector nativo evita desbordes horizontales. */}
        <select
          aria-label="Período de consulta"
          value={dias}
          onChange={(event) => onChange(Number(event.target.value) as DiasRango)}
          className="h-8 rounded-lg border bg-background px-2.5 text-xs font-medium text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:hidden"
        >
          {OPCIONES.map((opcion) => (
            <option key={opcion.dias} value={opcion.dias}>
              {opcion.etiqueta}
            </option>
          ))}
        </select>

        <div
          className="hidden rounded-lg border bg-background p-0.5 sm:inline-flex"
          role="group"
          aria-label="Rango de fechas"
        >
          {OPCIONES.map((opcion) => (
            <button
              key={opcion.dias}
              type="button"
              aria-pressed={dias === opcion.dias}
              onClick={() => onChange(opcion.dias)}
              className={`rounded-md px-3 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${
                dias === opcion.dias
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {opcion.etiquetaCorta}
            </button>
          ))}
        </div>

        {rango ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {fmtFechaCorta(rango.desde)} – {fmtFechaCorta(rango.hasta)}
          </span>
        ) : null}
      </div>
      {children ? (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      ) : null}
    </div>
  );
}
