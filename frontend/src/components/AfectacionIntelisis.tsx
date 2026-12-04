import { useMemo, useState, type ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { InformationCircleIcon, Loading02Icon } from "@hugeicons/core-free-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TooltipHint } from "./TooltipHint";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  AfectacionEstado,
  AfectacionLinea,
  AfectacionTransito,
  AfectacionVenta,
} from "../api/types";

const ESTADO: Record<
  AfectacionEstado,
  {
    label: string;
    variant: "default" | "secondary" | "outline" | "destructive";
    className?: string;
    desc: string;
  }
> = {
  concluida: {
    label: "Concluida",
    variant: "default",
    desc: "Afectada y concluida en el ERP.",
  },
  pendiente: {
    label: "Pendiente",
    variant: "outline",
    className:
      "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    desc: "Afectada parcialmente: falta concluir en el ERP.",
  },
  sin_afectar: {
    label: "Sin afectar",
    variant: "secondary",
    desc: "Sin movimiento de venta: no llegó a afectarse.",
  },
  cancelada: {
    label: "Cancelada",
    variant: "outline",
    className: "text-muted-foreground",
    desc: "Cancelada en el ERP.",
  },
  desconocida: {
    label: "Sin dato",
    variant: "outline",
    desc: "No se pudo clasificar el estatus.",
  },
};

const CAUSA_LABEL: Record<string, string> = {
  transito_pendiente: "Tránsito pendiente",
  lote_fuera_almacen: "Lote fuera del almacén",
  sin_stock_lote: "Sin existencia en almacén",
  error_afectacion: "Error de afectación",
  sin_intentos: "Nunca se intentó afectar",
  parcial: "Afectación parcial",
  ok: "Sin problemas",
  desconocida: "Sin clasificar",
};

const AMBER_BADGE_CLASS =
  "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400";

function formatearCantidad(valor: number): string {
  return Number.isInteger(valor) ? String(valor) : String(Number(valor.toFixed(4)));
}

function esLineaSinStock(linea: AfectacionLinea): boolean {
  if (typeof linea.sin_stock === "boolean") return linea.sin_stock;
  return !linea.existe_en_almacen || linea.existencia < linea.cantidad;
}

