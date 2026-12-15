import { useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { formatMoney } from "../../api/format";
import { exportarExcelHojas } from "../../api/excel";
import {
  getObservabilidadPosBacklog,
  getObservabilidadPosEnvios,
  getObservabilidadPosEnviosDetalle,
  getObservabilidadPosFirmas,
} from "../../api/observabilidad";
import type { PosEnvioDetalleItem } from "../../api/observabilidad";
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
  const [ocultarRuido, setOcultarRuido] = useState(false);
  const [detalleSucursal, setDetalleSucursal] = useState<string | null>(null);
  const [detalleAbierto, setDetalleAbierto] = useState(false);
  const [detalleCargando, setDetalleCargando] = useState(false);
  const [detalleDatos, setDetalleDatos] = useState<PosEnvioDetalleItem[]>([]);
  const rango = useMemo(() => rangoDeDias(dias), [dias]);

  async function abrirDetalle(sucursal: string) {
    setDetalleSucursal(sucursal);
    setDetalleCargando(true);
    try {
      const res = await getObservabilidadPosEnviosDetalle(sucursal, rango);
      setDetalleDatos(res.datos?.datos ?? []);
    } catch {
      toast.error("No se pudo cargar el detalle de la sucursal.");
      setDetalleDatos([]);
    } finally {
      setDetalleCargando(false);
    }
    setDetalleAbierto(true);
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

  const firmasVisibles = useMemo(() => {
    const items = datosFirmas?.items ?? [];
    return ocultarRuido ? items.filter((item) => !item.ruido_conocido) : items;
  }, [datosFirmas, ocultarRuido]);

  const totalRuidoConocido = useMemo(
    () => (datosFirmas?.items ?? []).filter((i) => i.ruido_conocido).length,
    [datosFirmas],
  );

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
          filas: (datosFirmas?.items ?? []).map((f) => ({
            Mensaje: f.firma ?? "",
            Tipo: f.tipo ?? "",
            Eventos: f.eventos,
            "%": f.pct ?? "",
            "Ruido conocido": f.ruido_conocido ? "Sí" : "No",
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
                        <span className="text-xs tabular-nums text-muted-foreground">
                          Más antiguo: {fmtFechaHora(fila.mas_antiguo)} ·{" "}
                          <strong className="font-medium text-foreground">
                            {fila.dias_max === null
                              ? "—"
                              : plural(fila.dias_max, "día", "días")}
                          </strong>
                        </span>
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
                        onClick={() => abrirDetalle(fila.sucursal)}
                      >
                        <TableCell className="font-medium">
                          Sucursal {fila.sucursal}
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
                  en el período. Los mensajes recurrentes sin impacto operativo
                  se marcan como ruido conocido.
                </CardDescription>
              </div>
              {totalRuidoConocido > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant={ocultarRuido ? "default" : "outline"}
                  aria-pressed={ocultarRuido}
                  onClick={() => setOcultarRuido((prev) => !prev)}
                >
                  {ocultarRuido
                    ? "Mostrar ruido conocido"
                    : "Ocultar ruido conocido"}
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {firmasVisibles.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                {ocultarRuido
                  ? "Todos los eventos visibles en el top corresponden a ruido estructural conocido."
                  : "No se registraron eventos en el período seleccionado."}
              </p>
            ) : (
              <ul className="flex flex-col divide-y rounded-xl border">
                {firmasVisibles.map((fila, indice) => (
                  <li
                    key={`${fila.firma}-${indice}`}
                    className={`flex flex-col gap-1.5 px-4 py-3 ${
                      fila.ruido_conocido ? "bg-muted/25 text-muted-foreground" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-medium text-foreground break-all">
                          {fila.firma ?? "Sin mensaje"}
                        </span>
                        {fila.ruido_conocido ? (
                          <TooltipHint content="Evento técnico recurrente ya identificado que no requiere intervención manual.">
                            <Badge variant="outline">
                              Ruido estructural conocido
                            </Badge>
                          </TooltipHint>
                        ) : null}
                      </div>
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-foreground">
                        {fmtPct(fila.pct)} ({fmtNum(fila.eventos)})
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${
                          fila.ruido_conocido
                            ? "bg-muted-foreground/35"
                            : "bg-primary/70"
                        }`}
                        style={{
                          width: `${Math.min(100, Math.max(1, fila.pct ?? 0))}%`,
                        }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground">
                      Categoría: {fila.tipo ?? "—"} ·{" "}
                      {fmtFechaCorta(fila.primera)} →{" "}
                      {fmtFechaCorta(fila.ultima)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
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
            setDetalleSucursal(null);
            setDetalleDatos([]);
          }
          setDetalleAbierto(nextOpen);
        }}
      >
        <SheetContent side="right" className="w-full sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>
              Comprobantes pendientes — Sucursal {detalleSucursal ?? ""}
            </SheetTitle>
            <SheetDescription>
              {detalleDatos.length} comprobante{detalleDatos.length !== 1 ? "s" : ""} pendiente{detalleDatos.length !== 1 ? "s" : ""} de envío a Intelisis
            </SheetDescription>
          </SheetHeader>
          {detalleCargando ? (
            <div className="flex items-center justify-center py-10">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
            </div>
          ) : detalleDatos.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              Sin comprobantes pendientes para esta sucursal.
            </div>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto">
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
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
