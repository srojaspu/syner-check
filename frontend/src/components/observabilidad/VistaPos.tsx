import { useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { formatMoney } from "../../api/format";
import { exportarExcelHojas } from "../../api/excel";
import {
  getObservabilidadPosBacklog,
  getObservabilidadPosBacklogDetalle,
  getObservabilidadPosEnvios,
  getObservabilidadPosEnviosDetalle,
  getObservabilidadPosFirmaDetalle,
  getObservabilidadPosFirmas,
} from "../../api/observabilidad";
import type {
  PosBacklogDetalleDatos,
  PosEnvioDetalleItem,
  PosFirmaDetalleDatos,
  PosFirmaItem,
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
import { infoTipoEventoPos, plural } from "./etiquetas";
import {
  fmtFechaCorta,
  fmtFechaHora,
  fmtNum,
  fmtPct,
  rangoDeDias,
} from "./formato";
import { hrefTerminales } from "./rutas";

export function VistaPos({
  onAuthFailure,
  tick,
}: {
  onAuthFailure: () => void;
  tick: number;
}) {
  const [dias, setDias] = useState<DiasRango>(7);
  const [detalleSucursal, setDetalleSucursal] = useState<string | null>(null);
  const [detalleAbierto, setDetalleAbierto] = useState(false);
  const [detalleCargando, setDetalleCargando] = useState(false);
  const [detalleError, setDetalleError] = useState<string | null>(null);
  const [detalleTruncado, setDetalleTruncado] = useState(false);
  const [detalleDatos, setDetalleDatos] = useState<PosEnvioDetalleItem[]>([]);
  const detalleSolicitud = useRef(0);
  const [firmaDetalle, setFirmaDetalle] = useState<PosFirmaItem | null>(null);
  const [firmaDetalleAbierto, setFirmaDetalleAbierto] = useState(false);
  const [firmaDetalleCargando, setFirmaDetalleCargando] = useState(false);
  const [firmaDetalleError, setFirmaDetalleError] = useState<string | null>(null);
  const [firmaDetalleDatos, setFirmaDetalleDatos] =
    useState<PosFirmaDetalleDatos | null>(null);
  const firmaSolicitud = useRef(0);
  const [backlogDetalleTipo, setBacklogDetalleTipo] = useState<"U" | "I" | null>(
    null,
  );
  const [backlogDetalleAbierto, setBacklogDetalleAbierto] = useState(false);
  const [backlogDetalleCargando, setBacklogDetalleCargando] = useState(false);
  const [backlogDetalleError, setBacklogDetalleError] = useState<string | null>(
    null,
  );
  const [backlogDetalleDatos, setBacklogDetalleDatos] =
    useState<PosBacklogDetalleDatos | null>(null);
  const backlogSolicitud = useRef(0);
  const rango = useMemo(() => rangoDeDias(dias), [dias]);

  async function abrirDetalleBacklog(tipo: "U" | "I") {
    const solicitud = backlogSolicitud.current + 1;
    backlogSolicitud.current = solicitud;
    setBacklogDetalleTipo(tipo);
    setBacklogDetalleDatos(null);
    setBacklogDetalleError(null);
    setBacklogDetalleCargando(true);
    setBacklogDetalleAbierto(true);
    try {
      const res = await getObservabilidadPosBacklogDetalle(tipo, {
        limit: 100,
      });
      if (backlogSolicitud.current === solicitud) {
        setBacklogDetalleDatos(res.datos ?? null);
      }
    } catch {
      if (backlogSolicitud.current === solicitud) {
        toast.error("No se pudo cargar el detalle de la cola de eventos.");
        setBacklogDetalleError(
          "No se pudo cargar el detalle de la cola de eventos.",
        );
        setBacklogDetalleDatos(null);
      }
    } finally {
      if (backlogSolicitud.current === solicitud) {
        setBacklogDetalleCargando(false);
      }
    }
  }

  async function abrirDetalle(sucursal: string) {
    const solicitud = detalleSolicitud.current + 1;
    detalleSolicitud.current = solicitud;
    setDetalleSucursal(sucursal);
    setDetalleCargando(true);
    setDetalleError(null);
    setDetalleTruncado(false);
    setDetalleDatos([]);
    setDetalleAbierto(true);
    try {
      const res = await getObservabilidadPosEnviosDetalle(sucursal, rango);
      if (detalleSolicitud.current === solicitud) {
        setDetalleDatos(res.datos ?? []);
        setDetalleTruncado(Boolean(res.truncado));
      }
    } catch {
      if (detalleSolicitud.current === solicitud) {
        toast.error("No se pudo cargar el detalle de la sucursal.");
        setDetalleError("No se pudo cargar el detalle de comprobantes pendientes.");
        setDetalleDatos([]);
      }
    } finally {
      if (detalleSolicitud.current === solicitud) {
        setDetalleCargando(false);
      }
    }
  }

  async function abrirDetalleFirma(fila: PosFirmaItem) {
    if (!fila.firma_hash) {
      toast.error("El registro no tiene identificador para consultar su detalle.");
      return;
    }
    const solicitud = firmaSolicitud.current + 1;
    firmaSolicitud.current = solicitud;
    setFirmaDetalle(fila);
    setFirmaDetalleDatos(null);
    setFirmaDetalleError(null);
    setFirmaDetalleCargando(true);
    setFirmaDetalleAbierto(true);
    try {
      const res = await getObservabilidadPosFirmaDetalle(
        fila.firma_hash,
        rango,
      );
      if (firmaSolicitud.current === solicitud) {
        setFirmaDetalleDatos(res.datos ?? null);
      }
    } catch {
      if (firmaSolicitud.current === solicitud) {
        toast.error("No se pudo cargar el detalle del registro POS.");
        setFirmaDetalleError("No se pudo cargar el detalle del registro POS.");
        setFirmaDetalleDatos(null);
      }
    } finally {
      if (firmaSolicitud.current === solicitud) {
        setFirmaDetalleCargando(false);
      }
    }
  }
  const enlaceTerminales = useMemo(
    () => hrefTerminales(rango.desde, rango.hasta),
    [rango.desde, rango.hasta],
  );

  const backlog = useObservabilidadRecurso(
    (signal) => getObservabilidadPosBacklog(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudo cargar la cola de eventos POS.",
  );
  const envios = useObservabilidadRecurso(
    (signal) => getObservabilidadPosEnvios(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudieron cargar los comprobantes pendientes de envío.",
  );
  const firmas = useObservabilidadRecurso(
    (signal) => getObservabilidadPosFirmas({ ...rango, limit: 10 }, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudieron cargar los registros de eventos SynerPos.",
  );

  const datosBacklog = backlog.datos?.datos;
  const datosEnvios = envios.datos?.datos;
  const datosFirmas = firmas.datos?.datos;
  const avisos = [
    ...(backlog.datos?.avisos ?? []),
    ...(envios.datos?.avisos ?? []),
    ...(firmas.datos?.avisos ?? []),
  ];

  const firmasVisibles = useMemo(
    () => (datosFirmas?.items ?? []).filter((item) => !item.ruido_conocido),
    [datosFirmas],
  );

  const resumenRuido = useMemo(() => {
    const ruido = (datosFirmas?.items ?? []).filter((i) => i.ruido_conocido);
    return {
      registros: ruido.length,
      eventos: ruido.reduce((suma, item) => suma + item.eventos, 0),
    };
  }, [datosFirmas]);

  async function exportar() {
    try {
      const hojas = [
        {
          nombre: "Pendientes por sucursal",
          filas: (datosEnvios?.por_sucursal ?? []).map((f) => ({
            Sucursal: f.sucursal,
            Documentos: f.documentos,
            "Líneas pendientes": f.no_enviados,
            "Monto S/": f.importe,
            "% documentos": f.pct_docs ?? "",
          })),
        },
        {
          nombre: "Detalle diario",
          filas: (datosEnvios?.serie_diaria ?? []).map((f) => ({
            Día: f.dia ?? "",
            Sucursal: f.sucursal,
            Documentos: f.documentos,
            "Líneas pendientes": f.no_enviados,
            "Monto S/": f.importe,
          })),
        },
        {
          nombre: "Eventos SynerLogPU",
          filas: firmasVisibles.map((f) => ({
            Mensaje: f.firma ?? "",
            Tipo: f.tipo ?? "",
            Eventos: f.eventos,
            "%": f.pct ?? "",
            "Primera ocurrencia": f.primera ?? "",
            "Última ocurrencia": f.ultima ?? "",
          })),
        },
      ];
      await exportarExcelHojas(hojas, "observabilidad-pos");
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
          disabled={!datosEnvios && !datosFirmas}
        >
          Exportar Excel
        </Button>
        <TooltipHint
          content={
            enlaceTerminales.acotado
              ? `Terminales admite hasta 31 días: se abrirá del ${fmtFechaCorta(
                  enlaceTerminales.desdeEfectivo,
                )} al ${fmtFechaCorta(enlaceTerminales.hastaEfectivo)}.`
              : `Abrir la vista de Terminales filtrada del ${fmtFechaCorta(
                  enlaceTerminales.desdeEfectivo,
                )} al ${fmtFechaCorta(enlaceTerminales.hastaEfectivo)}.`
          }
          align="end"
        >
          <a
            href={enlaceTerminales.href}
            className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Abrir en Terminales
            {enlaceTerminales.acotado ? " (últimos 31 días)" : ""}
            <HugeiconsIcon
              icon={ArrowRight02Icon}
              size={13}
              strokeWidth={2}
              aria-hidden
            />
          </a>
        </TooltipHint>
      </FiltroRango>

      <AvisosBloque avisos={avisos} />

      {backlog.error ? (
        <ErrorBloque
          titulo="Cola de eventos POS no disponible"
          mensaje={backlog.error}
          onReintentar={backlog.recargar}
        />
      ) : backlog.cargando && !datosBacklog ? (
        <CargandoBloque alto="h-32" />
      ) : datosBacklog ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Cola de eventos pendientes (EventoD)
              </CardTitle>
              <CardDescription>
                Eventos pendientes de sincronización ordenados por mayor
                antigüedad.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {datosBacklog.actual.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  No hay eventos pendientes de sincronización.
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {datosBacklog.actual.map((fila, indice) => {
                    const tipoInfo = infoTipoEventoPos(fila.tipo);
                    const antiguo =
                      fila.dias_max !== null && fila.dias_max > 7;
                    return (
                      <li
                        key={`${fila.tipo}-${indice}`}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 ${
                          antiguo ? "border-amber-500/35 bg-amber-500/5" : ""
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          {tipoInfo.descripcion ? (
                            <TooltipHint content={tipoInfo.descripcion}>
                              <Badge variant="outline">{tipoInfo.etiqueta}</Badge>
                            </TooltipHint>
                          ) : (
                            <Badge variant="outline">{tipoInfo.etiqueta}</Badge>
                          )}
                          <span className="text-lg font-semibold tabular-nums">
                            {plural(fila.pendientes, "pendiente", "pendientes")}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <span className="text-xs tabular-nums text-muted-foreground">
                            Más antiguo: {fmtFechaHora(fila.mas_antiguo)} ·{" "}
                            <strong className="font-medium text-foreground">
                              {fila.dias_max === null
                                ? "—"
                                : plural(fila.dias_max, "día", "días")}
                            </strong>
                          </span>
                          {fila.tipo === "U" || fila.tipo === "I" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              aria-label={`Ver detalle de la cola: ${tipoInfo.etiqueta}`}
                              onClick={() =>
                                void abrirDetalleBacklog(fila.tipo as "U" | "I")
                              }
                            >
                              Ver detalle
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Evolución diaria de eventos pendientes
              </CardTitle>
              <CardDescription>
                {datosBacklog.tendencia_diaria.length < 2
                  ? "Variación disponible a partir de dos días de captura"
                  : datosBacklog.delta_periodo > 0
                    ? `Incremento de +${fmtNum(datosBacklog.delta_periodo)} eventos en el período`
                    : datosBacklog.delta_periodo < 0
                      ? `Reducción de ${fmtNum(datosBacklog.delta_periodo)} eventos en el período`
                      : "Sin variación neta en el período"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SerieBarras
                ariaLabel="Evolución diaria de eventos pendientes en POS"
                unidad=" pendientes"
                notaUnicoPunto="Solo existe un día capturado en el historial; la tendencia se completará con las siguientes ejecuciones diarias."
                puntos={datosBacklog.tendencia_diaria.map((p) => ({
                  etiqueta: fmtFechaCorta(p.dia),
                  valor: p.pendientes,
                  tono: p.pendientes > 200 ? "alerta" : "primario",
                }))}
              />
            </CardContent>
          </Card>
        </div>
      ) : null}

      {envios.error ? (
        <ErrorBloque
          titulo="Comprobantes pendientes de envío no disponibles"
          mensaje={envios.error}
          onReintentar={envios.recargar}
        />
      ) : envios.cargando && !datosEnvios ? (
        <CargandoBloque alto="h-32" />
      ) : datosEnvios ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Comprobantes POS pendientes de envío a Intelisis
            </CardTitle>
            <CardDescription>
              {plural(datosEnvios.total_documentos, "comprobante", "comprobantes")}{" "}
              · {plural(datosEnvios.total_lineas, "línea", "líneas")} ·{" "}
              {formatMoney(datosEnvios.total_importe, "PEN")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {datosEnvios.por_sucursal.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                No existen comprobantes pendientes de envío en el período
                seleccionado.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border">
                <Table>
                  <TableCaption className="sr-only">
                    Comprobantes POS pendientes de envío a Intelisis por sucursal
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Sucursal</TableHead>
                      <TableHead scope="col" className="text-right">
                        Documentos
                      </TableHead>
                      <TableHead scope="col" className="text-right">
                        % del total
                      </TableHead>
                      <TableHead scope="col" className="text-right">
                        Líneas
                      </TableHead>
                      <TableHead scope="col" className="text-right">
                        Monto S/
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {datosEnvios.por_sucursal.map((fila) => (
                      <TableRow
                        key={fila.sucursal}
                        className="cursor-pointer hover:bg-muted/50 transition-colors"
                        onClick={() => void abrirDetalle(fila.sucursal)}
                      >
                        <TableCell className="font-medium">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void abrirDetalle(fila.sucursal);
                            }}
                            className="rounded-sm text-left underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            Sucursal {fila.sucursal}
                          </button>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fmtNum(fila.documentos)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fmtPct(fila.pct_docs)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fmtNum(fila.no_enviados)}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {formatMoney(fila.importe, "PEN")}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {datosEnvios.serie_diaria.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Desglose diario</h3>
                <div className="max-h-80 overflow-auto rounded-xl border">
                  <Table>
                    <TableCaption className="sr-only">
                      Desglose diario de comprobantes pendientes de envío por
                      sucursal
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">Fecha</TableHead>
                        <TableHead scope="col">Sucursal</TableHead>
                        <TableHead scope="col" className="text-right">
                          Documentos
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          Líneas
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          Monto S/
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {datosEnvios.serie_diaria.map((fila, indice) => (
                        <TableRow key={`${fila.dia}-${fila.sucursal}-${indice}`}>
                          <TableCell className="tabular-nums">
                            {fmtFechaCorta(fila.dia)}
                          </TableCell>
                          <TableCell>Sucursal {fila.sucursal}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtNum(fila.documentos)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtNum(fila.no_enviados)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMoney(fila.importe, "PEN")}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {firmas.error ? (
        <ErrorBloque
          titulo="Registros de eventos SynerPos no disponibles"
          mensaje={firmas.error}
          onReintentar={firmas.recargar}
        />
      ) : firmas.cargando && !datosFirmas ? (
        <CargandoBloque alto="h-32" />
      ) : datosFirmas ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">
                  Principales registros de eventos POS (SynerLogPU)
                </CardTitle>
                <CardDescription>
                  {plural(
                    datosFirmas.total_eventos,
                    "evento registrado",
                    "eventos registrados",
                  )}{" "}
                  en el período. El ruido estructural conocido se excluye de la
                  lista por no requerir intervención manual.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {firmasVisibles.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                No se registraron eventos que requieran revisión en el período
                seleccionado.
              </p>
            ) : (
              <ul className="flex flex-col divide-y rounded-xl border">
                {firmasVisibles.map((fila, indice) => (
                  <li
                    key={`${fila.firma_hash ?? fila.firma}-${indice}`}
                    className="flex flex-col gap-1.5 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-medium text-foreground break-all">
                          {fila.firma ?? "Sin mensaje"}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-xs font-semibold tabular-nums text-foreground">
                          {fmtPct(fila.pct)} ({fmtNum(fila.eventos)})
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!fila.firma_hash}
                          aria-label={`Ver detalle del registro: ${fila.firma ?? "sin mensaje"}`}
                          onClick={() => void abrirDetalleFirma(fila)}
                        >
                          Ver detalle
                        </Button>
                      </div>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary/70"
                        style={{
                          width: `${Math.min(100, Math.max(1, fila.pct ?? 0))}%`,
                        }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground">
                      Categoría: {fila.tipo ?? "—"} ·{" "}
                      {fmtFechaHora(fila.primera)} →{" "}
                      {fmtFechaHora(fila.ultima)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {resumenRuido.registros > 0 ? (
              <p className="text-xs text-muted-foreground">
                Se excluyeron {plural(
                  resumenRuido.registros,
                  "registro",
                  "registros",
                )}{" "}
                de ruido conocido ({plural(
                  resumenRuido.eventos,
                  "evento",
                  "eventos",
                )}) por no requerir intervención manual.
              </p>
            ) : null}
            {datosFirmas.truncado ? (
              <Badge variant="outline" className="w-fit">
                Se muestran los 10 registros más frecuentes del período
              </Badge>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Sheet
        open={detalleAbierto}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            detalleSolicitud.current += 1;
            setDetalleSucursal(null);
            setDetalleDatos([]);
            setDetalleTruncado(false);
            setDetalleError(null);
            setDetalleCargando(false);
          }
          setDetalleAbierto(nextOpen);
        }}
      >
        <SheetContent side="right" className="w-full sm:max-w-2xl!">
          <SheetHeader>
            <SheetTitle>
              Comprobantes pendientes — Sucursal {detalleSucursal ?? ""}
            </SheetTitle>
            <SheetDescription>
              {detalleDatos.length} comprobante{detalleDatos.length !== 1 ? "s" : ""} pendiente{detalleDatos.length !== 1 ? "s" : ""} de envío a Intelisis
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
          ) : detalleError ? (
            <div
              role="alert"
              className="flex items-center justify-center px-6 py-10 text-center text-sm text-destructive"
            >
              {detalleError}
            </div>
          ) : detalleDatos.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              Sin comprobantes pendientes para esta sucursal.
            </div>
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <Table>
                <TableCaption className="sr-only">
                  Detalle de comprobantes POS pendientes de envío a Intelisis
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Fecha</TableHead>
                    <TableHead scope="col">N° Documento (SerieNumero)</TableHead>
                    <TableHead scope="col" className="text-right">
                      Monto S/
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detalleDatos.map((fila, i) => (
                    <TableRow key={`${fila.serie_numero}-${i}`}>
                      <TableCell className="tabular-nums">
                        {fila.dia ? fmtFechaCorta(fila.dia) : "—"}
                      </TableCell>
                      <TableCell className="font-mono text-sm">
                        {fila.serie_numero}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fila.importe !== null ? formatMoney(fila.importe, "PEN") : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="mt-4 flex items-center justify-end gap-2 text-xs text-muted-foreground">
                <span>Total: {detalleDatos.length} comprobantes</span>
                <span>
                  Importe total:{" "}
                  {formatMoney(
                    detalleDatos.reduce((sum, d) => sum + (d.importe ?? 0), 0),
                    "PEN",
                  )}
                </span>
              </div>
              {detalleTruncado ? (
                <p className="mt-2 text-right text-xs text-muted-foreground">
                  Lista truncada al límite de comprobantes consultados.
                </p>
              ) : null}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <Sheet
        open={firmaDetalleAbierto}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            firmaSolicitud.current += 1;
            setFirmaDetalle(null);
            setFirmaDetalleDatos(null);
            setFirmaDetalleError(null);
            setFirmaDetalleCargando(false);
          }
          setFirmaDetalleAbierto(nextOpen);
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-3xl!">
          <SheetHeader>
            <SheetTitle className="pr-8 text-base">
              Detalle de eventos POS
            </SheetTitle>
            <SheetDescription className="break-words font-mono text-xs">
              {firmaDetalleDatos?.firma ??
                firmaDetalle?.firma ??
                "Sin mensaje registrado"}
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 px-6 pb-6">
            {firmaDetalleCargando ? (
              <div
                role="status"
                className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
              >
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
                <span>Cargando detalle del registro…</span>
              </div>
            ) : firmaDetalleError ? (
              <div
                role="alert"
                className="flex items-center justify-center px-6 py-10 text-center text-sm text-destructive"
              >
                {firmaDetalleError}
              </div>
            ) : firmaDetalleDatos ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border px-3.5 py-2.5">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Eventos en el período
                    </p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">
                      {fmtNum(firmaDetalleDatos.eventos)}
                    </p>
                  </div>
                  <div className="rounded-xl border px-3.5 py-2.5">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Días con actividad
                    </p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">
                      {fmtNum(firmaDetalleDatos.dias_activos)}
                    </p>
                  </div>
                  <div className="rounded-xl border px-3.5 py-2.5">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Promedio diario
                    </p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">
                      {firmaDetalleDatos.promedio_diario === null
                        ? "—"
                        : fmtNum(firmaDetalleDatos.promedio_diario)}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Categoría: {firmaDetalleDatos.tipo ?? "—"} · Primera
                  ocurrencia: {fmtFechaHora(firmaDetalleDatos.primera)} · Última
                  ocurrencia: {fmtFechaHora(firmaDetalleDatos.ultima)}
                </p>

                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">
                    Artículos más afectados
                  </h3>
                  {firmaDetalleDatos.articulos.length === 0 ? (
                    <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                      El evento no está asociado a un artículo específico.
                    </p>
                  ) : (
                    <div className="max-h-64 overflow-auto rounded-xl border">
                      <Table>
                        <TableCaption className="sr-only">
                          Artículos más afectados por el registro POS
                        </TableCaption>
                        <TableHeader>
                          <TableRow>
                            <TableHead scope="col">Artículo</TableHead>
                            <TableHead scope="col" className="text-right">
                              Eventos
                            </TableHead>
                            <TableHead scope="col">Última ocurrencia</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {firmaDetalleDatos.articulos.map((articulo) => (
                            <TableRow key={articulo.pu_articulo}>
                              <TableCell className="font-mono text-xs">
                                {articulo.pu_articulo || "—"}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {fmtNum(articulo.eventos)}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {fmtFechaHora(articulo.ultima)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">
                    Evolución diaria
                  </h3>
                  <div className="max-h-64 overflow-auto rounded-xl border">
                    <Table>
                      <TableCaption className="sr-only">
                        Evolución diaria del registro POS
                      </TableCaption>
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">Fecha</TableHead>
                          <TableHead scope="col" className="text-right">
                            Eventos
                          </TableHead>
                          <TableHead scope="col">Primera</TableHead>
                          <TableHead scope="col">Última</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {firmaDetalleDatos.por_dia.map((dia) => (
                          <TableRow key={dia.dia ?? "sin-dia"}>
                            <TableCell className="tabular-nums">
                              {fmtFechaCorta(dia.dia)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {fmtNum(dia.eventos)}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {fmtFechaHora(dia.primera)}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {fmtFechaHora(dia.ultima)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <Sheet
        open={backlogDetalleAbierto}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            backlogSolicitud.current += 1;
            setBacklogDetalleTipo(null);
            setBacklogDetalleDatos(null);
            setBacklogDetalleError(null);
            setBacklogDetalleCargando(false);
          }
          setBacklogDetalleAbierto(nextOpen);
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-4xl!">
          <SheetHeader>
            <SheetTitle>
              Cola pendiente —{" "}
              {backlogDetalleTipo === "U"
                ? "Actualización (U)"
                : "Inserción (I)"}
            </SheetTitle>
            <SheetDescription>
              Snapshot actual de eventos `EventoD` con estatus pendiente. Cada
              fila indica qué artículo, campo y valor esperan sincronización;
              se listan primero los más antiguos.
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 px-6 pb-6">
            {backlogDetalleCargando ? (
              <div
                role="status"
                className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
              >
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
                <span>Cargando eventos pendientes…</span>
              </div>
            ) : backlogDetalleError ? (
              <div
                role="alert"
                className="flex items-center justify-center px-6 py-10 text-center text-sm text-destructive"
              >
                {backlogDetalleError}
              </div>
            ) : backlogDetalleDatos ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border px-3.5 py-2.5">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Eventos pendientes
                    </p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">
                      {fmtNum(backlogDetalleDatos.total)}
                    </p>
                  </div>
                  <div className="rounded-xl border px-3.5 py-2.5">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Campos distintos en cola
                    </p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">
                      {fmtNum(backlogDetalleDatos.por_parametro.length)}
                    </p>
                  </div>
                  <div className="rounded-xl border px-3.5 py-2.5">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Evento más antiguo
                    </p>
                    <p className="mt-1 text-sm font-medium tabular-nums">
                      {fmtFechaHora(backlogDetalleDatos.items[0]?.fecha)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">
                    Qué está pendiente por campo
                  </h3>
                  {backlogDetalleDatos.por_parametro.length === 0 ? (
                    <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                      No hay eventos pendientes en esta categoría.
                    </p>
                  ) : (
                    <div className="max-h-64 overflow-auto rounded-xl border">
                      <Table>
                        <TableCaption className="sr-only">
                          Eventos pendientes agrupados por campo
                        </TableCaption>
                        <TableHeader>
                          <TableRow>
                            <TableHead scope="col">Campo</TableHead>
                            <TableHead scope="col" className="text-right">
                              Artículos
                            </TableHead>
                            <TableHead scope="col" className="text-right">
                              Eventos
                            </TableHead>
                            <TableHead scope="col">Más antiguo</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {backlogDetalleDatos.por_parametro.map((fila) => (
                            <TableRow key={fila.parametro}>
                              <TableCell className="font-medium">
                                {fila.parametro}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {fmtNum(fila.articulos)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {fmtNum(fila.eventos)}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {fmtFechaHora(fila.primero)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">
                    Eventos más antiguos para corregir o revisar
                  </h3>
                  <div className="max-h-80 overflow-auto rounded-xl border">
                    <Table>
                      <TableCaption className="sr-only">
                        Detalle de eventos EventoD pendientes
                      </TableCaption>
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">Fecha</TableHead>
                          <TableHead scope="col">Artículo</TableHead>
                          <TableHead scope="col">Campo</TableHead>
                          <TableHead scope="col">Valor pendiente</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {backlogDetalleDatos.items.map((evento) => (
                          <TableRow key={evento.sec ?? evento.id}>
                            <TableCell className="tabular-nums">
                              {fmtFechaHora(evento.fecha)}
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              {evento.llave || "—"}
                            </TableCell>
                            <TableCell>{evento.parametro || "—"}</TableCell>
                            <TableCell className="max-w-[420px] whitespace-normal font-mono text-xs">
                              {evento.valor || "—"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {backlogDetalleDatos.truncado ? (
                    <p className="text-xs text-muted-foreground">
                      Se muestran los {fmtNum(backlogDetalleDatos.items.length)}{" "}
                      eventos más antiguos de{" "}
                      {fmtNum(backlogDetalleDatos.total)} pendientes.
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
