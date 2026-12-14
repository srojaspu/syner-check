import { useCallback, useEffect, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Copy01Icon,
  Database01Icon,
  RefreshIcon,
  TriangleAlertIcon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import {
  AuthError,
  RequestAbortedError,
} from "../api/client";
import { formatMoney } from "../api/format";
import {
  getObservabilidadAlertas,
  getObservabilidadFrescura,
  getObservabilidadResumen,
  type AlertaItem,
  type AlertasDatos,
  type Envoltura,
  type FrescuraDatos,
  type ResumenDatos,
} from "../api/observabilidad";
import { BandaFrescura } from "../components/observabilidad/BandaFrescura";
import { ListaAlertas } from "../components/observabilidad/ListaAlertas";
import { TarjetaKpi } from "../components/observabilidad/TarjetaKpi";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

interface ObservabilidadPageProps {
  onAuthFailure: () => void;
  /** La sección está en pantalla: si no, se pausa el auto-refresh. */
  activo?: boolean;
  /** Subruta del hash (`#/observabilidad/fe` -> `"fe"`). */
  vista?: string | null;
}

const numero = new Intl.NumberFormat("es-PE");

/** Subrutas cuyo detalle aún no está implementado (se anuncia, no se finge). */
const VISTAS_PENDIENTES: Record<string, string> = {
  fe: "Generador FE",
  sunat: "SUNAT",
  pos: "POS",
  alertas: "Historial de alertas",
};

function fmtNum(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return numero.format(value);
}

function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toLocaleString("es-PE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

function fmtHora(iso: string | Date): string {
  const fecha = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(fecha.getTime())) return "—";
  return fecha.toLocaleTimeString("es-PE", {
    hour: "2-digit",
    minute: "2-digit",
    // La hora operativa es la de Lima aunque el navegador esté en otra zona.
    timeZone: "America/Lima",
  });
}

function haceMinutos(fecha: Date | null, ahora: number): string {
  if (!fecha) return "—";
  const minutos = Math.max(0, Math.floor((ahora - fecha.getTime()) / 60000));
  if (minutos === 0) return "hace menos de 1 min";
  return `hace ${minutos} min`;
}

/**
 * Fallback de copiado para contextos no seguros (intranet por HTTP), donde
 * `navigator.clipboard` no está disponible o el navegador lo rechaza.
 */
function copiarConTextarea(texto: string): boolean {
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = texto;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(area);
  }
}

const ESTADOS_GLOBALES: Record<
  string,
  { etiqueta: string; clase: string }
> = {
  normal: {
    etiqueta: "Operación normal",
    clase:
      "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400",
  },
  atencion: {
    etiqueta: "Atención requerida",
    clase:
      "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400",
  },
  critico: {
    etiqueta: "Crítico",
    clase: "border-destructive/40 bg-destructive/5 text-destructive",
  },
};

/** Resumen en Markdown (sin PII) listo para Teams/correo. */
export function resumenMarkdown(
  datos: ResumenDatos,
  alertas: AlertaItem[],
  generadoEn: string,
): string {
  const estado =
    ESTADOS_GLOBALES[datos.estado_global]?.etiqueta ?? datos.estado_global;
  const riesgoTotal =
    datos.fe.importe_riesgo + datos.pos.no_enviados_importe;
  const lineas: string[] = [
    `# Observabilidad — ${estado}`,
    `Generado: ${generadoEn}`,
    `Riesgo en S/: ${formatMoney(riesgoTotal, "PEN")} (FE ${formatMoney(
      datos.fe.importe_riesgo,
      "PEN",
    )} + POS ${formatMoney(datos.pos.no_enviados_importe, "PEN")})`,
    "",
    `- FE hoy: ${fmtNum(datos.fe.ejecuciones)} ejecuciones · ${
      datos.fe.errores
    } errores · ${datos.fe.incidencias_activas} incidencias activas`,
    `- SUNAT 7d: ${fmtNum(datos.sunat.llamadas)} llamadas · ${fmtPct(
      datos.sunat.pct_429,
    )} 429 · ${datos.sunat.trabajos_error} trabajos con error`,
    `- POS: ${fmtNum(datos.pos.pendientes)} pendientes (${
      datos.pos.mas_antiguo_dias ?? "—"
    } días) · ${fmtNum(datos.pos.no_enviados_docs)} docs sin enviar · ${formatMoney(
      datos.pos.no_enviados_importe,
      "PEN",
    )}`,
    `- Worker: ${datos.worker.estado ?? "—"} (${
      datos.worker.min_sin_latido ?? "—"
    } min sin latido) · diario ${
      datos.worker.diario_activo ? "activo" : "apagado"
    }`,
    "",
    `## Alertas abiertas (${alertas.length})`,
  ];
  if (alertas.length === 0) {
    lineas.push("- Sin alertas abiertas.");
  } else {
    for (const alerta of alertas) {
      const accion = alerta.accion_sugerida
        ? ` — Acción: ${alerta.accion_sugerida}`
        : "";
      lineas.push(
        `- [${alerta.severidad.toUpperCase()}] ${alerta.mensaje}${accion}`,
      );
    }
  }
  return lineas.join("\n");
}

