import { useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { getObservabilidadAlmacen } from "../../api/observabilidad";
import { useObservabilidadRecurso } from "../../hooks/useObservabilidadRecurso";
import { Badge } from "@/components/ui/badge";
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
import { SerieBarras } from "./SerieBarras";
import { plural } from "./etiquetas";
import { fmtFechaCorta, fmtNum, rangoDeDias } from "./formato";

export function VistaAlmacen({
  onAuthFailure,
  tick,
}: {
  onAuthFailure: () => void;
  tick: number;
}) {
  const [dias, setDias] = useState<DiasRango>(30);
  const rango = useMemo(() => rangoDeDias(dias), [dias]);

  const almacen = useObservabilidadRecurso(
    (signal) => getObservabilidadAlmacen(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudo cargar la información de almacén y accesos.",
  );

  const datos = almacen.datos?.datos;

  const resumen = useMemo(() => {
    const totalLotes = (datos?.lotes ?? []).reduce((acc, f) => acc + f.lotes, 0);
    const fechasAnomalas = (datos?.lotes ?? []).reduce(
      (acc, f) => acc + f.venc_pre2000 + f.venc_lejanos,
      0,
    );
    const totalIntentos = (datos?.logins ?? []).reduce(
      (acc, f) => acc + f.intentos,
      0,
    );
    const diasPico = (datos?.logins ?? []).filter((f) => f.pico).length;
    return { totalLotes, fechasAnomalas, totalIntentos, diasPico };
  }, [datos]);

  // En tabla resulta más útil ver primero las fechas más recientes.
  const loginsRecientesPrimero = useMemo(
    () => [...(datos?.logins ?? [])].reverse(),
    [datos],
  );

  return (
    <div className="flex flex-col gap-6">
      <FiltroRango dias={dias} onChange={setDias} rango={rango} />

      <AvisosBloque avisos={almacen.datos?.avisos ?? []} />

      {almacen.error ? (
        <ErrorBloque
          titulo="Almacén y accesos no disponibles"
          mensaje={almacen.error}
          onReintentar={almacen.recargar}
        />
      ) : almacen.cargando && !datos ? (
        <CargandoBloque alto="h-32" />
      ) : datos ? (
        <>
          <div className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-xs text-sky-900 dark:text-sky-300">
            <HugeiconsIcon
              icon={InformationCircleIcon}
              size={14}
              strokeWidth={2}
              aria-hidden
              className="mt-0.5 shrink-0"
            />
            <span>{datos.nota}</span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Total de lotes registrados
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(resumen.totalLotes)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card
              className={
                resumen.fechasAnomalas > 0
                  ? "border-amber-500/40 bg-amber-500/5"
                  : ""
              }
            >
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Lotes con vencimiento anómalo
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(resumen.fechasAnomalas)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Intentos de acceso ({dias}d)
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(resumen.totalIntentos)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card
              className={
                resumen.diasPico > 0
                  ? "border-amber-500/40 bg-amber-500/5"
                  : ""
              }
            >
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Días con pico de fallos
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(resumen.diasPico)}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Inventario de lotes por estado
                {datos.lotes_dia
                  ? ` · corte al ${fmtFechaCorta(datos.lotes_dia)}`
                  : ""}
              </CardTitle>
              <CardDescription>
                Control de calidad de las fechas de vencimiento registradas en
                cada estado de lote.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {datos.lotes.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  Sin lotes registrados en el último corte disponible.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <Table>
                    <TableCaption className="sr-only">
                      Lotes de almacén por estado y calidad de fechas
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">Estado del lote</TableHead>
                        <TableHead scope="col" className="text-right">
                          Total de lotes
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          <TooltipHint content="Lotes cuya fecha de vencimiento registrada es anterior al año 2000.">
                            <span>Vencimiento &lt; 2000</span>
                          </TooltipHint>
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          <TooltipHint content="Lotes con fecha de vencimiento inusualmente lejana en el futuro.">
                            <span>Vencimiento lejano</span>
                          </TooltipHint>
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          Sin fecha de vencimiento
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {datos.lotes.map((fila, indice) => (
                        <TableRow key={`${fila.estado}-${indice}`}>
                          <TableCell className="font-medium">
                            {fila.estado ?? "(sin estado)"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtNum(fila.lotes)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fila.venc_pre2000 > 0 ? (
                              <Badge
                                variant="outline"
                                className="border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                              >
                                {fmtNum(fila.venc_pre2000)}
                              </Badge>
                            ) : (
                              "0"
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fila.venc_lejanos > 0 ? (
                              <Badge
                                variant="outline"
                                className="border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                              >
                                {fmtNum(fila.venc_lejanos)}
                              </Badge>
                            ) : (
                              "0"
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {fmtNum(fila.venc_nulos)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Intentos de inicio de sesión fallidos por día
              </CardTitle>
              <CardDescription>
                Los días que superan el umbral diario de fallos se resaltan como
                pico de atención.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {datos.logins.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  No se registraron intentos de inicio de sesión en el período
                  seleccionado.
                </p>
              ) : (
                <>
                  <SerieBarras
                    ariaLabel="Intentos de inicio de sesión fallidos por día"
                    unidad=" fallos"
                    puntos={datos.logins.map((fila) => ({
                      etiqueta: fmtFechaCorta(fila.dia),
                      valor: fila.fallos,
                      detalle: `${plural(fila.intentos, "intento", "intentos")}${
                        fila.pico ? " · Pico de fallos" : ""
                      }`,
                      tono: fila.pico ? "alerta" : "primario",
                    }))}
                  />
                  <div className="max-h-96 overflow-auto rounded-xl border">
                    <Table>
                      <TableCaption className="sr-only">
                        Intentos de inicio de sesión y fallos por día
                      </TableCaption>
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">Fecha</TableHead>
                          <TableHead scope="col" className="text-right">
                            Intentos totales
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            Fallos
                          </TableHead>
                          <TableHead scope="col" className="text-right">
                            Estado
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {loginsRecientesPrimero.map((fila, indice) => (
                          <TableRow key={`${fila.dia}-${indice}`}>
                            <TableCell className="tabular-nums">
                              {fmtFechaCorta(fila.dia)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {fmtNum(fila.intentos)}
                            </TableCell>
                            <TableCell className="text-right font-medium tabular-nums">
                              {fmtNum(fila.fallos)}
                            </TableCell>
                            <TableCell className="text-right">
                              {fila.pico ? (
                                <Badge
                                  variant="outline"
                                  className="border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                                >
                                  Pico de fallos
                                </Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">
                                  Normal
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
