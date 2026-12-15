import { cn } from "cn";
import { TooltipHint } from "@/components/TooltipHint";

export interface PuntoSerie {
  etiqueta: string;
  valor: number;
  detalle?: string;
  /** Resalta visualmente barras con anomalías (p. ej. picos de error o fallos). */
  tono?: "primario" | "alerta" | "critico";
}

const COLOR_BARRA: Record<NonNullable<PuntoSerie["tono"]>, string> = {
  primario: "bg-primary/75 group-hover:bg-primary",
  alerta: "bg-amber-500/80 group-hover:bg-amber-500",
  critico: "bg-destructive/80 group-hover:bg-destructive",
};

/**
 * Gráfico liviano de barras con escala visual, referencia de máximos y
 * accesibilidad completa: cada barra es enfocable con teclado, muestra su
 * detalle en `TooltipHint` y expone una tabla `sr-only` equivalente.
 */
export function SerieBarras({
  puntos,
  ariaLabel,
  unidad = "",
  notaUnicoPunto,
}: {
  puntos: PuntoSerie[];
  ariaLabel: string;
  unidad?: string;
  /** Mensaje aclaratorio cuando solo existe un día registrado en la serie. */
  notaUnicoPunto?: string;
}) {
  if (puntos.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Sin datos registrados en el período seleccionado.
      </p>
    );
  }

  const maximoReal = Math.max(...puntos.map((p) => p.valor));
  const maximo = Math.max(1, maximoReal);
  const mitad = Math.round(maximo / 2);
  const esUnico = puntos.length === 1;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-stretch gap-3">
        <div
          className="flex h-32 w-12 shrink-0 flex-col justify-between text-right text-[11px] tabular-nums text-muted-foreground"
          aria-hidden
        >
          <span>{maximoReal.toLocaleString("es-PE")}</span>
          <span>{mitad.toLocaleString("es-PE")}</span>
          <span>0</span>
        </div>

        <div className="relative flex-1">
          <div
            className="pointer-events-none absolute inset-0 flex flex-col justify-between"
            aria-hidden
          >
            <div className="border-t border-dashed border-border/70" />
            <div className="border-t border-dashed border-border/50" />
            <div className="border-t border-border" />
          </div>

          <div
            className={cn(
              "relative flex h-32 items-end gap-1.5 px-1",
              esUnico && "justify-center",
            )}
            role="img"
            aria-label={ariaLabel}
          >
            {puntos.map((punto, indice) => {
              const alto =
                punto.valor === 0
                  ? 2
                  : Math.max(6, Math.round((punto.valor / maximo) * 100));
              const tono = punto.tono ?? "primario";
              const resumen = `${punto.etiqueta}: ${punto.valor.toLocaleString(
                "es-PE",
              )}${unidad}${punto.detalle ? ` · ${punto.detalle}` : ""}`;

              return (
                <TooltipHint
                  key={`${punto.etiqueta}-${indice}`}
                  content={resumen}
                  align="center"
                  render={
                    <button
                      type="button"
                      aria-label={resumen}
                      className={cn(
                        "group flex h-full cursor-pointer items-end rounded-t-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        esUnico ? "w-16" : "min-w-1.5 flex-1",
                      )}
                    />
                  }
                >
                  <span
                    className={cn(
                      "block w-full rounded-t-sm transition-colors",
                      punto.valor === 0
                        ? "bg-muted-foreground/25"
                        : COLOR_BARRA[tono],
                    )}
                    style={{ height: `${alto}%` }}
                  />
                </TooltipHint>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between pl-15 text-xs tabular-nums text-muted-foreground">
        <span>{puntos[0]?.etiqueta}</span>
        {esUnico ? (
          <span>
            {puntos[0]?.valor.toLocaleString("es-PE")}
            {unidad}
          </span>
        ) : (
          <span>{puntos[puntos.length - 1]?.etiqueta}</span>
        )}
      </div>

      {esUnico && notaUnicoPunto ? (
        <p className="pl-15 text-xs text-muted-foreground">{notaUnicoPunto}</p>
      ) : null}

      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">Valor</th>
          </tr>
        </thead>
        <tbody>
          {puntos.map((punto, indice) => (
            <tr key={`${punto.etiqueta}-${indice}`}>
              <td>{punto.etiqueta}</td>
              <td>
                {punto.valor.toLocaleString("es-PE")}
                {unidad}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