export default function ObservabilidadPage({
  onAuthFailure,
  activo = true,
  vista = null,
}: ObservabilidadPageProps) {
  const vistaPendiente = vista ? VISTAS_PENDIENTES[vista] : undefined;

  const [resumen, setResumen] = useState<Envoltura<ResumenDatos> | null>(null);
  const [frescura, setFrescura] = useState<Envoltura<FrescuraDatos> | null>(
    null,
  );
  const [alertas, setAlertas] = useState<Envoltura<AlertasDatos> | null>(null);
  const [cargando, setCargando] = useState(true);
  const [errorResumen, setErrorResumen] = useState<string | null>(null);
  const [errorFrescura, setErrorFrescura] = useState<string | null>(null);
  const [errorAlertas, setErrorAlertas] = useState<string | null>(null);
  const [actualizadoEn, setActualizadoEn] = useState<Date | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [tick, setTick] = useState(0);

  const recargar = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (vistaPendiente) {
      // Vista en construcción: no se intenta cargar datos, se muestra solo el aviso.
      setCargando(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const manejar = (
      err: unknown,
      setError: (mensaje: string | null) => void,
      fallback: string,
    ) => {
      if (err instanceof AuthError) {
        onAuthFailure();
        return;
      }
      if (err instanceof RequestAbortedError) return;
      setError(err instanceof Error ? err.message : fallback);
    };

    setCargando(true);
    setErrorResumen(null);
    setErrorFrescura(null);
    setErrorAlertas(null);

    void (async () => {
      const [r, f, a] = await Promise.allSettled([
        getObservabilidadResumen(signal),
        getObservabilidadFrescura(signal),
        getObservabilidadAlertas({ estado: "abierta", limit: 20 }, signal),
      ]);
      if (signal.aborted) return;
      if (r.status === "fulfilled") setResumen(r.value);
      else
        manejar(r.reason, setErrorResumen, "No se pudo cargar el resumen.");
      if (f.status === "fulfilled") setFrescura(f.value);
      else
        manejar(f.reason, setErrorFrescura, "No se pudo cargar la frescura.");
      if (a.status === "fulfilled") setAlertas(a.value);
      else
        manejar(a.reason, setErrorAlertas, "No se pudieron cargar las alertas.");
      // Solo se marca como actualizado si algo se refrescó de verdad.
      if ([r, f, a].some((resultado) => resultado.status === "fulfilled")) {
        setActualizadoEn(new Date());
        setAhora(Date.now());
      }
      setCargando(false);
    })();

    return () => controller.abort();
  }, [tick, onAuthFailure]);

  // Auto-refresh cada 60 s solo con la sección visible y en pantalla.
  useEffect(() => {
    if (!activo) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setTick((n) => n + 1);
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [activo]);

  if (vistaPendiente) {
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <CardContent className="flex flex-col items-start gap-2">
            <h1 className="text-base font-medium">
              {vistaPendiente}: vista en construcción
            </h1>
            <p className="text-sm text-muted-foreground">
              El detalle de esta vista aún no está disponible. Por ahora los
              indicadores clave están en la torre.
            </p>
            <a
              href="#/observabilidad"
              className="text-sm font-medium underline-offset-4 hover:underline"
            >
              Volver a la torre
            </a>
          </CardContent>
        </Card>
      </div>
    );
  }

  const datos = resumen?.datos ?? null;
  const alertasItems = alertas?.datos.items ?? [];
  const avisos = resumen?.avisos ?? [];

  async function copiarResumen() {
    if (!datos || !resumen) return;
    const texto = resumenMarkdown(datos, alertasItems, resumen.generado_en);
    try {
      let copiado = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(texto);
          copiado = true;
        } catch {
          copiado = false;
        }
      }
      if (!copiado) copiado = copiarConTextarea(texto);
      if (!copiado) throw new Error("clipboard unavailable");
      toast.success("Resumen copiado");
    } catch {
      toast.error("No se pudo copiar el resumen");
    }
  }

  const estadoGlobal = datos
    ? (ESTADOS_GLOBALES[datos.estado_global] ?? {
        etiqueta: datos.estado_global,
        clase: "border-muted bg-muted/40 text-muted-foreground",
      })
    : null;

  const riesgoTotal = datos
    ? datos.fe.importe_riesgo + datos.pos.no_enviados_importe
    : 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 border-b pb-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <HugeiconsIcon
              icon={Database01Icon}
              size={20}
              strokeWidth={2}
              aria-hidden
            />
            <h1 className="text-xl font-semibold tracking-tight">
              Observabilidad
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Torre de control operativa · solo lectura
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {cargando
              ? "Actualizando…"
              : `Actualizado ${haceMinutos(actualizadoEn, ahora)}${
                  resumen ? ` · datos al ${fmtHora(resumen.generado_en)}` : ""
                }`}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={recargar}
            disabled={cargando}
          >
            <HugeiconsIcon
              icon={RefreshIcon}
              size={14}
              strokeWidth={2}
              aria-hidden
              className={cargando ? "animate-spin" : undefined}
            />
            Actualizar
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void copiarResumen()}
            disabled={!datos || !resumen}
          >
            <HugeiconsIcon
              icon={Copy01Icon}
              size={14}
              strokeWidth={2}
              aria-hidden
            />
            Copiar resumen
          </Button>
        </div>
      </div>

      <BandaFrescura
        fuentes={frescura?.datos.fuentes ?? []}
        cargando={cargando && !frescura}
      />
      {errorFrescura ? (
        <Alert variant="destructive">
          <AlertTitle>Frescura no disponible</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{errorFrescura}</span>
            <Button type="button" variant="outline" size="sm" onClick={recargar}>
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {avisos.length > 0 ? (
        <ul className="flex flex-col gap-1 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-700 dark:text-amber-400">
          {avisos.map((aviso) => (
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

      {errorResumen && !datos ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-2">
            <p className="text-sm font-medium">No se pudo cargar la torre</p>
            <p className="text-sm text-muted-foreground">{errorResumen}</p>
            <Button type="button" variant="outline" size="sm" onClick={recargar}>
              Reintentar
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {cargando && !datos ? (
        <div
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
          role="status"
          aria-busy="true"
          aria-label="Cargando métricas"
        >
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : null}

      {datos && estadoGlobal ? (
        <>
          <div
            className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border px-4 py-3 ${estadoGlobal.clase}`}
            role="status"
          >
            <span className="text-sm font-semibold">
              Estado global: {estadoGlobal.etiqueta}
            </span>
            <span className="text-xs">
              Alertas: {datos.alertas.abiertas} abiertas ·{" "}
              {datos.alertas.critica} crítica(s) · {datos.alertas.alta} alta(s) ·{" "}
              {datos.alertas.media} media(s)
            </span>
            <span className="text-xs">
              {formatMoney(riesgoTotal, "PEN")} en riesgo (FE + POS)
            </span>
            {datos.fuentes_degradadas > 0 ? (
              <span className="text-xs">
                {datos.fuentes_degradadas} fuente(s) degradada(s)
              </span>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <TarjetaKpi
              titulo="FE hoy"
              valor={`${fmtNum(datos.fe.ejecuciones)} ejec.`}
              delta={
                datos.fe.delta_ejecuciones_pct === null
                  ? null
                  : {
                      texto: `${datos.fe.delta_ejecuciones_pct > 0 ? "+" : ""}${fmtPct(
                        datos.fe.delta_ejecuciones_pct,
                      )} vs 7d ant.`,
                      tono: "neutro",
                    }
              }
              subtexto={`${fmtNum(datos.fe.errores)} err · ${fmtNum(
                datos.fe.incidencias_activas,
              )} inc. activas · ${formatMoney(
                datos.fe.importe_riesgo,
                "PEN",
              )} en riesgo`}
              severidad={datos.fe.bloqueos_activos > 0 ? "atencion" : "neutro"}
              href="#/observabilidad/fe"
              ayuda={`Última ejecución: ${
                datos.fe.ultimo ? fmtHora(datos.fe.ultimo) : "sin dato"
              } · ${fmtNum(datos.fe.omitidos)} omitidos · ${
                datos.fe.zombis_historicos
              } zombis históricos`}
            />

            <TarjetaKpi
              titulo="SUNAT (7d)"
              valor={`${fmtNum(datos.sunat.llamadas)} llam.`}
              delta={
                datos.sunat.delta_pct_429_pp === null
                  ? null
                  : {
                      texto: `${datos.sunat.delta_pct_429_pp > 0 ? "+" : ""}${datos.sunat.delta_pct_429_pp.toLocaleString(
                        "es-PE",
                        { maximumFractionDigits: 2 },
                      )} pp 429`,
                      tono:
                        datos.sunat.delta_pct_429_pp > 0
                          ? "negativo"
                          : datos.sunat.delta_pct_429_pp < 0
                            ? "positivo"
                            : "neutro",
                    }
              }
              subtexto={`${fmtPct(datos.sunat.pct_429)} 429 · ${
                datos.sunat.trabajos_error
              } trabajos con error (${
                datos.sunat.pct_error_docs === null
                  ? "—"
                  : fmtPct(datos.sunat.pct_error_docs)
              } docs)`}
              severidad={datos.sunat.trabajos_error > 0 ? "atencion" : "neutro"}
              href="#/observabilidad/sunat"
              ayuda="Tasa 429 es el porcentaje de llamadas limitadas por el validador; el detalle de sondeos y causa raíz está en la vista SUNAT."
            />

            <TarjetaKpi
              titulo="POS"
              valor={`${fmtNum(datos.pos.pendientes)} pend.`}
              delta={
                datos.pos.delta_pendientes_7d === null
                  ? null
                  : {
                      texto: `${datos.pos.delta_pendientes_7d > 0 ? "+" : ""}${fmtNum(
                        datos.pos.delta_pendientes_7d,
                      )} vs 7d ant.`,
                      tono:
                        datos.pos.delta_pendientes_7d > 0
                          ? "negativo"
                          : datos.pos.delta_pendientes_7d < 0
                            ? "positivo"
                            : "neutro",
                    }
              }
              subtexto={`${
                datos.pos.mas_antiguo_dias ?? "—"
              } días · ${fmtNum(
                datos.pos.no_enviados_docs,
              )} docs sin enviar · ${formatMoney(
                datos.pos.no_enviados_importe,
                "PEN",
              )}`}
              severidad={datos.pos.mas_antiguo_dias !== null ? "atencion" : "neutro"}
              href="#/observabilidad/pos"
              ayuda={`${fmtNum(
                datos.pos.no_enviados,
              )} líneas sin enviar en ${datos.pos.sucursales_afectadas} sucursal(es)`}
            />

            <TarjetaKpi
              titulo="Libros & Worker"
              valor={datos.worker.estado ?? null}
              subtexto={
                <>
                  Sin latido: {datos.worker.min_sin_latido ?? "—"} min · Diario{" "}
                  {datos.worker.diario_activo ? "activo" : "apagado"} ·{" "}
                  {datos.libros.ple_error} PLE error ·{" "}
                  {datos.libros.sire_estancadas} SIRE estanc.
                </>
              }
              severidad={
                datos.worker.min_sin_latido !== null &&
                datos.worker.min_sin_latido > 15
                  ? "critico"
                  : "neutro"
              }
              ayuda="Estado del worker de reenvío y del proceso diario; libros y SIRE son indicadores de la carga del mart."
            />
          </div>
        </>
      ) : null}

      {errorResumen && datos ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudo refrescar la torre</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{errorResumen}</span>
            <Button type="button" variant="outline" size="sm" onClick={recargar}>
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {errorAlertas && !alertas ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-2">
            <p className="text-sm font-medium">No se pudieron cargar las alertas</p>
            <p className="text-sm text-muted-foreground">{errorAlertas}</p>
            <Button type="button" variant="outline" size="sm" onClick={recargar}>
              Reintentar
            </Button>
          </CardContent>
        </Card>
      ) : alertas ? (
        <ListaAlertas
          items={alertasItems}
          hrefHistorial="#/observabilidad/alertas"
        />
      ) : null}
    </div>
  );
}
