import { useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowRight02Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { formatMoney } from "../../api/format";
import { exportarExcelHojas } from "../../api/excel";
import {
  getObservabilidadFeDiagnostico,
  getObservabilidadFeEmbudo,
  getObservabilidadFeIncidencias,
  getObservabilidadFeIncidenciaDocumentos,
  getObservabilidadFeSerie,
  type BloqueoFeItem,
  type IncidenciaFeDocumentosDatos,
  type IncidenciaFeItem,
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
import { FiltroRango, type DiasRango } from "./FiltroRango";
import { SerieBarras } from "./SerieBarras";
import { plural } from "./etiquetas";
import {
  fmtDuracion,
  fmtFechaCorta,
  fmtFechaHora,
  fmtMs,
  fmtNum,
  fmtPct,
  fmtSegundos,
  rangoDeDias,
} from "./formato";
import { enlaceIntelisisUfePeriodo, hrefIntelisisUfe } from "./rutas";

function colorSegmentoEmbudo(
  estado: string | null,
  procesamiento: string | null,
): string {
  const texto = `${estado ?? ""} ${procesamiento ?? ""}`.toLowerCase();
  if (texto.includes("incidencia") || texto.includes("excepci")) {
    return "bg-destructive/80";
  }
  if (texto.includes("observaci")) {
    return "bg-sky-500/80";
  }
  if (texto.includes("aceptado") || texto.includes("aprobado")) {
    return "bg-emerald-500/80";
  }
  return "bg-amber-500/75";
}

function etiquetaSegmentoEmbudo(
  estado: string | null,
  procesamiento: string | null,
): string {
  const est = (estado ?? "").trim();
  const proc = (procesamiento ?? "").trim();
  if (!est && !proc) return "Sin estado";
  if (!proc || est.toLowerCase() === proc.toLowerCase()) return est || proc;
  return `${est} · ${proc}`;
}

const TIPOS_COMPROBANTE: Record<string, string> = {
  "01": "Factura",
  "03": "Boleta de venta",
  "07": "Nota de crédito",
  "08": "Nota de débito",
  "09": "Guía de remisión",
  "20": "Comprobante de retención",
  "40": "Comprobante de percepción",
};

function etiquetaTipoComprobante(tipo: string | null): string {
  const clave = (tipo ?? "").trim();
  if (!clave) return "—";
  return TIPOS_COMPROBANTE[clave] ?? clave;
}

function TablaBloqueos({
  titulo,
  descripcion,
  items,
  vacio,
  urgente = false,
}: {
  titulo: string;
  descripcion: string;
  items: BloqueoFeItem[];
  vacio: string;
  urgente?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{titulo}</h3>
        <span className="text-xs text-muted-foreground">{descripcion}</span>
      </div>
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
          {vacio}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableCaption className="sr-only">{titulo}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Documento</TableHead>
                <TableHead scope="col">Sucursal</TableHead>
                <TableHead scope="col">Etapa</TableHead>
                <TableHead scope="col">Inicio del proceso</TableHead>
                <TableHead scope="col">Tiempo retenido</TableHead>
                <TableHead scope="col" className="text-right">
                  Trazabilidad
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const href = hrefIntelisisUfe({
                  documento: item.documento,
                  idVenta: item.id_venta,
                });
                return (
                  <TableRow key={item.log_id}>
                    <TableCell className="font-medium tabular-nums">
                      {item.documento ?? (item.id_venta ? `ID #${item.id_venta}` : "—")}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {item.sucursal ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={
                          urgente
                            ? "border-destructive/35 bg-destructive/10 text-destructive"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                        }
                      >
                        {item.etapa ?? "Sin etapa"}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {fmtFechaHora(item.fecha_inicio)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <TooltipHint
                        content={`${fmtNum(item.min_en_proceso)} minutos transcurridos`}
                      >
                        <span>{fmtDuracion(item.min_en_proceso)}</span>
                      </TooltipHint>
                    </TableCell>
                    <TableCell className="text-right">
                      {href ? (
                        <a
                          href={href}
                          className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          Ver en Intelisis UFE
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
    </div>
  );
}

export function VistaFe({
  onAuthFailure,
  tick,
}: {
  onAuthFailure: () => void;
  tick: number;
}) {
  const [dias, setDias] = useState<DiasRango>(7);
  const [orden, setOrden] = useState<"importe" | "casos">("importe");
  const [detalleIncidencia, setDetalleIncidencia] =
    useState<IncidenciaFeItem | null>(null);
  const [detalleAbierto, setDetalleAbierto] = useState(false);
  const [detalleCargando, setDetalleCargando] = useState(false);
  const [detalleDatos, setDetalleDatos] =
    useState<IncidenciaFeDocumentosDatos | null>(null);
  const detalleSolicitud = useRef(0);
  const rango = useMemo(() => rangoDeDias(dias), [dias]);

  async function abrirDetalleIncidencia(item: IncidenciaFeItem) {
    if (!item.firma_hash) {
      toast.error("La incidencia no tiene identificador para consultar su detalle.");
      return;
    }
    const solicitud = detalleSolicitud.current + 1;
    detalleSolicitud.current = solicitud;
    setDetalleIncidencia(item);
    setDetalleDatos(null);
    setDetalleCargando(true);
    setDetalleAbierto(true);
    try {
      const res = await getObservabilidadFeIncidenciaDocumentos(
        item.firma_hash,
        rango,
      );
      if (detalleSolicitud.current === solicitud) {
        setDetalleDatos(res.datos ?? null);
      }
    } catch {
      if (detalleSolicitud.current === solicitud) {
        toast.error("No se pudo cargar el detalle de comprobantes.");
        setDetalleDatos(null);
      }
    } finally {
      if (detalleSolicitud.current === solicitud) {
        setDetalleCargando(false);
      }
    }
  }

  const serie = useObservabilidadRecurso(
    (signal) => getObservabilidadFeSerie(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudo cargar la serie del generador.",
  );
  const embudo = useObservabilidadRecurso(
    (signal) => getObservabilidadFeEmbudo(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudo cargar el embudo del portal.",
  );
  const incidencias = useObservabilidadRecurso(
    (signal) =>
      getObservabilidadFeIncidencias({ ...rango, limit: 20, orden }, signal),
    [rango.desde, rango.hasta, orden, tick],
    onAuthFailure,
    "No se pudieron cargar las incidencias.",
  );
  const diagnostico = useObservabilidadRecurso(
    (signal) => getObservabilidadFeDiagnostico(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudo cargar el diagnóstico del generador.",
  );

  const datosSerie = serie.datos?.datos;
  const datosEmbudo = embudo.datos?.datos;
  const datosIncidencias = incidencias.datos?.datos;
  const datosDiag = diagnostico.datos?.datos;
  const avisos = [
    ...(serie.datos?.avisos ?? []),
    ...(embudo.datos?.avisos ?? []),
    ...(incidencias.datos?.avisos ?? []),
    ...(diagnostico.datos?.avisos ?? []),
  ];

  // Toma el último día disponible con percentiles (no el más antiguo).
  const ultimoP50 = useMemo(() => {
    const puntos = datosSerie?.puntos ?? [];
    for (let i = puntos.length - 1; i >= 0; i -= 1) {
      if (puntos[i].ms_p50 !== null) return puntos[i];
    }
    return null;
  }, [datosSerie]);

  const ultimoP95 = useMemo(() => {
    const puntos = datosSerie?.puntos ?? [];
    for (let i = puntos.length - 1; i >= 0; i -= 1) {
      if (puntos[i].ms_p95 !== null) return puntos[i];
    }
    return null;
  }, [datosSerie]);

  const totalEjecuciones = useMemo(
    () => (datosSerie?.puntos ?? []).reduce((s, p) => s + p.ejecuciones, 0),
    [datosSerie],
  );
  const totalErrores = useMemo(
    () => (datosSerie?.puntos ?? []).reduce((s, p) => s + p.errores, 0),
    [datosSerie],
  );

  const enlaceUfePeriodo = useMemo(
    () => enlaceIntelisisUfePeriodo(rango.desde, rango.hasta),
    [rango.desde, rango.hasta],
  );

  async function exportar() {
    try {
      const filas = (datosIncidencias?.items ?? []).map((item) => ({
        Motivo: item.firma ?? "",
        Estado: item.estado ?? "",
        Casos: item.casos,
        "Monto S/": item.importe,
        "% del riesgo": item.pct_importe ?? "",
        "Primera detección": item.primera ?? "",
        "Última detección": item.ultima ?? "",
      }));
      await exportarExcelHojas(
        [{ nombre: "Incidencias FE", filas }],
        "observabilidad-fe",
      );
    } catch {
      toast.error("No se pudo exportar el archivo Excel");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <FiltroRango dias={dias} onChange={setDias} rango={rango}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            Ordenar incidencias:
          </span>
          <Button
            type="button"
            size="sm"
            variant={orden === "importe" ? "default" : "outline"}
            onClick={() => setOrden("importe")}
          >
            Monto en riesgo
          </Button>
          <Button
            type="button"
            size="sm"
            variant={orden === "casos" ? "default" : "outline"}
            onClick={() => setOrden("casos")}
          >
            Cantidad de casos
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void exportar()}
            disabled={!datosIncidencias}
          >
            Exportar Excel
          </Button>
        </div>
      </FiltroRango>

      <AvisosBloque avisos={avisos} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            1. Generador de comprobantes (Intelisis)
          </CardTitle>
          <CardDescription>
            Volumen diario de emisiones, tiempos de procesamiento, reenvíos y
            procesos retenidos en el generador interno.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {serie.error ? (
            <ErrorBloque
              titulo="Serie del generador no disponible"
              mensaje={serie.error}
              onReintentar={serie.recargar}
            />
          ) : serie.cargando && !datosSerie ? (
            <CargandoBloque alto="h-32" />
          ) : datosSerie ? (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border px-3.5 py-2.5">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Emisiones del período
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {fmtNum(totalEjecuciones)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {datosSerie.comparativa.ejecuciones_delta_pct === null
                      ? "Sin período previo comparable"
                      : `${
                          datosSerie.comparativa.ejecuciones_delta_pct > 0
                            ? "+"
                            : ""
                        }${fmtPct(
                          datosSerie.comparativa.ejecuciones_delta_pct,
                        )} frente al período anterior`}
                  </p>
                </div>

                <div
                  className={`rounded-xl border px-3.5 py-2.5 ${
                    totalErrores > 0 ? "border-destructive/40 bg-destructive/5" : ""
                  }`}
                >
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Errores del generador
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {fmtNum(totalErrores)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Variación:{" "}
                    {datosSerie.comparativa.errores_delta === null
                      ? "—"
                      : `${datosSerie.comparativa.errores_delta > 0 ? "+" : ""}${
                          datosSerie.comparativa.errores_delta
                        } frente al período anterior`}
                  </p>
                </div>

                <div className="rounded-xl border px-3.5 py-2.5">
                  <div className="flex items-center gap-1">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Tiempo típico (p50)
                    </p>
                    <TooltipHint content="Mediana de duración: la mitad de las emisiones se completan en este tiempo o menos.">
                      <span className="cursor-help text-muted-foreground">
                        <HugeiconsIcon
                          icon={InformationCircleIcon}
                          size={13}
                          strokeWidth={2}
                          aria-hidden
                        />
                      </span>
                    </TooltipHint>
                  </div>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {fmtMs(ultimoP50?.ms_p50)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {ultimoP50
                      ? `Último día con medición (${fmtFechaCorta(ultimoP50.dia)})`
                      : "Sin medición de latencia"}
                  </p>
                </div>

                <div className="rounded-xl border px-3.5 py-2.5">
                  <div className="flex items-center gap-1">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Percentil 95 (p95)
                    </p>
                    <TooltipHint content="El 95% de las emisiones finalizan por debajo de este tiempo; útil para detectar lentitud en picos.">
                      <span className="cursor-help text-muted-foreground">
                        <HugeiconsIcon
                          icon={InformationCircleIcon}
                          size={13}
                          strokeWidth={2}
                          aria-hidden
                        />
                      </span>
                    </TooltipHint>
                  </div>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {fmtMs(ultimoP95?.ms_p95)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {datosSerie.comparativa.ms_p95_delta_pct === null
                      ? "Sin período previo comparable"
                      : `${
                          datosSerie.comparativa.ms_p95_delta_pct > 0 ? "+" : ""
                        }${fmtPct(
                          datosSerie.comparativa.ms_p95_delta_pct,
                        )} frente al período anterior`}
                  </p>
                </div>
              </div>

              <SerieBarras
                ariaLabel="Emisiones diarias del generador de facturación electrónica"
                unidad=" emisiones"
                puntos={datosSerie.puntos.map((p) => ({
                  etiqueta: fmtFechaCorta(p.dia),
                  valor: p.ejecuciones,
                  detalle:
                    p.errores > 0
                      ? `${plural(p.errores, "error", "errores")}`
                      : "Sin errores",
                  tono: p.errores > 0 ? "critico" : "primario",
                }))}
              />
            </div>
          ) : null}

          {diagnostico.error ? (
            <ErrorBloque
              titulo="Diagnóstico del generador no disponible"
              mensaje={diagnostico.error}
              onReintentar={diagnostico.recargar}
            />
          ) : diagnostico.cargando && !datosDiag ? (
            <CargandoBloque alto="h-32" />
          ) : datosDiag ? (
            <div className="flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/30 px-4 py-3">
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-sm font-semibold">
                    Cola de reenvíos automáticos
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {plural(datosDiag.reenvios.total, "reenvío", "reenvíos")} ·{" "}
                    {fmtNum(datosDiag.reenvios.ok)} exitosos ·{" "}
                    {fmtNum(datosDiag.reenvios.revision_manual)} en revisión
                    manual ({fmtPct(datosDiag.reenvios.pct_revision)}) · tiempo
                    promedio:{" "}
                    {fmtSegundos(datosDiag.reenvios.seg_prom)}
                  </p>
                </div>
                {datosDiag.reenvios.revision_manual > 0 ? (
                  <Badge
                    variant="outline"
                    className="border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  >
                    Requiere revisión manual
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  >
                    Cola estable
                  </Badge>
                )}
              </div>

              <div className="flex flex-col gap-5">
                <TablaBloqueos
                  titulo={`Procesos retenidos recientes (${datosDiag.bloqueos.recientes.length})`}
                  descripcion="Comprobantes en estado PROCESANDO iniciados en las últimas 24 horas."
                  items={datosDiag.bloqueos.recientes}
                  vacio="No se registran procesos retenidos en las últimas 24 horas."
                  urgente
                />
                <TablaBloqueos
                  titulo={`Procesos retenidos históricos (${datosDiag.bloqueos.zombis_historicos.length})`}
                  descripcion="Registros con más de 24 horas sin cierre en la bitácora del generador."
                  items={datosDiag.bloqueos.zombis_historicos}
                  vacio="No se registran procesos retenidos históricos."
                />
              </div>

              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">
                  Errores técnicos del generador
                </h3>
                {datosDiag.errores_generador.length === 0 ? (
                  <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                    No se registraron errores técnicos del generador en el
                    período seleccionado.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border">
                    <Table>
                      <TableCaption className="sr-only">
                        Errores técnicos del generador
                      </TableCaption>
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">Código</TableHead>
                          <TableHead scope="col">Procedimiento</TableHead>
                          <TableHead scope="col">Etapa</TableHead>
                          <TableHead scope="col">Sucursal</TableHead>
                          <TableHead scope="col">Casos</TableHead>
                          <TableHead scope="col">Última ocurrencia</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {datosDiag.errores_generador.map((error, indice) => (
                          <TableRow key={`${error.error_numero}-${indice}`}>
                            <TableCell className="font-medium tabular-nums">
                              {error.error_numero}
                            </TableCell>
                            <TableCell>
                              {error.error_procedimiento ?? "—"}
                            </TableCell>
                            <TableCell>{error.etapa ?? "—"}</TableCell>
                            <TableCell className="tabular-nums">
                              {error.sucursal ?? "—"}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {fmtNum(error.casos)}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {fmtFechaHora(error.ultimo)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">
                2. Portal Carvajal — comprobantes activos
              </CardTitle>
              <CardDescription>
                Distribución de estados en el portal OSE y principales motivos
                de incidencia con impacto económico.
              </CardDescription>
            </div>
            {enlaceUfePeriodo.href ? (
              <TooltipHint
                content={
                  enlaceUfePeriodo.acotado
                    ? `Intelisis UFE admite hasta 31 días: se abrirá del ${fmtFechaCorta(
                        enlaceUfePeriodo.desdeEfectivo,
                      )} al ${fmtFechaCorta(enlaceUfePeriodo.hastaEfectivo)}.`
                    : `Abrir Intelisis UFE del ${fmtFechaCorta(
                        enlaceUfePeriodo.desdeEfectivo,
                      )} al ${fmtFechaCorta(enlaceUfePeriodo.hastaEfectivo)}.`
                }
                align="end"
              >
                <a
                  href={enlaceUfePeriodo.href}
                  className="inline-flex items-center gap-1 rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  Consultar período en Intelisis UFE
                  {enlaceUfePeriodo.acotado ? " (últimos 31 días)" : ""}
                  <HugeiconsIcon
                    icon={ArrowRight02Icon}
                    size={12}
                    strokeWidth={2}
                    aria-hidden
                  />
                </a>
              </TooltipHint>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {embudo.error ? (
            <ErrorBloque
              titulo="Distribución del portal no disponible"
              mensaje={embudo.error}
              onReintentar={embudo.recargar}
            />
          ) : embudo.cargando && !datosEmbudo ? (
            <CargandoBloque alto="h-32" />
          ) : datosEmbudo ? (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border px-3.5 py-2.5">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Comprobantes evaluados
                  </p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {fmtNum(datosEmbudo.total)}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-500/25 px-3.5 py-2.5">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Tasa de aceptación
                  </p>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {fmtPct(datosEmbudo.tasa_aceptacion_pct)}
                  </p>
                </div>
                <div
                  className={`rounded-xl border px-3.5 py-2.5 ${
                    datosEmbudo.importe_riesgo > 0
                      ? "border-destructive/35 bg-destructive/5"
                      : ""
                  }`}
                >
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Monto en riesgo
                  </p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {formatMoney(datosEmbudo.importe_riesgo, "PEN")}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                {datosEmbudo.segmentos.map((segmento, indice) => (
                  <div
                    key={`${segmento.estado}-${segmento.procesamiento}-${indice}`}
                    className="flex flex-col gap-1"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium">
                        {etiquetaSegmentoEmbudo(
                          segmento.estado,
                          segmento.procesamiento,
                        )}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        <strong className="font-medium text-foreground">
                          {fmtPct(segmento.pct)}
                        </strong>{" "}
                        · {plural(segmento.casos, "caso", "casos")} ·{" "}
                        {formatMoney(segmento.importe, "PEN")}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${colorSegmentoEmbudo(
                          segmento.estado,
                          segmento.procesamiento,
                        )}`}
                        style={{
                          width: `${Math.min(100, Math.max(1, segmento.pct ?? 0))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {incidencias.error ? (
            <ErrorBloque
              titulo="Incidencias no disponibles"
              mensaje={incidencias.error}
              onReintentar={incidencias.recargar}
            />
          ) : incidencias.cargando && !datosIncidencias ? (
            <CargandoBloque alto="h-32" />
          ) : datosIncidencias ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  Incidencias activas por motivo (
                  {fmtNum(datosIncidencias.items.length)})
                </h3>
                <span className="text-xs tabular-nums text-muted-foreground">
                  Ordenadas por{" "}
                  {datosIncidencias.orden === "importe"
                    ? "monto en riesgo"
                    : "cantidad de casos"}{" "}
                  · Total:{" "}
                  {formatMoney(datosIncidencias.importe_total_riesgo, "PEN")}
                </span>
              </div>
              {datosIncidencias.items.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  No se registran incidencias activas en el período seleccionado.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <Table>
                    <TableCaption className="sr-only">
                      Incidencias activas del portal Carvajal
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">Motivo de incidencia</TableHead>
                        <TableHead scope="col" className="text-right">
                          Casos
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          Monto en riesgo
                        </TableHead>
                        <TableHead scope="col" className="w-40">
                          Participación
                        </TableHead>
                        <TableHead scope="col">Primera</TableHead>
                        <TableHead scope="col">Última</TableHead>
                        <TableHead scope="col" className="text-right">
                          Detalle
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {datosIncidencias.items.map((item, indice) => (
                        <TableRow key={`${item.firma_hash ?? item.firma}-${indice}`}>
                          <TableCell className="max-w-[440px] whitespace-normal font-medium">
                            {item.firma ?? "Sin detalle registrado"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtNum(item.casos)}
                          </TableCell>
                          <TableCell className="text-right font-medium tabular-nums">
                            {formatMoney(item.importe, "PEN")}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full rounded-full bg-destructive/75"
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      Math.max(2, item.pct_importe ?? 0),
                                    )}%`,
                                  }}
                                />
                              </div>
                              <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">
                                {fmtPct(item.pct_importe)}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {fmtFechaCorta(item.primera)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {fmtFechaCorta(item.ultima)}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={!item.firma_hash}
                              aria-label={`Ver comprobantes: ${item.firma ?? "incidencia"}`}
                              onClick={() => void abrirDetalleIncidencia(item)}
                            >
                              Ver comprobantes
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {datosIncidencias.truncado ? (
                <Badge variant="outline" className="w-fit">
                  Se muestran los primeros {datosIncidencias.items.length} motivos
                  según el criterio seleccionado
                </Badge>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Sheet
        open={detalleAbierto}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            detalleSolicitud.current += 1;
            setDetalleIncidencia(null);
            setDetalleDatos(null);
            setDetalleCargando(false);
          }
          setDetalleAbierto(nextOpen);
        }}
      >
        <SheetContent side="right" className="w-full sm:max-w-4xl!">
          <SheetHeader>
            <SheetTitle>Comprobantes de la incidencia</SheetTitle>
            <SheetDescription>
              {detalleIncidencia?.firma ?? "Sin detalle registrado"}
            </SheetDescription>
          </SheetHeader>
          {detalleCargando ? (
            <div
              role="status"
              className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
            >
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
              <span>Cargando comprobantes…</span>
            </div>
          ) : !detalleDatos || detalleDatos.items.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-center text-muted-foreground">
              Sin comprobantes asociados en el período seleccionado.
            </div>
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <Table>
                <TableCaption className="sr-only">
                  Comprobantes que componen la incidencia activa
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Comprobante</TableHead>
                    <TableHead scope="col">Tipo</TableHead>
                    <TableHead scope="col">Fecha</TableHead>
                    <TableHead scope="col" className="text-right">
                      Monto S/
                    </TableHead>
                    <TableHead scope="col">Código</TableHead>
                    <TableHead scope="col" className="text-right">
                      Trazabilidad
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detalleDatos.items.map((doc, indice) => {
                    const href = hrefIntelisisUfe({
                      documento: doc.comprobante,
                    });
                    return (
                      <TableRow
                        key={`${doc.comprobante}-${doc.tipo ?? ""}-${indice}`}
                      >
                        <TableCell className="font-mono text-sm">
                          {doc.comprobante || "—"}
                        </TableCell>
                        <TableCell>
                          {etiquetaTipoComprobante(doc.tipo)}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {doc.dia ? fmtFechaCorta(doc.dia) : "—"}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(doc.importe, "PEN")}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {doc.codigo ?? "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          {href ? (
                            <a
                              href={href}
                              className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              Ver en Intelisis UFE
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
              <div className="mt-4 flex flex-wrap items-center justify-end gap-3 text-xs text-muted-foreground">
                <span>
                  {plural(
                    detalleDatos.items.length,
                    "comprobante",
                    "comprobantes",
                  )}
                </span>
                <span>
                  Importe total:{" "}
                  {formatMoney(
                    detalleDatos.items.reduce(
                      (suma, doc) => suma + (doc.importe ?? 0),
                      0,
                    ),
                    "PEN",
                  )}
                </span>
              </div>
              {detalleDatos.truncado ? (
                <p className="mt-2 text-right text-xs text-muted-foreground">
                  Lista truncada al límite de comprobantes consultados.
                </p>
              ) : null}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
