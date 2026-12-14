import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowDown01Icon, ArrowUp01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Card, CardContent } from "@/components/ui/card";
import { TooltipHint } from "@/components/TooltipHint";

export type SeveridadKpi = "ok" | "atencion" | "critico" | "neutro";

const TONO_SEVERIDAD: Record<SeveridadKpi, string> = {
  ok: "",
  neutro: "",
  atencion: "ring-amber-500/40",
  critico: "ring-destructive/50",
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
 * Tarjeta KPI de la Torre. Recibe el valor y el delta ya calculados por el
 * servidor; `null` se pinta como `—` (nunca `0`).
 */
export function TarjetaKpi({
  titulo,
  valor,
  delta,
  subtexto,
  severidad = "neutro",
  href,
  ayuda: textoAyuda,
}: {
  titulo: string;
  valor: ReactNode | null;
  delta?: DeltaKpi | null;
  subtexto?: ReactNode;
  severidad?: SeveridadKpi;
  href?: string;
  /** Detalle contextual en `TooltipHint`. */
  ayuda?: ReactNode;
}) {
  const contenido = (
    <Card className={cn("h-full transition-shadow", TONO_SEVERIDAD[severidad])}>
      <CardContent className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <span className="text-xs uppercase tracking-wide text-muted-foreground">
            {titulo}
          </span>
          {textoAyuda ? (
            <TooltipHint content={textoAyuda}>
              <span className="cursor-help text-muted-foreground">?</span>
            </TooltipHint>
          ) : null}
        </div>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-3xl font-semibold tabular-nums">
            {valor ?? "—"}
          </span>
          {delta ? (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 text-xs font-medium",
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
          <div className="text-xs text-muted-foreground">{subtexto}</div>
        ) : null}
      </CardContent>
    </Card>
  );

  if (!href) return contenido;

  return (
    <a
      href={href}
      className="block rounded-2xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {contenido}
    </a>
  );
}
