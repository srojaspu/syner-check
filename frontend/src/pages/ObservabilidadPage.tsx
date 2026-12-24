import { useCallback, useEffect, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  CheckmarkCircle02Icon,
  Copy01Icon,
  Database01Icon,
  RefreshIcon,
  TriangleAlertIcon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { AuthError, RequestAbortedError } from "../api/client";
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
import { AvisosBloque } from "../components/observabilidad/Estados";
import { ListaAlertas } from "../components/observabilidad/ListaAlertas";
import { TarjetaKpi } from "../components/observabilidad/TarjetaKpi";
import { VistaAlertas } from "../components/observabilidad/VistaAlertas";
import { VistaAlmacen } from "../components/observabilidad/VistaAlmacen";
import { VistaFe } from "../components/observabilidad/VistaFe";
import { VistaLibros } from "../components/observabilidad/VistaLibros";
import { VistaPos } from "../components/observabilidad/VistaPos";
import { VistaSunat } from "../components/observabilidad/VistaSunat";
import {
  etiquetaEstadoWorker,
  ordenarAlertasPorSeveridad,
  plural,
  tituloRegla,
} from "../components/observabilidad/etiquetas";
import { fmtHora, fmtNum, fmtPct } from "../components/observabilidad/formato";
import { copiarTexto } from "../components/observabilidad/portapapeles";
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

const VISTAS_OPERATIVAS = [
  "fe",
  "sunat",
  "pos",
  "alertas",
  "libros",
  "almacen",
] as const;
type VistaOperativa = (typeof VISTAS_OPERATIVAS)[number] | "torre";

const SUBNAV: { vista: VistaOperativa; href: string; etiqueta: string }[] = [
  { vista: "torre", href: "#/observabilidad", etiqueta: "Resumen general" },
  {
    vista: "fe",
    href: "#/observabilidad/fe",
    etiqueta: "Facturación Electrónica",
  },
  { vista: "sunat", href: "#/observabilidad/sunat", etiqueta: "Validador SUNAT" },
  { vista: "pos", href: "#/observabilidad/pos", etiqueta: "POS e Integración" },
  {
    vista: "alertas",
    href: "#/observabilidad/alertas",
    etiqueta: "Alertas e historial",
  },
  { vista: "libros", href: "#/observabilidad/libros", etiqueta: "Libros y SIRE" },
  {
    vista: "almacen",
    href: "#/observabilidad/almacen",
    etiqueta: "Almacén y accesos",
  },
];

function haceMinutos(fecha: Date | null, ahora: number): string {
  if (!fecha) return "—";
  const minutos = Math.max(0, Math.floor((ahora - fecha.getTime()) / 60000));
  if (minutos === 0) return "hace menos de 1 min";
  return `hace ${minutos} min`;
}

const ESTADOS_GLOBALES: Record<
  string,
  { etiqueta: string; clase: string; esNormal: boolean }
> = {
  normal: {
    etiqueta: "Operación normal",
    clase:
      "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400",
    esNormal: true,
  },
  atencion: {
    etiqueta: "Atención requerida",
    clase:
      "border-amber-500/35 bg-amber-500/5 text-amber-800 dark:text-amber-300",
    esNormal: false,
  },
  critico: {
    etiqueta: "Estado crítico",
    clase: "border-destructive/40 bg-destructive/5 text-destructive",
    esNormal: false,
  },
};

function resumenDesgloseAlertas(alertas: ResumenDatos["alertas"]): string {
  const partes: string[] = [];
  if (alertas.critica > 0) {
    partes.push(plural(alertas.critica, "crítica", "críticas"));
  }
  if (alertas.alta > 0) {
    partes.push(plural(alertas.alta, "alta", "altas"));
  }
  if (alertas.media > 0) {
    partes.push(plural(alertas.media, "media", "medias"));
  }
  const base = plural(alertas.abiertas, "alerta activa", "alertas activas");
  return partes.length > 0 ? `${base} (${partes.join(", ")})` : base;
}

/** Resumen ejecutivo en Markdown (sin datos personales) listo para Teams o correo. */
export function resumenMarkdown(
  datos: ResumenDatos,
  alertas: AlertaItem[],
  generadoEn: string,
): string {
  const estado =
    ESTADOS_GLOBALES[datos.estado_global]?.etiqueta ?? datos.estado_global;
  const riesgoTotal = datos.fe.importe_riesgo + datos.pos.no_enviados_importe;
  const ordenadas = ordenarAlertasPorSeveridad(alertas);
  const estadoWorker = etiquetaEstadoWorker(datos.worker.estado) ?? "—";

  const lineas: string[] = [
    `# Observabilidad — ${estado}`,
    `Generado: ${generadoEn}`,
    `Monto en riesgo total: ${formatMoney(riesgoTotal, "PEN")} (Facturación Electrónica ${formatMoney(
      datos.fe.importe_riesgo,
      "PEN",
    )} + POS ${formatMoney(datos.pos.no_enviados_importe, "PEN")})`,
    "",
    `- Facturación Electrónica (7 días): ${plural(
      datos.fe.ejecuciones,
      "emisión",
      "emisiones",
    )} · ${plural(datos.fe.errores, "error", "errores")} · ${plural(
      datos.fe.incidencias_activas,
      "incidencia activa",
      "incidencias activas",
    )}`,
    `- Validador SUNAT (7 días): ${plural(
      datos.sunat.llamadas,
      "consulta",
      "consultas",
    )} · ${fmtPct(datos.sunat.pct_429)} limitadas (HTTP 429) · ${plural(
      datos.sunat.trabajos_error,
      "lote con error",
      "lotes con error",
    )}`,
    `- POS e Integración: ${plural(
      datos.pos.pendientes,
      "evento pendiente",
      "eventos pendientes",
    )} (antigüedad máx.: ${
      datos.pos.mas_antiguo_dias ?? "—"
    } días) · ${plural(
      datos.pos.no_enviados_docs,
      "documento sin enviar",
      "documentos sin enviar",
    )} · ${formatMoney(datos.pos.no_enviados_importe, "PEN")}`,
    `- Libros y servicio de reenvío: ${estadoWorker} (última señal hace ${
      datos.worker.min_sin_latido ?? "—"
    } min) · proceso diario ${
      datos.worker.diario_activo ? "activo" : "inactivo"
    } · ${plural(datos.libros.ple_error, "error PLE", "errores PLE")} · ${plural(
      datos.libros.sire_estancadas,
      "carga SIRE detenida",
      "cargas SIRE detenidas",
    )}`,
    "",
    `## Alertas activas (${ordenadas.length})`,
  ];
  if (ordenadas.length === 0) {
    lineas.push("- Sin alertas activas.");
  } else {
    for (const alerta of ordenadas) {
      const accion = alerta.accion_sugerida
        ? ` — Acción recomendada: ${alerta.accion_sugerida}`
        : "";
      lineas.push(
        `- [${alerta.severidad.toUpperCase()}] ${tituloRegla(alerta.clave)}: ${alerta.mensaje}${accion}`,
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
  const vistaNormalizada = vista ? vista.toLowerCase() : null;
  const vistaOperativa: VistaOperativa =
    vistaNormalizada &&
    (VISTAS_OPERATIVAS as readonly string[]).includes(vistaNormalizada)
      ? (vistaNormalizada as VistaOperativa)
      : "torre";
  const vistaPendiente =
    vistaNormalizada && vistaNormalizada !== "torre" && vistaOperativa === "torre"
      ? vistaNormalizada
      : undefined;

  const [resumen, setResumen] = useState<Envoltura<ResumenDatos> | null>(null);
  const [frescura, setFrescura] = useState<Envoltura<FrescuraDatos> | null>(
    null,
  );
  const [alertas, setAlertas] = useState<Envoltura<AlertasDatos> | null>(null);
  const [cargando, setCargando] = useState(true);
  const [cargandoFrescura, setCargandoFrescura] = useState(true);
  const [errorResumen, setErrorResumen] = useState<string | null>(null);
  const [errorFrescura, setErrorFrescura] = useState<string | null>(null);
  const [errorAlertas, setErrorAlertas] = useState<string | null>(null);
  const [actualizadoEn, setActualizadoEn] = useState<Date | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  const [resaltarFuentes, setResaltarFuentes] = useState(false);

  const recargar = useCallback(() => setTick((n) => n + 1), []);

  const enfocarFuentes = useCallback(() => {
    setResaltarFuentes(true);
    document
      .getElementById("actualizacion-datos")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => setResaltarFuentes(false), 2200);
  }, []);

  // Actualización de datos: compartida por todas las vistas de la sección.
  useEffect(() => {
    if (vistaPendiente) {
      setCargandoFrescura(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setCargandoFrescura(true);
    setErrorFrescura(null);
    void getObservabilidadFrescura(signal)
      .then((valor) => {
        setFrescura(valor);
        setActualizadoEn(new Date());
        setAhora(Date.now());
      })
      .catch((err: unknown) => {
        if (err instanceof AuthError) {
          onAuthFailure();
          return;
        }
        if (err instanceof RequestAbortedError) return;
        setErrorFrescura(
          err instanceof Error
            ? err.message
            : "No se pudo verificar la actualización de los datos.",
        );
      })
      .finally(() => {
        if (!signal.aborted) setCargandoFrescura(false);
      });
    return () => controller.abort();
  }, [tick, onAuthFailure, vistaPendiente]);

  // Datos exclusivos del Resumen General.
  useEffect(() => {
    if (vistaPendiente || vistaOperativa !== "torre") {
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
    setErrorAlertas(null);

    void (async () => {
      const [r, a] = await Promise.allSettled([
        getObservabilidadResumen(signal),
        getObservabilidadAlertas({ estado: "abierta", limit: 20 }, signal),
      ]);
      if (signal.aborted) return;
      if (r.status === "fulfilled") setResumen(r.value);
      else
        manejar(r.reason, setErrorResumen, "No se pudo cargar el resumen.");
      if (a.status === "fulfilled") setAlertas(a.value);
      else
        manejar(a.reason, setErrorAlertas, "No se pudieron cargar las alertas.");
      if ([r, a].some((resultado) => resultado.status === "fulfilled")) {
        setActualizadoEn(new Date());
        setAhora(Date.now());
      }
      setCargando(false);
    })();

    return () => controller.abort();
  }, [tick, onAuthFailure, vistaOperativa, vistaPendiente]);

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
              El detalle de esta vista aún no está disponible. Los indicadores
              principales se encuentran en el resumen general.
            </p>
            <a
              href="#/observabilidad"
              className="text-sm font-medium underline-offset-4 hover:underline"
            >
              Volver al resumen general
            </a>
          </CardContent>
        </Card>
      </div>
    );
  }

  const datos = resumen?.datos ?? null;
  const alertasItems = alertas?.datos.items ?? [];
  const avisos = resumen?.avisos ?? [];
  const totalAlertasAbiertas = datos?.alertas.abiertas ?? alertasItems.length;

  async function copiarResumen() {
    if (!datos || !resumen) return;
    const texto = resumenMarkdown(datos, alertasItems, resumen.generado_en);
    const copiado = await copiarTexto(texto);
    if (copiado) toast.success("Resumen copiado al portapapeles");
    else toast.error("No se pudo copiar el resumen");
  }

  const estadoGlobal = datos
    ? (ESTADOS_GLOBALES[datos.estado_global] ?? {
        etiqueta: datos.estado_global,
        clase: "border-muted bg-muted/40 text-muted-foreground",
        esNormal: false,
      })
    : null;

  const riesgoTotal = datos
    ? datos.fe.importe_riesgo + datos.pos.no_enviados_importe
    : 0;

  const severidadFe = datos
    ? datos.fe.errores > 0 || datos.fe.bloqueos_activos > 0
      ? "critico"
      : datos.fe.incidencias_activas > 0
        ? "atencion"
        : "ok"
    : "neutro";

  const severidadSunat = datos
    ? datos.sunat.trabajos_error > 0 || (datos.sunat.pct_429 ?? 0) > 5
      ? "atencion"
      : "ok"
    : "neutro";

  const severidadPos = datos
    ? (datos.pos.mas_antiguo_dias !== null && datos.pos.mas_antiguo_dias > 7) ||
      datos.pos.no_enviados_docs > 0
      ? "atencion"
      : "ok"
    : "neutro";

  const severidadLibrosWorker = datos
    ? datos.worker.min_sin_latido !== null && datos.worker.min_sin_latido > 15
      ? "critico"
      : datos.libros.sire_estancadas > 0 || datos.libros.ple_error > 0
        ? "atencion"
        : "ok"
    : "neutro";

  return (
    <div className="flex flex-col gap-5">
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
            Panel de monitoreo operativo y detección temprana de incidencias ·
            Solo lectura
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {cargando && vistaOperativa === "torre"
              ? "Actualizando…"
              : `Actualizado ${haceMinutos(actualizadoEn, ahora)}${
                  resumen ? ` · corte ${fmtHora(resumen.generado_en)}` : ""
                }`}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={recargar}
            disabled={(cargando && vistaOperativa === "torre") || cargandoFrescura}
          >
            <HugeiconsIcon
              icon={RefreshIcon}
              size={14}
              strokeWidth={2}
              aria-hidden
              className={
                cargando || cargandoFrescura ? "animate-spin" : undefined
              }
            />
            Actualizar
          </Button>
          {vistaOperativa === "torre" ? (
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
          ) : null}
        </div>
      </div>

      <nav
        aria-label="Vistas de observabilidad"
        className="flex flex-wrap gap-1 border-b pb-2.5"
      >
        {SUBNAV.map((item) => {
          const activa = vistaOperativa === item.vista;
          const mostrarConteo =
            item.vista === "alertas" && totalAlertasAbiertas > 0;
          return (
            <a
              key={item.vista}
              href={item.href}
              aria-current={activa ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${
                activa
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              }`}
            >
              <span>{item.etiqueta}</span>
              {mostrarConteo ? (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                  {totalAlertasAbiertas}
                </span>
              ) : null}
            </a>
          );
        })}
      </nav>

      <BandaFrescura
        fuentes={frescura?.datos.fuentes ?? []}
        cargando={cargandoFrescura && !frescura}
        resaltado={resaltarFuentes}
      />

      {errorFrescura ? (
        <Alert variant="destructive">
          <AlertTitle>Actualización de datos no disponible</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{errorFrescura}</span>
            <Button type="button" variant="outline" size="sm" onClick={recargar}>
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {vistaOperativa === "fe" ? (
        <VistaFe onAuthFailure={onAuthFailure} tick={tick} />
      ) : vistaOperativa === "sunat" ? (
        <VistaSunat onAuthFailure={onAuthFailure} tick={tick} />
      ) : vistaOperativa === "pos" ? (
        <VistaPos onAuthFailure={onAuthFailure} tick={tick} />
      ) : vistaOperativa === "alertas" ? (
        <VistaAlertas
          onAuthFailure={onAuthFailure}
          tick={tick}
          onVerFuentes={enfocarFuentes}
        />
      ) : vistaOperativa === "libros" ? (
        <VistaLibros onAuthFailure={onAuthFailure} tick={tick} />
      ) : vistaOperativa === "almacen" ? (
        <VistaAlmacen onAuthFailure={onAuthFailure} tick={tick} />
      ) : (
        <>
          <AvisosBloque avisos={avisos} />

          {errorResumen && !datos ? (
            <Card>
              <CardContent className="flex flex-col items-start gap-2">
                <p className="text-sm font-medium">
                  No se pudo cargar el resumen general
                </p>
                <p className="text-sm text-muted-foreground">{errorResumen}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={recargar}
                >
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
              aria-label="Cargando indicadores"
            >
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-36" />
              ))}
            </div>
          ) : null}

          {datos && estadoGlobal ? (
            <>
              <div
                className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-4 py-3 ${estadoGlobal.clase}`}
                role="status"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold">
                    <HugeiconsIcon
                      icon={
                        estadoGlobal.esNormal
                          ? CheckmarkCircle02Icon
                          : TriangleAlertIcon
                      }
                      size={16}
                      strokeWidth={2}
                      aria-hidden
                    />
                    Estado general: {estadoGlobal.etiqueta}
                  </span>
                  <span className="text-xs">
                    {resumenDesgloseAlertas(datos.alertas)}
                  </span>
                  {datos.fuentes_degradadas > 0 ? (
                    <span className="text-xs">
                      ·{" "}
                      {plural(
                        datos.fuentes_degradadas,
                        "fuente desactualizada",
                        "fuentes desactualizadas",
                      )}
                    </span>
                  ) : null}
                </div>

                <span className="text-xs font-semibold tabular-nums">
                  Monto en riesgo (FE + POS): {formatMoney(riesgoTotal, "PEN")}
                </span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <TarjetaKpi
                  titulo="Facturación Electrónica (7 días)"
                  valor={plural(datos.fe.ejecuciones, "emisión", "emisiones")}
                  delta={
                    datos.fe.delta_ejecuciones_pct === null
                      ? null
                      : {
                          texto: `${
                            datos.fe.delta_ejecuciones_pct > 0 ? "+" : ""
                          }${fmtPct(datos.fe.delta_ejecuciones_pct)} vs 7d`,
                          tono: "neutro",
                        }
                  }
                  subtexto={
                    <div className="flex flex-col gap-0.5">
                      <span>
                        {plural(datos.fe.errores, "error", "errores")} ·{" "}
                        {plural(
                          datos.fe.incidencias_activas,
                          "incidencia activa",
                          "incidencias activas",
                        )}
                      </span>
                      <span className="font-medium text-foreground/85 tabular-nums">
                        {formatMoney(datos.fe.importe_riesgo, "PEN")} en riesgo
                      </span>
                    </div>
                  }
                  severidad={severidadFe}
                  href="#/observabilidad/fe"
                  etiquetaEnlace="Ver Facturación Electrónica"
                  ayuda={`Últimos 7 días. Última ejecución registrada: ${
                    datos.fe.ultimo ? fmtHora(datos.fe.ultimo) : "sin registro"
                  }. ${plural(datos.fe.omitidos, "documento omitido", "documentos omitidos")} y ${plural(
                    datos.fe.zombis_historicos,
                    "proceso retenido histórico",
                    "procesos retenidos históricos",
                  )}.`}
                />

                <TarjetaKpi
                  titulo="Validador SUNAT (7 días)"
                  valor={plural(datos.sunat.llamadas, "consulta", "consultas")}
                  delta={
                    datos.sunat.delta_pct_429_pp === null
                      ? null
                      : {
                          texto: `${
                            datos.sunat.delta_pct_429_pp > 0 ? "+" : ""
                          }${datos.sunat.delta_pct_429_pp.toLocaleString(
                            "es-PE",
                            { maximumFractionDigits: 2 },
                          )} pp en 429`,
                          tono:
                            datos.sunat.delta_pct_429_pp > 0
                              ? "negativo"
                              : datos.sunat.delta_pct_429_pp < 0
                                ? "positivo"
                                : "neutro",
                        }
                  }
                  subtexto={
                    <div className="flex flex-col gap-0.5">
                      <span>
                        {fmtPct(datos.sunat.pct_429)} limitadas (HTTP 429)
                      </span>
                      <span>
                        {plural(
                          datos.sunat.trabajos_error,
                          "lote con error",
                          "lotes con error",
                        )}{" "}
                        (
                        {datos.sunat.pct_error_docs === null
                          ? "—"
                          : `${fmtPct(datos.sunat.pct_error_docs)} de docs.`}
                        )
                      </span>
                    </div>
                  }
                  severidad={severidadSunat}
                  href="#/observabilidad/sunat"
                  etiquetaEnlace="Ver Validador SUNAT"
                  ayuda="La tasa HTTP 429 indica el porcentaje de consultas limitadas por SUNAT debido a la frecuencia de sondeo. El análisis de causas raíz y lotes con error está en la vista de Validador SUNAT."
                />

                <TarjetaKpi
                  titulo="POS e Integración"
                  valor={plural(datos.pos.pendientes, "pendiente", "pendientes")}
                  delta={
                    datos.pos.delta_pendientes_7d === null
                      ? null
                      : {
                          texto: `${
                            datos.pos.delta_pendientes_7d > 0 ? "+" : ""
                          }${fmtNum(datos.pos.delta_pendientes_7d)} vs 7d`,
                          tono:
                            datos.pos.delta_pendientes_7d > 0
                              ? "negativo"
                              : datos.pos.delta_pendientes_7d < 0
                                ? "positivo"
                                : "neutro",
                        }
                  }
                  subtexto={
                    <div className="flex flex-col gap-0.5">
                      <span>
                        Antigüedad máx.:{" "}
                        {datos.pos.mas_antiguo_dias === null
                          ? "—"
                          : plural(datos.pos.mas_antiguo_dias, "día", "días")}{" "}
                        ·{" "}
                        {plural(
                          datos.pos.no_enviados_docs,
                          "doc. sin enviar",
                          "docs. sin enviar",
                        )}
                      </span>
                      <span className="font-medium text-foreground/85 tabular-nums">
                        {formatMoney(datos.pos.no_enviados_importe, "PEN")} sin
                        enviar
                      </span>
                    </div>
                  }
                  severidad={severidadPos}
                  href="#/observabilidad/pos"
                  etiquetaEnlace="Ver POS e Integración"
                  ayuda={`${plural(
                    datos.pos.no_enviados,
                    "línea pendiente de envío",
                    "líneas pendientes de envío",
                  )} en ${plural(
                    datos.pos.sucursales_afectadas,
                    "sucursal afectada",
                    "sucursales afectadas",
                  )}.`}
                />

                <TarjetaKpi
                  titulo="Libros y servicio FE"
                  valor={etiquetaEstadoWorker(datos.worker.estado)}
                  subtexto={
                    <div className="flex flex-col gap-0.5">
                      <span>
                        Última señal:{" "}
                        {datos.worker.min_sin_latido === null
                          ? "—"
                          : `hace ${fmtNum(datos.worker.min_sin_latido)} min`}{" "}
                        · Proceso diario{" "}
                        {datos.worker.diario_activo ? "activo" : "inactivo"}
                      </span>
                      <span>
                        {plural(datos.libros.ple_error, "error PLE", "errores PLE")}{" "}
                        ·{" "}
                        {plural(
                          datos.libros.sire_estancadas,
                          "carga SIRE detenida",
                          "cargas SIRE detenidas",
                        )}
                      </span>
                    </div>
                  }
                  severidad={severidadLibrosWorker}
                  href="#/observabilidad/libros"
                  etiquetaEnlace="Ver Libros y SIRE"
                  ayuda="Estado del servicio automático de reenvío FE junto con el resumen de errores PLE de los últimos 30 días y cargas SIRE detenidas."
                />
              </div>
            </>
          ) : null}

          {errorResumen && datos ? (
            <Alert variant="destructive">
              <AlertTitle>No se pudo actualizar el resumen</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-2">
                <span>{errorResumen}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={recargar}
                >
                  Reintentar
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          {errorAlertas && !alertas ? (
            <Card>
              <CardContent className="flex flex-col items-start gap-2">
                <p className="text-sm font-medium">
                  No se pudieron cargar las alertas
                </p>
                <p className="text-sm text-muted-foreground">{errorAlertas}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={recargar}
                >
                  Reintentar
                </Button>
              </CardContent>
            </Card>
          ) : alertas ? (
            <ListaAlertas
              items={alertasItems}
              hrefHistorial="#/observabilidad/alertas"
              onVerFuentes={enfocarFuentes}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
