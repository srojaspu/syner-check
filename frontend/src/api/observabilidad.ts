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

export interface RangoParams {
  desde?: string;
  hasta?: string;
}

export interface SerieFePunto {
  dia: string;
  ejecuciones: number;
  errores: number;
  omitidos: number;
  ms_prom: number | null;
  ms_p50: number | null;
  ms_p95: number | null;
  ms_max: number | null;
}

export interface SerieFeDatos {
  puntos: SerieFePunto[];
  comparativa: {
    ejecuciones_delta_pct: number | null;
    errores_delta: number | null;
    ms_p95_delta_pct: number | null;
  };
}

export interface EmbudoFeSegmento {
  estado: string | null;
  procesamiento: string | null;
  casos: number;
  pct: number | null;
  importe: number;
}

export interface EmbudoFeDatos {
  total: number;
  importe_total: number;
  importe_riesgo: number;
  tasa_aceptacion_pct: number | null;
  segmentos: EmbudoFeSegmento[];
}

export interface IncidenciaFeItem {
  firma_hash: string | null;
  firma: string | null;
  estado: string | null;
  procesamiento: string | null;
  casos: number;
  importe: number;
  pct_importe: number | null;
  primera: string | null;
  ultima: string | null;
}

export interface IncidenciasFeDatos {
  orden: "importe" | "casos";
  importe_total_riesgo: number;
  items: IncidenciaFeItem[];
  truncado: boolean;
}

export interface IncidenciaFeDocumentoItem {
  comprobante: string;
  tipo: string | null;
  codigo: string | null;
  dia: string | null;
  importe: number;
}

export interface IncidenciaFeDocumentosDatos {
  firma_hash: string;
  items: IncidenciaFeDocumentoItem[];
  truncado: boolean;
}

export interface ErrorGeneradorItem {
  error_numero: number;
  error_procedimiento: string | null;
  etapa: string | null;
  sucursal: number | null;
  casos: number;
  ultimo: string | null;
}

export interface BloqueoFeItem {
  log_id: number;
  id_venta: number | null;
  documento: string | null;
  sucursal: number | null;
  etapa: string | null;
  fecha_inicio: string | null;
  min_en_proceso: number | null;
}

export interface DiagnosticoFeDatos {
  errores_generador: ErrorGeneradorItem[];
  bloqueos: {
    recientes: BloqueoFeItem[];
    zombis_historicos: BloqueoFeItem[];
  };
  reenvios: {
    total: number;
    ok: number;
    revision_manual: number;
    pct_revision: number | null;
    seg_prom: number | null;
  };
}

export interface SunatUsoItem {
  ruta: string | null;
  metodo: string | null;
  codigo: number;
  llamadas: number;
  pct: number | null;
  ms_prom: number | null;
}

export interface SunatUsoDatos {
  total: number;
  pct_sondeo: number | null;
  pct_429: number | null;
  razon_sondeo_validacion: number | null;
  recomendacion: string | null;
  items: SunatUsoItem[];
}

export interface SunatResumenEstado {
  estado: string | null;
  trabajos: number;
  documentos: number;
  errores: number;
  pct_error: number | null;
  ultimo: string | null;
}

export interface SunatErrorTipo {
  error_tipo: string | null;
  casos: number;
  pct: number | null;
}

export interface SunatTrabajoReciente {
  trabajo_id: number;
  correlation_id: string | null;
  aplicacion_origen: string | null;
  total: number | null;
  errores: number;
  duracion_s: number | null;
  solicitado: string | null;
}

export interface SunatTrabajosDatos {
  resumen_estados: SunatResumenEstado[];
  errores_por_tipo: SunatErrorTipo[];
  trabajos_recientes_error: SunatTrabajoReciente[];
}

export interface PosBacklogActual {
  tipo: string | null;
  pendientes: number;
  mas_antiguo: string | null;
  dias_max: number | null;
}

