import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  ArrowRight02Icon,
  ArrowUp01Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Card, CardContent } from "@/components/ui/card";
import { TooltipHint } from "@/components/TooltipHint";

export type SeveridadKpi = "ok" | "atencion" | "critico" | "neutro";

const TONO_SEVERIDAD: Record<SeveridadKpi, string> = {
  ok: "border-emerald-500/25",
  neutro: "",
  atencion: "border-amber-500/45",
  critico: "border-destructive/55",
};

const PUNTO_SEVERIDAD: Record<SeveridadKpi, string> = {
  ok: "bg-emerald-500",
  neutro: "bg-muted-foreground/40",
  atencion: "bg-amber-500",
  critico: "bg-destructive",
};

export interface DeltaKpi {
  texto: string;
  tono: "positivo" | "negativo" | "neutro";
}

const TONO_DELTA = {
  positivo: "text-emerald-700 dark:text-emerald-400",
  negativo: "text-destructive",
  neutro: "text-muted-foreground",
} as const;

/**
 * Tarjeta KPI del Resumen General. Recibe el valor y el delta ya calculados
 * por el servidor; `null` se pinta como `—` (nunca `0`).
 */
export function TarjetaKpi({
  titulo,
  valor,
  delta,
  subtexto,
  severidad = "neutro",
  href,
  etiquetaEnlace = "Ver detalle",
  ayuda: textoAyuda,
}: {
  titulo: string;
  valor: ReactNode | null;
  delta?: DeltaKpi | null;
  subtexto?: ReactNode;
  severidad?: SeveridadKpi;
  href?: string;
  etiquetaEnlace?: string;
  /** Detalle contextual en `TooltipHint`. */
  ayuda?: ReactNode;
}) {
  const contenido = (
    <Card
      className={cn(
        "h-full transition-colors",
        TONO_SEVERIDAD[severidad],
        href && "group-hover:border-foreground/30 group-hover:bg-accent/30",
      )}
    >
      <CardContent className="flex h-full flex-col justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  PUNTO_SEVERIDAD[severidad],
                )}
              />
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {titulo}
              </span>
            </div>
            {textoAyuda ? (
              <TooltipHint content={textoAyuda} align="end">
                <span
                  className="inline-flex cursor-help items-center text-muted-foreground/80 hover:text-foreground"
                  aria-label={`Información sobre ${titulo}`}
                >
                  <HugeiconsIcon
                    icon={InformationCircleIcon}
                    size={15}
                    strokeWidth={2}
                    aria-hidden
                  />
                </span>
              </TooltipHint>
            ) : null}
          </div>

          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
              {valor ?? "—"}
            </span>
            {delta ? (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums",
                  TONO_DELTA[delta.tono],
                )}
              >
                {delta.tono === "negativo" ? (
                  <HugeiconsIcon
                    icon={ArrowDown01Icon}
                    size={12}
                    strokeWidth={2}
                    aria-hidden
                  />
                ) : delta.tono === "positivo" ? (
                  <HugeiconsIcon
                    icon={ArrowUp01Icon}
                    size={12}
                    strokeWidth={2}
                    aria-hidden
                  />
                ) : null}
                {delta.texto}
              </span>
            ) : null}
          </div>

          {subtexto ? (
            <div className="text-xs leading-relaxed text-muted-foreground">
              {subtexto}
            </div>
          ) : null}
        </div>

        {href ? (
          <div className="flex items-center gap-1 border-t border-border/60 pt-2 text-xs font-medium text-muted-foreground group-hover:text-foreground">
            <span>{etiquetaEnlace}</span>
            <HugeiconsIcon
              icon={ArrowRight02Icon}
              size={12}
              strokeWidth={2}
              aria-hidden
              className="transition-transform group-hover:translate-x-0.5"
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );

  if (!href) return contenido;

  return (
    <a
      href={href}
      className="group block h-full rounded-2xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {contenido}
    </a>
  );
}
