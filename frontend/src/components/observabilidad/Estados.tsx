import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  InformationCircleIcon,
  TriangleAlertIcon,
} from "@hugeicons/core-free-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { plural } from "./etiquetas";

export function ErrorBloque({
  titulo = "No se pudo cargar esta sección",
  mensaje,
  onReintentar,
}: {
  titulo?: string;
  mensaje: string;
  onReintentar: () => void;
}) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{titulo}</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-2">
        <span>{mensaje}</span>
        <Button type="button" variant="outline" size="sm" onClick={onReintentar}>
          Reintentar
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function CargandoBloque({ alto = "h-24" }: { alto?: string }) {
  return <Skeleton className={alto} />;
}

function esAvisoSinActividadNormal(aviso: string): boolean {
  const bajo = aviso.toLowerCase();
  return (
    bajo.includes("sin registros nuevos") &&
    bajo.includes("el etl funciona correctamente")
  );
}

/**
 * Muestra avisos operativos sin saturar la pantalla:
 * - Avisos críticos (ETL fallido o datos detenidos) siempre se muestran abiertos.
 * - Avisos meramente informativos (fuentes sin actividad reciente con ETL OK)
 *   se agrupan en un resumen compacto desplegable para no duplicar `BandaFrescura`.
 */
export function AvisosBloque({
  avisos,
}: {
  avisos: (string | null | undefined)[];
}) {
  const [mostrarInformativos, setMostrarInformativos] = useState(false);
  const unicos = Array.from(
    new Set(avisos.filter((a): a is string => Boolean(a && a.trim()))),
  );
  if (unicos.length === 0) return null;

  const criticos = unicos.filter((a) => !esAvisoSinActividadNormal(a));
  const informativos = unicos.filter((a) => esAvisoSinActividadNormal(a));

  return (
    <div className="flex flex-col gap-2">
      {criticos.length > 0 ? (
        <ul className="flex flex-col gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/5 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          {criticos.map((aviso) => (
            <li key={aviso} className="flex items-start gap-2">
              <HugeiconsIcon
                icon={TriangleAlertIcon}
                size={14}
                strokeWidth={2}
                aria-hidden
                className="mt-0.5 shrink-0"
              />
              <span>{aviso}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {informativos.length > 0 ? (
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <HugeiconsIcon
                icon={InformationCircleIcon}
                size={14}
                strokeWidth={2}
                aria-hidden
                className="shrink-0 text-amber-600 dark:text-amber-400"
              />
              <span>
                {plural(
                  informativos.length,
                  "fuente sin registros nuevos en origen",
                  "fuentes sin registros nuevos en origen",
                )}{" "}
                (la actualización automática funciona con normalidad).
              </span>
            </span>
            <button
              type="button"
              onClick={() => setMostrarInformativos((prev) => !prev)}
              aria-expanded={mostrarInformativos}
              className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {mostrarInformativos ? "Ocultar detalle" : "Ver detalle"}
              <HugeiconsIcon
                icon={mostrarInformativos ? ChevronUpIcon : ChevronDownIcon}
                size={13}
                strokeWidth={2}
                aria-hidden
              />
            </button>
          </div>
          {mostrarInformativos ? (
            <ul className="mt-2 flex flex-col gap-1 border-t border-border/70 pt-2">
              {informativos.map((aviso) => (
                <li key={aviso}>{aviso}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