export interface PosBacklogDatos {
  actual: PosBacklogActual[];
  tendencia_diaria: { dia: string | null; pendientes: number }[];
  delta_periodo: number;
  no_enviados_docs: number;
  no_enviados_importe: number;
}

export interface PosBacklogDetalleParametro {
  parametro: string;
  eventos: number;
  articulos: number;
  primero: string | null;
  ultimo: string | null;
}

export interface PosBacklogDetalleEvento {
  id: number;
  sec: number | null;
  tipo: string;
  fecha: string | null;
  llave: string;
  parametro: string;
  valor: string | null;
}

export interface PosBacklogDetalleDatos {
  tipo: "U" | "I";
  total: number;
  truncado: boolean;
  por_parametro: PosBacklogDetalleParametro[];
  items: PosBacklogDetalleEvento[];
}

export interface PosEnvioSucursal {
  sucursal: string;
  no_enviados: number;
  documentos: number;
  importe: number;
  pct_docs: number | null;
}

export interface PosEnvioDia {
  dia: string | null;
  sucursal: string;
  no_enviados: number;
  documentos: number;
  importe: number;
}

export interface PosEnviosDatos {
  total_lineas: number;
  total_documentos: number;
  total_importe: number;
  por_sucursal: PosEnvioSucursal[];
  serie_diaria: PosEnvioDia[];
}

export interface PosEnvioDetalleItem {
  dia: string | null;
  sucursal: string | null;
  serie_numero: string;
  importe: number | null;
}

export interface PosFirmaItem {
  firma_hash: string | null;
  firma: string | null;
  tipo: string | null;
  eventos: number;
  pct: number | null;
  ruido_conocido: boolean;
  primera: string | null;
  ultima: string | null;
}

export interface PosFirmasDatos {
  total_eventos: number;
  items: PosFirmaItem[];
  truncado: boolean;
}

export interface PosFirmaDetalleDia {
  dia: string | null;
  eventos: number;
  primera: string | null;
  ultima: string | null;
}

export interface PosFirmaDetalleArticulo {
  pu_articulo: string;
  eventos: number;
  primera: string | null;
  ultima: string | null;
}

export interface PosFirmaDetalleDatos {
  firma_hash: string;
  firma: string | null;
  tipo: string | null;
  eventos: number;
  dias_activos: number;
  promedio_diario: number | null;
  primera: string | null;
  ultima: string | null;
  por_dia: PosFirmaDetalleDia[];
  articulos: PosFirmaDetalleArticulo[];
}

export interface LibrosPleItem {
  tipo: string | null;
  estado: string | null;
  ejecuciones: number;
  seg_prom: number | null;
  ultimo: string | null;
}

export interface LibrosSireItem {
  id_carga: number;
  tipo: string | null;
  periodo: string | null;
  estado: string | null;
  procesados: number | null;
  con_errores: number | null;
  fecha_carga: string | null;
  mensaje: string | null;
  dias_estancada: number | null;
  estancada: boolean;
}

export interface LibrosDatos {
  ple: LibrosPleItem[];
  sire: LibrosSireItem[];
}

export interface AlmacenLoteItem {
  estado: string | null;
  lotes: number;
  venc_pre2000: number;
  venc_lejanos: number;
  venc_nulos: number;
}

export interface AlmacenLoginItem {
  dia: string | null;
  intentos: number;
  fallos: number;
  pico: boolean;
}

export interface AlmacenDatos {
  lotes: AlmacenLoteItem[];
  lotes_dia: string | null;
  logins: AlmacenLoginItem[];
  nota: string;
}

function query(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `?${text}` : "";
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
  const suffix = query({ estado: params.estado, limit: params.limit });
  return api<Envoltura<AlertasDatos>>(
    `/api/observabilidad/alertas${suffix}`,
    { signal },
  );
}

