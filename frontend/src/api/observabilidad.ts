import { api } from "./client";

/** Envoltura comun de todos los endpoints de Observabilidad. */
export interface Envoltura<T> {
  request_id: string;
  etl_version: number;
  generado_en: string;
  ventana: { desde: string; hasta: string; tz: string } | null;
  datos: T;
  avisos: string[];
}

export type EstadoFrescura = "ok" | "atrasado" | "sin_dato";

export interface FrescuraFuente {
  fuente: string;
  ultimo: string | null;
  lag_min: number | null;
  umbral_min: number;
  estado: EstadoFrescura;
  etl_estado: string | null;
  etl_ultimo_ok: string | null;
  /** Último refresh del mart (si está atrasado, el ETL dejó de correr). */
  actualizado: string | null;
  mart_lag_min: number | null;
  mart_estancado: boolean;
  motivo: "origen_sin_actividad" | "etl_error" | null;
}

export interface FrescuraDatos {
  fuentes: FrescuraFuente[];
}

export type EstadoGlobal = "normal" | "atencion" | "critico";

export interface ResumenDatos {
  estado_global: EstadoGlobal;
  fe: {
    ejecuciones: number;
    errores: number;
    omitidos: number;
    en_proceso: number;
    bloqueos_activos: number;
    zombis_historicos: number;
    ms_prom: number | null;
    ms_max: number | null;
    incidencias_activas: number;
    importe_riesgo: number;
    delta_ejecuciones_pct: number | null;
    ultimo: string | null;
  };
  sunat: {
    llamadas: number;
    pct_429: number | null;
    delta_pct_429_pp: number | null;
    trabajos_error: number;
    pct_error_docs: number | null;
  };
  pos: {
    pendientes: number;
    delta_pendientes_7d: number | null;
    mas_antiguo_dias: number | null;
    no_enviados: number;
    no_enviados_docs: number;
    no_enviados_importe: number;
    sucursales_afectadas: number;
  };
  libros: {
    ple_error: number;
    sire_estancadas: number;
  };
  worker: {
    estado: string | null;
    min_sin_latido: number | null;
    diario_activo: boolean;
  };
  alertas: {
    abiertas: number;
    critica: number;
    alta: number;
    media: number;
  };
  fuentes_degradadas: number;
}

export interface AlertaItem {
  id: number;
  clave: string;
  proceso: string;
  severidad: string;
  valor_actual: string | null;
  umbral: string | null;
  mensaje: string;
  accion_sugerida: string | null;
  ruta_ui: string | null;
  primera: string | null;
  ultima: string | null;
  resuelta_en: string | null;
  mttr_min: number | null;
  veces: number;
  estado: string;
}

export interface AlertasDatos {
  resumen_mttr: {
    episodios_resueltos: number;
    mttr_prom_min: number | null;
  };
  items: AlertaItem[];
}

export function getObservabilidadResumen(
  signal?: AbortSignal,
): Promise<Envoltura<ResumenDatos>> {
  return api<Envoltura<ResumenDatos>>("/api/observabilidad/resumen", { signal });
}

export function getObservabilidadFrescura(
  signal?: AbortSignal,
): Promise<Envoltura<FrescuraDatos>> {
  return api<Envoltura<FrescuraDatos>>("/api/observabilidad/frescura", {
    signal,
  });
}

export function getObservabilidadAlertas(
  params: { estado?: "abierta" | "resuelta" | "todas"; limit?: number } = {},
  signal?: AbortSignal,
): Promise<Envoltura<AlertasDatos>> {
  const qs = new URLSearchParams();
  if (params.estado) qs.set("estado", params.estado);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  const suffix = qs.size ? `?${qs}` : "";
  return api<Envoltura<AlertasDatos>>(
    `/api/observabilidad/alertas${suffix}`,
    { signal },
  );
}