function TransitosTooltip({ transitos }: { transitos: AfectacionTransito[] }) {
  const titulo =
    transitos.length === 1
      ? "Tránsito pendiente"
      : `${transitos.length} tránsitos pendientes`;

  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium text-foreground">{titulo}</p>
      <ul className="flex flex-col gap-1.5">
        {transitos.map((t) => (
          <li
            key={`${t.id_inv}-${t.serie_lote}`}
            className="flex flex-col gap-0.5"
          >
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] font-medium tabular-nums text-foreground">
                {t.mov_id || `#${t.id_inv}`}
              </span>
              <Badge
                variant="outline"
                className={
                  t.coincide_lote ? AMBER_BADGE_CLASS : "text-muted-foreground"
                }
              >
                {t.coincide_lote ? "Mismo lote" : "Otro lote"}
              </Badge>
            </span>
            <span className="text-muted-foreground">
              {[
                t.almacen_origen ? `Desde ${t.almacen_origen}` : "",
                t.fecha_emision,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="text-muted-foreground">
              Lote {t.serie_lote || "—"} · +
              {formatearCantidad(t.cantidad)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EstadoAlmacenBadge({ linea }: { linea: AfectacionLinea }) {
  if (!linea.existe_en_almacen) {
    return <Badge variant="destructive">No</Badge>;
  }
  if (esLineaSinStock(linea)) {
    return (
      <Badge variant="destructive">
        {linea.existencia > 0 ? "Insuf." : "Sin stock"}
      </Badge>
    );
  }
  return <Badge variant="secondary">Sí</Badge>;
}

function TransitoCelda({
  linea,
  transitosDisponibles,
}: {
  linea: AfectacionLinea;
  transitosDisponibles?: boolean;
}) {
  const sinStock = esLineaSinStock(linea);
  const transitos = linea.transitos_pendientes ?? [];

  if (transitosDisponibles === false && sinStock) {
    return (
      <span className="text-xs text-muted-foreground">Sin permiso</span>
    );
  }
  if (!transitos.length) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  const cantMismoLote =
    linea.cantidad_en_transito_lote ??
    transitos
      .filter((t) => t.coincide_lote)
      .reduce((acc, t) => acc + t.cantidad, 0);
  const cantArticulo =
    linea.cantidad_en_transito_articulo ??
    transitos.reduce((acc, t) => acc + t.cantidad, 0);
  const primero = transitos[0];

  if (cantMismoLote > 0) {
    return (
      <TooltipHint
        render={<div className="flex cursor-help flex-col gap-0.5 text-left" />}
        content={<TransitosTooltip transitos={transitos} />}
      >
        <Badge variant="outline" className={`w-fit ${AMBER_BADGE_CLASS}`}>
          Mismo lote · +{formatearCantidad(cantMismoLote)}
        </Badge>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {primero.mov_id}
          {transitos.length > 1 ? ` (+${transitos.length - 1})` : ""}
        </span>
      </TooltipHint>
    );
  }

  return (
    <TooltipHint
      render={<div className="flex cursor-help flex-col gap-0.5 text-left" />}
      content={<TransitosTooltip transitos={transitos} />}
    >
      <Badge variant="outline" className="w-fit text-muted-foreground">
        Otro lote · +{formatearCantidad(cantArticulo)}
      </Badge>
      <span className="text-[11px] text-muted-foreground tabular-nums">
        {primero.mov_id}
        {transitos.length > 1 ? ` (+${transitos.length - 1})` : ""}
      </span>
    </TooltipHint>
  );
}

function fecha(valor?: string | null): string {
  if (!valor) return "—";
  return valor.replace("T", " ").slice(0, 19);
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{value ?? "—"}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Usuario({ nombre, codigo }: { nombre?: string; codigo?: string }) {
  if (!nombre && !codigo) return <>—</>;
  return (
    <span className="flex flex-col">
      <span>{nombre || codigo}</span>
      {nombre && codigo ? (
        <span className="text-xs font-normal text-muted-foreground">
          {codigo}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Ficha compartida por las pestanas SynerPos e Intelisis UFE.
 *
 * Responde "por que esta sin afectar / pendiente": estado del ERP, motivo de
 * la bitacora, intentos con su usuario y lineas cuyo lote no existe en el
 * almacen del documento.
 */
export function AfectacionIntelisis({
  data,
  loading = false,
  error = null,
}: {
  data: AfectacionVenta | null;
  loading?: boolean;
  error?: string | null;
}) {
  const [verTodos, setVerTodos] = useState(false);
  const intentos = useMemo(
    () => data?.intentos_detalle ?? [],
    [data?.intentos_detalle],
  );

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <HugeiconsIcon
          icon={Loading02Icon}
          size={16}
          strokeWidth={2}
          className="animate-spin"
          aria-hidden
        />
        Cargando afectación…
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  if (!data) {
    return (
      <p className="text-sm text-muted-foreground">
        No hay datos de afectación para este documento.
      </p>
    );
  }

  if (!data.disponible) {
    return (
      <Alert variant="warning">
        <AlertDescription>
          No se pudo leer la afectación en Intelisis.
          {data.detalle ? ` ${data.detalle}` : ""}
        </AlertDescription>
      </Alert>
    );
  }

  const estado = ESTADO[data.estado ?? "desconocida"] ?? ESTADO.desconocida;
  const lineas = data.lineas ?? [];
  const transitos = data.transitos_pendientes ?? [];
  const tieneTransitoMismoLote = transitos.some((t) => t.coincide_lote);
  const problemas = data.lineas_con_problema ?? 0;
  const visibles = verTodos ? intentos : intentos.slice(0, 5);
  const mostrarFallo =
    data.ultimo_fallo_ok !== null &&
    data.ultimo_fallo_ok !== undefined &&
    data.estado !== "concluida";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <TooltipHint content={estado.desc}>
          <Badge variant={estado.variant} className={estado.className}>
            {estado.label}
          </Badge>
        </TooltipHint>
        {data.causa && CAUSA_LABEL[data.causa] ? (
          <Badge
            variant="outline"
            className={
              data.causa === "transito_pendiente" ? AMBER_BADGE_CLASS : undefined
            }
          >
            {CAUSA_LABEL[data.causa]}
          </Badge>
        ) : null}
        {data.movimiento_generado === true ? (
          <Badge variant="secondary">Movimiento VTAS generado</Badge>
        ) : data.movimiento_generado === false ? (
          <Badge variant="outline">Sin movimiento VTAS</Badge>
        ) : (
          <Badge variant="outline">Movimiento VTAS: sin dato</Badge>
        )}
      </div>

      {data.diagnostico ? (
        <p className="text-sm leading-relaxed">{data.diagnostico}</p>
      ) : null}

      {data.faltantes && data.faltantes.length ? (
        <Alert variant="warning">
          <AlertDescription>
            Falta permiso de lectura sobre{" "}
            <b>{data.faltantes.join(", ")}</b>: el detalle puede estar
            incompleto. El script está en{" "}
            <code>qa/afectacion_grants.sql</code>.
          </AlertDescription>
        </Alert>
      ) : null}

      {mostrarFallo ? (
        <Alert variant={data.ultimo_fallo_tipo === "ERROR" ? "destructive" : "warning"}>
          <AlertDescription>
            <span className="font-medium">
              Código {data.ultimo_fallo_ok}
            </span>
            {data.ultimo_fallo_tipo ? ` · ${data.ultimo_fallo_tipo}` : ""}
            {data.ultimo_fallo_motivo
              ? `: ${data.ultimo_fallo_motivo}`
              : ""}
            {data.ultimo_fallo_ref ? (
              <span className="block text-xs text-muted-foreground">
                {data.ultimo_fallo_ref}
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field
          label="Intentos"
          value={
            data.intentos === 0
              ? "0"
              : `${data.intentos}${data.intentos_fallidos ? ` (${data.intentos_fallidos} fallidos)` : ""}`
          }
        />
        <Field label="Último intento" value={fecha(data.ultimo_intento)} />
        <Field
          label="Responsable"
          value={
            <Usuario
              nombre={data.ultimo_usuario_nombre}
              codigo={data.ultimo_usuario}
            />
          }
        />
        <Field label="Registro ERP" value={fecha(data.fecha_registro)} />
        <Field label="Conclusión ERP" value={fecha(data.fecha_conclusion)} />
        <Field
          label="Almacén"
          value={`${data.sucursal ?? "—"} · ${data.almacen || "—"}`}
        />
      </dl>

      <Section title={`Lotes / series (${lineas.length})`}>
        {data.lineas_disponibles === false ? (
          <p className="text-sm text-muted-foreground">
            No se pudieron leer las líneas (falta permiso sobre SerieLote).
          </p>
        ) : lineas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            La venta no tiene líneas con lote/serie registradas.
          </p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Artículo</TableHead>
                  <TableHead>Lote / serie</TableHead>
                  <TableHead>Cant.</TableHead>
                  <TableHead>En almacén</TableHead>
                  <TableHead>Existencia</TableHead>
                  <TableHead>Tránsito</TableHead>
                  <TableHead>Está en</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lineas.map((linea) => (
                  <TableRow key={`${linea.renglon}-${linea.articulo}-${linea.serie_lote}`}>
                    <TableCell>{linea.articulo || "—"}</TableCell>
                    <TableCell>{linea.serie_lote || "—"}</TableCell>
                    <TableCell className="tabular-nums">
                      {linea.cantidad}
                    </TableCell>
                    <TableCell>
                      <EstadoAlmacenBadge linea={linea} />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {linea.existencia}
                    </TableCell>
                    <TableCell>
                      <TransitoCelda
                        linea={linea}
                        transitosDisponibles={data.transitos_disponibles}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {linea.sucursales_con_lote ? (
                        <TooltipHint
                          render={
                            <span className="block max-w-40 cursor-help truncate text-left" />
                          }
                          content={
                            <div className="flex flex-col gap-1">
                              <p className="font-medium text-foreground">
                                Lote disponible en otras sucursales
                              </p>
                              <p className="text-muted-foreground">
                                {linea.sucursales_con_lote}
                              </p>
                            </div>
                          }
                        >
                          {linea.sucursales_con_lote}
                        </TooltipHint>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {problemas > 0 ? (
              <p className="text-xs text-muted-foreground">
                {problemas === 1
                  ? "1 línea no tiene existencia suficiente en este almacén."
                  : `${problemas} líneas no tienen existencia suficiente en este almacén.`}
              </p>
            ) : null}
            {data.transitos_disponibles === false ? (
              <p className="text-xs text-muted-foreground">
                No se pudieron validar tránsitos pendientes (falta permiso sobre
                Inv/InvD).
              </p>
            ) : null}
          </>
        )}
      </Section>

      {transitos.length > 0 ? (
        <Section
          title={`Tránsitos pendientes hacia ${data.almacen || "este almacén"} (${transitos.length})`}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tránsito</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead>Origen</TableHead>
                <TableHead>Artículo</TableHead>
                <TableHead>Lote</TableHead>
                <TableHead>Cant.</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transitos.map((t) => (
                <TableRow
                  key={`${t.id_inv}-${t.articulo ?? ""}-${t.serie_lote}-${t.coincide_lote ? "1" : "0"}`}
                >
                  <TableCell className="font-medium tabular-nums">
                    {t.mov_id || `#${t.id_inv}`}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {t.fecha_emision || "—"}
                  </TableCell>
                  <TableCell>{t.almacen_origen || "—"}</TableCell>
                  <TableCell>{t.articulo || "—"}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span>{t.serie_lote || "—"}</span>
                      <Badge
                        variant="outline"
                        className={
                          t.coincide_lote
                            ? AMBER_BADGE_CLASS
                            : "text-muted-foreground"
                        }
                      >
                        {t.coincide_lote ? "Mismo lote" : "Otro lote"}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums">{t.cantidad}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            {tieneTransitoMismoLote
              ? "Los tránsitos marcados como «Mismo lote» traen el lote exacto de la venta; al afectarlos en Intelisis el stock ingresará al almacén y la venta podrá concluirse."
              : "Estos tránsitos traen el mismo artículo pero un lote distinto: afectarlos no cubrirá el lote registrado en la venta sin ajustarlo."}
          </p>
        </Section>
      ) : null}

      <Section title={`Intentos de afectación (${data.intentos ?? 0})`}>
        {data.intentos_disponibles === false ? (
          <p className="text-sm text-muted-foreground">
            No se pudo leer la bitácora de afectación (falta permiso sobre
            AfectarBitacora).
          </p>
        ) : intentos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin intentos de afectación registrados.
          </p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Usuario</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Código</TableHead>
                  <TableHead>Motivo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibles.map((intento) => (
                  <TableRow key={intento.id}>
                    <TableCell className="tabular-nums">
                      {fecha(intento.fecha)}
                    </TableCell>
                    <TableCell>
                      <Usuario
                        nombre={intento.usuario_nombre}
                        codigo={intento.usuario}
                      />
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={intento.exito ? "secondary" : "destructive"}
                      >
                        {intento.exito ? "OK" : "Falló"}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {intento.ok ?? "—"}
                    </TableCell>
                    <TableCell>
                      {intento.motivo || intento.referencia ? (
                        <TooltipHint
                          render={
                            <span className="block max-w-52 cursor-help truncate text-left" />
                          }
                          content={
                            <div className="flex flex-col gap-1">
                              {intento.motivo ? (
                                <p className="font-medium text-foreground">
                                  {intento.motivo}
                                </p>
                              ) : null}
                              {intento.referencia ? (
                                <p className="font-mono text-[11px] text-muted-foreground break-words">
                                  {intento.referencia}
                                </p>
                              ) : null}
                            </div>
                          }
                        >
                          {intento.motivo || intento.referencia}
                        </TooltipHint>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {intentos.length > 5 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-fit"
                onClick={() => setVerTodos((prev) => !prev)}
              >
                {verTodos
                  ? "Ver menos"
                  : `Ver todos (${intentos.length})`}
              </Button>
            ) : null}
          </>
        )}
      </Section>

      <p className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
        <span className="mt-0.5 shrink-0">
          <HugeiconsIcon
            icon={InformationCircleIcon}
            size={13}
            strokeWidth={2}
            aria-hidden
          />
        </span>
        El responsable es el usuario que ejecutó la afectación en Intelisis;
        las filas con "Falló" dejaron su código en AfectarBitacora.
      </p>
    </div>
  );
}
