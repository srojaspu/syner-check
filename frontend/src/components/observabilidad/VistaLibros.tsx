import { useMemo, useState } from "react";
import { getObservabilidadLibros } from "../../api/observabilidad";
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
import { AvisosBloque, CargandoBloque, ErrorBloque } from "./Estados";
import { FiltroRango, type DiasRango } from "./FiltroRango";
import { estadoLibroPle, plural } from "./etiquetas";
import {
  fmtFechaHora,
  fmtNum,
  fmtPeriodo,
  fmtSegundos,
  rangoDeDias,
} from "./formato";

const CLASE_ESTADO_PLE = {
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  alerta:
    "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  critico: "border-destructive/35 bg-destructive/10 text-destructive",
  neutro: "border-border bg-muted text-muted-foreground",
} as const;

export function VistaLibros({
  onAuthFailure,
  tick,
}: {
  onAuthFailure: () => void;
  tick: number;
}) {
  const [dias, setDias] = useState<DiasRango>(30);
  const rango = useMemo(() => rangoDeDias(dias), [dias]);

  const libros = useObservabilidadRecurso(
    (signal) => getObservabilidadLibros(rango, signal),
    [rango.desde, rango.hasta, tick],
    onAuthFailure,
    "No se pudieron cargar los libros electrónicos y SIRE.",
  );

  const datos = libros.datos?.datos;

  const resumen = useMemo(() => {
    const totalPle = (datos?.ple ?? []).reduce(
      (acc, f) => acc + f.ejecuciones,
      0,
    );
    const pleError = (datos?.ple ?? [])
      .filter((f) => (f.estado ?? "").toUpperCase().includes("ERROR"))
      .reduce((acc, f) => acc + f.ejecuciones, 0);
    const sireEstancadas = (datos?.sire ?? []).filter((f) => f.estancada).length;
    const maxAntiguedad = (datos?.sire ?? []).reduce<number | null>(
      (max, f) => {
        if (f.dias_estancada === null) return max;
        return max === null ? f.dias_estancada : Math.max(max, f.dias_estancada);
      },
      null,
    );
    return { totalPle, pleError, sireEstancadas, maxAntiguedad };
  }, [datos]);

  return (
    <div className="flex flex-col gap-6">
      <FiltroRango dias={dias} onChange={setDias} rango={rango} />

      <AvisosBloque avisos={libros.datos?.avisos ?? []} />

      {libros.error ? (
        <ErrorBloque
          titulo="Libros y SIRE no disponibles"
          mensaje={libros.error}
          onReintentar={libros.recargar}
        />
      ) : libros.cargando && !datos ? (
        <CargandoBloque alto="h-32" />
      ) : datos ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Ejecuciones PLE
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(resumen.totalPle)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card
              className={
                resumen.pleError > 0 ? "border-destructive/40 bg-destructive/5" : ""
              }
            >
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Ejecuciones PLE con error
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(resumen.pleError)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card
              className={
                resumen.sireEstancadas > 0
                  ? "border-amber-500/40 bg-amber-500/5"
                  : ""
              }
            >
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Cargas SIRE detenidas
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {fmtNum(resumen.sireEstancadas)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  Mayor antigüedad SIRE
                </CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {resumen.maxAntiguedad === null
                    ? "—"
                    : plural(resumen.maxAntiguedad, "día", "días")}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Generación de libros electrónicos (PLE)
              </CardTitle>
              <CardDescription>
                Ejecuciones agrupadas por tipo de libro y resultado en el
                período seleccionado.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {datos.ple.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  No se registraron ejecuciones PLE en el período seleccionado.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <Table>
                    <TableCaption className="sr-only">
                      Ejecuciones de libros PLE por tipo y estado
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">Tipo de libro</TableHead>
                        <TableHead scope="col">Estado</TableHead>
                        <TableHead scope="col" className="text-right">
                          Ejecuciones
                        </TableHead>
                        <TableHead scope="col" className="text-right">
                          Duración promedio
                        </TableHead>
                        <TableHead scope="col">Última ejecución</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {datos.ple.map((fila, indice) => {
                        const est = estadoLibroPle(fila.estado);
                        return (
                          <TableRow key={`${fila.tipo}-${fila.estado}-${indice}`}>
                            <TableCell className="font-medium">
                              {fila.tipo ?? "—"}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={CLASE_ESTADO_PLE[est.tono]}
                              >
                                {est.etiqueta}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {fmtNum(fila.ejecuciones)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {fmtSegundos(fila.seg_prom)}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {fmtFechaHora(fila.ultimo)}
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

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Cargas SIRE con incidencia o detenidas ({fmtNum(datos.sire.length)})
              </CardTitle>
              <CardDescription>
                Ordenadas de mayor a menor antigüedad. Incluye todas las cargas
                no exitosas del histórico, independientemente del período
                seleccionado. Vista informativa de solo lectura; valide con
                Contabilidad antes de cerrar o reprocesar.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {datos.sire.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                  No existen cargas SIRE detenidas ni con error.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <Table>
                    <TableCaption className="sr-only">
                      Cargas SIRE no exitosas
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">ID de carga</TableHead>
                        <TableHead scope="col">Tipo</TableHead>
                        <TableHead scope="col">Período</TableHead>
                        <TableHead scope="col">Estado</TableHead>
                        <TableHead scope="col" className="text-right">
                          Procesados / Errores
                        </TableHead>
                        <TableHead scope="col">Fecha de carga</TableHead>
                        <TableHead scope="col" className="text-right">
                          Antigüedad
                        </TableHead>
                        <TableHead scope="col">Mensaje del proceso</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {datos.sire.map((fila) => (
                        <TableRow key={fila.id_carga}>
                          <TableCell className="font-medium tabular-nums">
                            #{fila.id_carga}
                          </TableCell>
                          <TableCell>{fila.tipo ?? "—"}</TableCell>
                          <TableCell className="tabular-nums">
                            {fmtPeriodo(fila.periodo)}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={
                                fila.estancada
                                  ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                                  : "border-destructive/35 bg-destructive/10 text-destructive"
                              }
                            >
                              {fila.estancada
                                ? "En proceso · detenida"
                                : (fila.estado ?? "Sin estado")}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fila.procesados === null
                              ? "—"
                              : fmtNum(fila.procesados)}{" "}
                            /{" "}
                            {fila.con_errores === null
                              ? "—"
                              : fmtNum(fila.con_errores)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {fmtFechaHora(fila.fecha_carga)}
                          </TableCell>
                          <TableCell className="text-right font-medium tabular-nums">
                            {fila.dias_estancada === null
                              ? "—"
                              : plural(fila.dias_estancada, "día", "días")}
                          </TableCell>
                          <TableCell className="max-w-[320px] whitespace-normal text-xs text-muted-foreground">
                            {fila.mensaje ?? "—"}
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
