import { useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Copy01Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { exportarExcelHojas } from "../../api/excel";
import {
  getObservabilidadSunatTrabajos,
  getObservabilidadSunatUso,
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
import { FiltroRango, type DiasRango } from "./FiltroRango";
import {
  estadoSunatTrabajo,
  infoErrorSunat,
  plural,
} from "./etiquetas";
import { copiarTexto } from "./portapapeles";
import {
  fmtFechaHora,
  fmtNum,
  fmtPct,
  fmtSegundos,
  rangoDeDias,
} from "./formato";

const CLASE_TONO_ESTADO = {
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  alerta:
    "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  critico: "border-destructive/35 bg-destructive/10 text-destructive",
  neutro: "border-border bg-muted text-muted-foreground",
} as const;

export function VistaSunat({
  onAuthFailure,
  tick,
}: {
  onAuthFailure: () => void;
  tick: number;
}) {
  const [dias, setDias] = useState<DiasRango>(7);
  const rango = useMemo(() => rangoDeDias(dias), [dias]);

  const uso = useObservabilidadRecurso(
    (signal) => getObservabilidadSunatUso(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudo cargar el uso del validador SUNAT.",
  );
  const trabajos = useObservabilidadRecurso(
    (signal) =>
      getObservabilidadSunatTrabajos({ ...rango, limit: 20 }, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudieron cargar los lotes de validación SUNAT.",
  );

  const datosUso = uso.datos?.datos;
  const datosTrabajos = trabajos.datos?.datos;
  const avisos = [
    ...(uso.datos?.avisos ?? []),
    ...(trabajos.datos?.avisos ?? []),
  ];

  async function copiar(valor: string, etiqueta: string) {
    const ok = await copiarTexto(valor);
    if (ok) toast.success(`${etiqueta} copiado al portapapeles`);
    else toast.error(`No se pudo copiar ${etiqueta}`);
  }

  async function exportar() {
    try {
      const hojas = [
        {
          nombre: "Lotes con error",
          filas: (datosTrabajos?.trabajos_recientes_error ?? []).map((t) => ({
            "ID de lote": t.trabajo_id,
            "ID de correlación": t.correlation_id ?? "",
            Aplicación: t.aplicacion_origen ?? "",
            "Total documentos": t.total ?? "",
            Errores: t.errores,
            "Duración (s)": t.duracion_s ?? "",
            Solicitado: t.solicitado ?? "",
          })),
        },
        {
          nombre: "Causas de error",
          filas: (datosTrabajos?.errores_por_tipo ?? []).map((e) => ({
            "Tipo de error": e.error_tipo ?? "",
            Descripción: infoErrorSunat(e.error_tipo).etiqueta,
            Casos: e.casos,
            "%": e.pct ?? "",
          })),
        },
        {
          nombre: "Solicitudes HTTP",
          filas: (datosUso?.items ?? []).map((i) => ({
            Ruta: i.ruta ?? "",
            Método: i.metodo ?? "",
            Código: i.codigo,
            Solicitudes: i.llamadas,
            "%": i.pct ?? "",
            "Tiempo promedio (ms)": i.ms_prom ?? "",
          })),
        },
      ];
      await exportarExcelHojas(hojas, "observabilidad-sunat");
    } catch {
      toast.error("No se pudo exportar el archivo Excel");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <FiltroRango dias={dias} onChange={setDias} rango={rango}>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void exportar()}
          disabled={!datosUso && !datosTrabajos}
        >
          Exportar Excel
        </Button>
      </FiltroRango>

      <AvisosBloque avisos={avisos} />

      {uso.error ? (
        <ErrorBloque
          titulo="Uso HTTP del validador no disponible"
          mensaje={uso.error}
          onReintentar={uso.recargar}
        />
      ) : uso.cargando && !datosUso ? (
        <CargandoBloque alto="h-28" />
      ) : datosUso ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Control de frecuencia de consultas (límite SUNAT)
            </CardTitle>
            <CardDescription>
              Evalúa si la frecuencia de consultas de estado está provocando
              respuestas limitadas (HTTP 429) por parte del validador.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border px-3.5 py-2.5">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Total de solicitudes
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {fmtNum(datosUso.total)}
                </p>
              </div>
              <div className="rounded-xl border px-3.5 py-2.5">
                <div className="flex items-center gap-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Consultas de estado
                  </p>
                  <TooltipHint content="Porcentaje del tráfico dedicado a consultar el avance de trabajos en curso (estado.php).">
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
                  {fmtPct(datosUso.pct_sondeo)}
                </p>
              </div>
              <div
                className={`rounded-xl border px-3.5 py-2.5 ${
                  (datosUso.pct_429 ?? 0) > 5
                    ? "border-amber-500/40 bg-amber-500/5"
                    : ""
                }`}
              >
                <div className="flex items-center gap-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Respuestas limitadas (429)
                  </p>
                  <TooltipHint content="HTTP 429 indica que el validador aplicó su límite de velocidad; no representa una caída del servicio, pero señala exceso de sondeos.">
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
                  {fmtPct(datosUso.pct_429)}
                </p>
              </div>
              <div className="rounded-xl border px-3.5 py-2.5">
                <div className="flex items-center gap-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Consultas por validación
                  </p>
                  <TooltipHint content="Número promedio de consultas de estado realizadas por cada solicitud de validación enviada.">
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
                  {datosUso.razon_sondeo_validacion === null
                    ? "—"
                    : `${datosUso.razon_sondeo_validacion.toLocaleString(
                        "es-PE",
                      )}×`}
                </p>
              </div>
            </div>

            {datosUso.recomendacion ? (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
                <strong>Recomendación operativa:</strong>{" "}
                {datosUso.recomendacion}
              </div>
            ) : (
              <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400">
                La frecuencia de consultas se mantiene dentro del límite
                esperado; no se requieren ajustes en el intervalo de espera.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

      {uso.error ? null : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Detalle de solicitudes HTTP (hora de Lima)
            </CardTitle>
            <CardDescription>
              {plural(datosUso?.total ?? 0, "solicitud registrada", "solicitudes registradas")}{" "}
              agrupadas por ruta, método y código de respuesta.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {uso.cargando && !datosUso ? (
              <CargandoBloque alto="h-32" />
            ) : datosUso && datosUso.items.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border">
                <Table>
                  <TableCaption className="sr-only">
                    Detalle de solicitudes HTTP del validador SUNAT
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Ruta del servicio</TableHead>
                      <TableHead scope="col">Método</TableHead>
                      <TableHead scope="col">Código HTTP</TableHead>
                      <TableHead scope="col" className="text-right">
                        Solicitudes
                      </TableHead>
                      <TableHead scope="col" className="text-right">
                        Participación
                      </TableHead>
                      <TableHead scope="col" className="text-right">
                        Tiempo promedio
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {datosUso.items.map((item, indice) => (
                      <TableRow key={`${item.ruta}-${item.codigo}-${indice}`}>
                        <TableCell className="max-w-[360px] whitespace-normal font-mono text-xs">
                          {item.ruta ?? "—"}
                        </TableCell>
                        <TableCell className="font-medium">
                          {item.metodo ?? "—"}
                        </TableCell>
                        <TableCell>
                          {item.codigo === 429 ? (
                            <Badge
                              variant="outline"
                              className="border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                            >
                              429 · Límite aplicado
                            </Badge>
                          ) : item.codigo >= 500 ? (
                            <Badge
                              variant="outline"
                              className="border-destructive/35 bg-destructive/10 text-destructive"
                            >
                              {item.codigo} · Error de servidor
                            </Badge>
                          ) : (
                            <span className="tabular-nums">{item.codigo}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fmtNum(item.llamadas)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fmtPct(item.pct)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {item.ms_prom === null
                            ? "—"
                            : `${fmtNum(item.ms_prom)} ms`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No se registraron solicitudes HTTP en el período seleccionado.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {trabajos.error ? (
        <ErrorBloque
          titulo="Lotes de validación SUNAT no disponibles"
          mensaje={trabajos.error}
          onReintentar={trabajos.recargar}
        />
      ) : trabajos.cargando && !datosTrabajos ? (
        <CargandoBloque alto="h-32" />
      ) : datosTrabajos ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Causas de documentos con error
                </CardTitle>
                <CardDescription>
                  Distribución por tipo de error para distinguir incidencias de
                  SUNAT frente a errores internos.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {datosTrabajos.errores_por_tipo.length === 0 ? (
                  <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                    No se registraron errores en documentos durante el período
                    seleccionado.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {datosTrabajos.errores_por_tipo.map((item, indice) => {
                      const info = infoErrorSunat(item.error_tipo);
                      return (
                        <li
                          key={`${item.error_tipo}-${indice}`}
                          className="flex flex-col gap-1"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                            <span className="font-medium">
                              {info.etiqueta}
                              {item.error_tipo &&
                              info.etiqueta !== item.error_tipo ? (
                                <span className="ml-1.5 font-mono text-[11px] font-normal text-muted-foreground">
                                  ({item.error_tipo})
                                </span>
                              ) : null}
                            </span>
                            <span className="tabular-nums text-muted-foreground">
                              <strong className="font-medium text-foreground">
                                {fmtPct(item.pct)}
                              </strong>{" "}
                              ({plural(item.casos, "caso", "casos")})
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-amber-500/80"
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.max(2, item.pct ?? 0),
                                )}%`,
                              }}
                            />
                          </div>
                          {info.detalle ? (
                            <p className="text-xs text-muted-foreground">
                              {info.detalle}
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Lotes por estado</CardTitle>
                <CardDescription>
                  Resumen de lotes procesados y proporción de documentos con
                  error.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {datosTrabajos.resumen_estados.length === 0 ? (
                  <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                    Sin lotes registrados en el período.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border">
                    <Table>
                      <TableCaption className="sr-only">
                        Lotes de validación SUNAT por estado
                      </TableCaption>
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">Estado</TableHead>
                          <TableHead scope="col" className="text-right">
                            Lotes
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            Documentos
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            Errores
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            % error
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {datosTrabajos.resumen_estados.map((fila, indice) => {
                          const est = estadoSunatTrabajo(fila.estado);
                          return (
                            <TableRow key={`${fila.estado}-${indice}`}>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={CLASE_TONO_ESTADO[est.tono]}
                                >
                                  {est.etiqueta}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {fmtNum(fila.trabajos)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {fmtNum(fila.documentos)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {fmtNum(fila.errores)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {fmtPct(fila.pct_error)}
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
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Lotes recientes con error — trazabilidad
              </CardTitle>
              <CardDescription>
                Copie el identificador del lote o el código de correlación para
                soporte y auditoría técnica.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {datosTrabajos.trabajos_recientes_error.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  No se registraron lotes con error en el período seleccionado.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <Table>
                    <TableCaption className="sr-only">
                      Lotes recientes de validación SUNAT con error
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">Lote</TableHead>
                        <TableHead scope="col">ID de correlación</TableHead>
                        <TableHead scope="col">Origen</TableHead>
                        <TableHead scope="col" className="text-right">
                          Docs / Errores
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          Duración
                        </TableHead>
                        <TableHead scope="col">Fecha de solicitud</TableHead>
                        <TableHead scope="col" className="text-right">
                          Copiar
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {datosTrabajos.trabajos_recientes_error.map((trabajo) => (
                        <TableRow key={trabajo.trabajo_id}>
                          <TableCell className="font-medium tabular-nums">
                            #{trabajo.trabajo_id}
                          </TableCell>
                          <TableCell className="max-w-[240px]">
                            {trabajo.correlation_id ? (
                              <TooltipHint content={trabajo.correlation_id}>
                                <span className="block truncate font-mono text-xs">
                                  {trabajo.correlation_id}
                                </span>
                              </TooltipHint>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          <TableCell>
                            {trabajo.aplicacion_origen ?? "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtNum(trabajo.total)} /{" "}
                            <span className="font-medium text-destructive">
                              {fmtNum(trabajo.errores)}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtSegundos(trabajo.duracion_s)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {fmtFechaHora(trabajo.solicitado)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  void copiar(
                                    String(trabajo.trabajo_id),
                                    "ID de lote",
                                  )
                                }
                              >
                                <HugeiconsIcon
                                  icon={Copy01Icon}
                                  size={12}
                                  strokeWidth={2}
                                  aria-hidden
                                />
                                ID
                              </Button>
                              {trabajo.correlation_id ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void copiar(
                                      trabajo.correlation_id ?? "",
                                      "ID de correlación",
                                    )
                                  }
                                >
                                  <HugeiconsIcon
                                    icon={Copy01Icon}
                                    size={12}
                                    strokeWidth={2}
                                    aria-hidden
                                  />
                                  Correlación
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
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
