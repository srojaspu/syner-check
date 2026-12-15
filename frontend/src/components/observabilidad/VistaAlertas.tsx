import { useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowRight02Icon,
  ArrowUp01Icon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { exportarExcelHojas } from "../../api/excel";
import {
  getObservabilidadAlertas,
  type AlertaItem,
} from "../../api/observabilidad";
import { useObservabilidadRecurso } from "../../hooks/useObservabilidadRecurso";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TooltipHint } from "@/components/TooltipHint";
import { AvisosBloque, CargandoBloque, ErrorBloque } from "./Estados";
import { plural, tituloRegla } from "./etiquetas";
import { fmtDuracion, fmtFechaHora, fmtNum } from "./formato";
import { resolverDestinoAlerta } from "./rutas";

type FiltroEstado = "abierta" | "resuelta" | "todas";

const SEVERIDAD: Record<string, { etiqueta: string; clase: string }> = {
  critica: {
    etiqueta: "Crítica",
    clase: "border-destructive/30 bg-destructive/10 text-destructive",
  },
  alta: {
    etiqueta: "Alta",
    clase:
      "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  },
  media: {
    etiqueta: "Media",
    clase: "border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  },
  baja: {
    etiqueta: "Baja",
    clase: "border-border bg-muted text-muted-foreground",
  },
};

const FILTROS: { valor: FiltroEstado; etiqueta: string }[] = [
  { valor: "todas", etiqueta: "Todas" },
  { valor: "abierta", etiqueta: "Activas" },
  { valor: "resuelta", etiqueta: "Resueltas" },
];

function infoSeveridad(severidad: string) {
  return (
    SEVERIDAD[severidad.toLowerCase()] ?? {
      etiqueta: severidad,
      clase: "border-border bg-muted text-muted-foreground",
    }
  );
}

function exportarFila(alerta: AlertaItem) {
  return {
    ID: alerta.id,
    Regla: tituloRegla(alerta.clave),
    Clave: alerta.clave,
    Proceso: alerta.proceso,
    Severidad: infoSeveridad(alerta.severidad).etiqueta,
    "Valor actual": alerta.valor_actual ?? "",
    Umbral: alerta.umbral ?? "",
    Mensaje: alerta.mensaje,
    "Acción recomendada": alerta.accion_sugerida ?? "",
    "Primera detección": alerta.primera ?? "",
    "Última detección": alerta.ultima ?? "",
    "Fecha de resolución": alerta.resuelta_en ?? "",
    "Tiempo de resolución (min)": alerta.mttr_min ?? "",
    Ocurrencias: alerta.veces,
    Estado: alerta.estado === "abierta" ? "Activa" : "Resuelta",
  };
}

export function VistaAlertas({
  onAuthFailure,
  tick,
  onVerFuentes,
}: {
  onAuthFailure: () => void;
  tick: number;
  onVerFuentes?: () => void;
}) {
  const [filtro, setFiltro] = useState<FiltroEstado>("todas");
  const [severidadFiltro, setSeveridadFiltro] = useState<string>("todas");
  const [procesoFiltro, setProcesoFiltro] = useState<string>("todos");

  const alertas = useObservabilidadRecurso(
    (signal) =>
      getObservabilidadAlertas({ estado: filtro, limit: 100 }, signal),
    [filtro, tick],
    onAuthFailure,
    "No se pudieron cargar las alertas.",
  );
  const datos = alertas.datos?.datos;

  const procesosDisponibles = useMemo(() => {
    const unicos = new Set<string>();
    for (const item of datos?.items ?? []) {
      if (item.proceso) unicos.add(item.proceso);
    }
    return Array.from(unicos).sort((a, b) => a.localeCompare(b));
  }, [datos]);

  const filtradas = useMemo(() => {
    return (datos?.items ?? []).filter((item) => {
      if (
        severidadFiltro !== "todas" &&
        item.severidad.toLowerCase() !== severidadFiltro
      ) {
        return false;
      }
      if (procesoFiltro !== "todos" && item.proceso !== procesoFiltro) {
        return false;
      }
      return true;
    });
  }, [datos, severidadFiltro, procesoFiltro]);

  const masRecurrente = useMemo(() => {
    if (filtradas.length === 0) return null;
    return filtradas.reduce((mejor, actual) =>
      actual.veces > mejor.veces ? actual : mejor,
    );
  }, [filtradas]);

  const abiertasEnVista = filtradas.filter(
    (item) => item.estado === "abierta",
  ).length;

  async function exportar() {
    try {
      await exportarExcelHojas(
        [
          {
            nombre: "Historial de alertas",
            filas: filtradas.map(exportarFila),
          },
        ],
        "observabilidad-alertas",
      );
    } catch {
      toast.error("No se pudo exportar el archivo Excel");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Estado
            </span>
            <div
              className="inline-flex rounded-lg border bg-background p-0.5"
              role="group"
              aria-label="Filtrar alertas por estado"
            >
              {FILTROS.map((opcion) => (
                <button
                  key={opcion.valor}
                  type="button"
                  aria-pressed={filtro === opcion.valor}
                  onClick={() => setFiltro(opcion.valor)}
                  className={`rounded-md px-3 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${
                    filtro === opcion.valor
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {opcion.etiqueta}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="filtro-severidad-alertas"
              className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
            >
              Severidad
            </label>
            <select
              id="filtro-severidad-alertas"
              value={severidadFiltro}
              onChange={(event) => setSeveridadFiltro(event.target.value)}
              className="h-8 rounded-lg border bg-background px-2.5 text-xs font-medium text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <option value="todas">Todas</option>
              <option value="critica">Crítica</option>
              <option value="alta">Alta</option>
              <option value="media">Media</option>
              <option value="baja">Baja</option>
            </select>
          </div>

          {procesosDisponibles.length > 1 ? (
            <div className="flex items-center gap-2">
              <label
                htmlFor="filtro-proceso-alertas"
                className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
              >
                Proceso
              </label>
              <select
                id="filtro-proceso-alertas"
                value={procesoFiltro}
                onChange={(event) => setProcesoFiltro(event.target.value)}
                className="h-8 rounded-lg border bg-background px-2.5 text-xs font-medium text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <option value="todos">Todos</option>
                {procesosDisponibles.map((proc) => (
                  <option key={proc} value={proc}>
                    {proc}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void exportar()}
          disabled={!datos}
        >
          Exportar Excel
        </Button>
      </div>

      <AvisosBloque avisos={alertas.datos?.avisos ?? []} />

      {alertas.error ? (
        <ErrorBloque
          titulo="Historial de alertas no disponible"
          mensaje={alertas.error}
          onReintentar={alertas.recargar}
        />
      ) : alertas.cargando && !datos ? (
        <CargandoBloque alto="h-32" />
      ) : datos ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Alertas activas (en vista)
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(abiertasEnVista)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Incidentes resueltos
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(datos.resumen_mttr.episodios_resueltos)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  <TooltipHint content="MTTR: tiempo medio transcurrido desde que se detecta una alerta hasta que se resuelve.">
                    <span>Tiempo medio de resolución</span>
                  </TooltipHint>
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {datos.resumen_mttr.mttr_prom_min === null
                    ? "—"
                    : fmtDuracion(datos.resumen_mttr.mttr_prom_min)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Alerta más recurrente
                </CardDescription>
                <CardTitle className="text-base leading-snug">
                  {masRecurrente
                    ? `${tituloRegla(masRecurrente.clave)} (${plural(
                        masRecurrente.veces,
                        "ciclo",
                        "ciclos",
                      )})`
                    : "—"}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Registro histórico de incidentes ({fmtNum(filtradas.length)})
              </CardTitle>
              <CardDescription>
                Seguimiento operativo y trazabilidad histórica de alertas para
                análisis de recurrencia.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {filtradas.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  No se encontraron alertas con los filtros seleccionados.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <Table>
                    <TableCaption className="sr-only">
                      Historial de alertas operativas
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">Severidad</TableHead>
                        <TableHead scope="col">Regla / Proceso</TableHead>
                        <TableHead scope="col">Detalle y acción</TableHead>
                        <TableHead scope="col">Valor / Umbral</TableHead>
                        <TableHead scope="col">Seguimiento</TableHead>
                        <TableHead scope="col" className="text-right">
                          Ciclos
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          Destino
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtradas.map((alerta) => {
                        const sev = infoSeveridad(alerta.severidad);
                        const destino = resolverDestinoAlerta(alerta);
                        return (
                          <TableRow key={alerta.id}>
                            <TableCell>
                              <Badge variant="outline" className={sev.clase}>
                                {sev.etiqueta}
                              </Badge>
                            </TableCell>
                            <TableCell className="max-w-[200px] whitespace-normal">
                              <div className="flex flex-col gap-0.5">
                                <span className="font-medium">
                                  {tituloRegla(alerta.clave)}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {alerta.proceso} ·{" "}
                                  {alerta.estado === "abierta"
                                    ? "Activa"
                                    : "Resuelta"}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="max-w-[320px] whitespace-normal">
                              <div>{alerta.mensaje}</div>
                              {alerta.accion_sugerida ? (
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                  Acción recomendada: {alerta.accion_sugerida}
                                </p>
                              ) : null}
                            </TableCell>
                            <TableCell className="max-w-[180px] whitespace-normal text-xs">
                              <div className="font-medium">
                                {alerta.valor_actual ?? "—"}
                              </div>
                              <div className="text-muted-foreground">
                                {alerta.umbral ?? ""}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs tabular-nums">
                              <div>Inicio: {fmtFechaHora(alerta.primera)}</div>
                              <div className="text-muted-foreground">
                                {alerta.resuelta_en
                                  ? `Resuelta: ${fmtFechaHora(alerta.resuelta_en)}`
                                  : "Resuelta: —"}
                                {alerta.mttr_min !== null
                                  ? ` · ${fmtDuracion(alerta.mttr_min)}`
                                  : ""}
                              </div>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {fmtNum(alerta.veces)}
                            </TableCell>
                            <TableCell className="text-right">
                              {destino.enfocarFuentes && onVerFuentes ? (
                                <button
                                  type="button"
                                  onClick={onVerFuentes}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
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
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                                >
                                  {destino.etiqueta}
                                  <HugeiconsIcon
                                    icon={ArrowRight02Icon}
                                    size={12}
                                    strokeWidth={2}
                                    aria-hidden
                                  />
                                </a>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