export function getObservabilidadFeSerie(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<SerieFeDatos>> {
  return api<Envoltura<SerieFeDatos>>(
    `/api/observabilidad/fe/serie${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadFeEmbudo(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<EmbudoFeDatos>> {
  return api<Envoltura<EmbudoFeDatos>>(
    `/api/observabilidad/fe/embudo${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadFeIncidencias(
  params: RangoParams & { limit?: number; orden?: "importe" | "casos" } = {},
  signal?: AbortSignal,
): Promise<Envoltura<IncidenciasFeDatos>> {
  return api<Envoltura<IncidenciasFeDatos>>(
    `/api/observabilidad/fe/incidencias${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadFeIncidenciaDocumentos(
  firmaHash: string,
  params: RangoParams & { limit?: number } = {},
  signal?: AbortSignal,
): Promise<Envoltura<IncidenciaFeDocumentosDatos>> {
  return api<Envoltura<IncidenciaFeDocumentosDatos>>(
    `/api/observabilidad/fe/incidencias/documentos${query({ firma_hash: firmaHash, ...params })}`,
    { signal },
  );
}

export function getObservabilidadFeDiagnostico(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<DiagnosticoFeDatos>> {
  return api<Envoltura<DiagnosticoFeDatos>>(
    `/api/observabilidad/fe/diagnostico${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadSunatUso(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<SunatUsoDatos>> {
  return api<Envoltura<SunatUsoDatos>>(
    `/api/observabilidad/sunat/uso${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadSunatTrabajos(
  params: RangoParams & { limit?: number } = {},
  signal?: AbortSignal,
): Promise<Envoltura<SunatTrabajosDatos>> {
  return api<Envoltura<SunatTrabajosDatos>>(
    `/api/observabilidad/sunat/trabajos${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadPosBacklog(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<PosBacklogDatos>> {
  return api<Envoltura<PosBacklogDatos>>(
    `/api/observabilidad/pos/backlog${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadPosBacklogDetalle(
  tipo: "U" | "I",
  params: { limit?: number } = {},
  signal?: AbortSignal,
): Promise<Envoltura<PosBacklogDetalleDatos>> {
  return api<Envoltura<PosBacklogDetalleDatos>>(
    `/api/observabilidad/pos/backlog/detalle${query({ tipo, ...params })}`,
    { signal },
  );
}

export function getObservabilidadPosEnvios(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<PosEnviosDatos>> {
  return api<Envoltura<PosEnviosDatos>>(
    `/api/observabilidad/pos/envios${query({ ...params })}`,
    { signal },
  );
}

export interface PosEnviosDetalleRespuesta
  extends Envoltura<PosEnvioDetalleItem[]> {
  sucursal: string;
  truncado: boolean;
}

export function getObservabilidadPosEnviosDetalle(
  sucursal: string,
  params: RangoParams & { limit?: number } = {},
  signal?: AbortSignal,
): Promise<PosEnviosDetalleRespuesta> {
  return api<PosEnviosDetalleRespuesta>(
    `/api/observabilidad/pos/envios/${encodeURIComponent(sucursal)}/detalle${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadPosFirmas(
  params: RangoParams & { limit?: number } = {},
  signal?: AbortSignal,
): Promise<Envoltura<PosFirmasDatos>> {
  return api<Envoltura<PosFirmasDatos>>(
    `/api/observabilidad/pos/firmas${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadPosFirmaDetalle(
  firmaHash: string,
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<PosFirmaDetalleDatos>> {
  return api<Envoltura<PosFirmaDetalleDatos>>(
    `/api/observabilidad/pos/firmas/${encodeURIComponent(firmaHash)}/detalle${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadLibros(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<LibrosDatos>> {
  return api<Envoltura<LibrosDatos>>(
    `/api/observabilidad/libros${query({ ...params })}`,
    { signal },
  );
}

export function getObservabilidadAlmacen(
  params: RangoParams = {},
  signal?: AbortSignal,
): Promise<Envoltura<AlmacenDatos>> {
  return api<Envoltura<AlmacenDatos>>(
    `/api/observabilidad/almacen${query({ ...params })}`,
    { signal },
  );
}
