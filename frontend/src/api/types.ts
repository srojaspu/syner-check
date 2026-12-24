/** Backend contract mirrors (same JSON the FastAPI endpoints return). */

export type TipoDocumento = "FACTURA" | "BOLETA" | "NOTA DE CREDITO";

export interface SessionUser {
  email: string;
  name: string;
  picture: string;
  auth_mode: string;
}

export interface Currency {
  isoCode?: string;
  name?: string;
  symbol?: string;
}

export interface Contact {
  idNumber?: string;
  name?: string;
  email?: string;
}

export interface DocPromotion {
  oid?: string;
  label?: string;
  name?: string;
  description?: string;
  netDiscount?: number;
  crossDiscount?: number;
  netUnitDiscount?: number;
  crossUnitDiscount?: number;
}

export interface DocItem {
  sku?: string;
  skuPu?: string;
  description?: string;
  quantity?: number;
  crossUnitPrice?: number;
  crossPrice?: number;
  promotion?: DocPromotion;
}

export interface DocTax {
  name?: string;
  base?: number;
  amount?: number;
}

export interface DocPayment {
  medio?: string;
  name?: string;
  /** Etiqueta de SynerPos: "Efectivo - Cobranza", "Tarjeta - Cobranza", etc. */
  type?: string;
  cardProvider?: string;
  serviceProvider?: string;
  authorization?: string;
  message?: string;
  panMask?: string;
  transactionId?: string;
  creditNote?: string;
  exchangeRate?: number;
  merchantId?: string;
  pointsAmount?: number;
  pointsPaymentTypeValue?: string;
  pointsPaymentTypeDesc?: string;
  pointsPaymentTypeKey?: string;
  amount?: number;
  currency?: Currency;
}

/** One voucher row, from summary lists or search results. */
export interface Voucher {
  oid: string;
  number?: string;
  date?: string;
  /** Emission timestamp; absent on credit notes (schema has none). */
  createdDate?: string;
  tipo: TipoDocumento;
  seller?: string;
  contactName?: string;
  contact?: Contact;
  currency?: Currency;
  netTotal?: number;
  crossTotal?: number;
  netTotalDiscount?: number;
  crossTotalDiscount?: number;
  taxNumber?: string;
  docRef?: string;
  motivo?: string;
  motivoAnulacion?: string;
  items?: DocItem[];
  taxes?: DocTax[];
  payments?: DocPayment[];
  in_sql: boolean;
  /** Triple-flow: presente en Intelisis/Venta (SE-*). False si degradado. */
  in_intelisis?: boolean;
  /** Cabecera Intelisis matcheada por (tipo, número, fecha). */
  intelisis?: Record<string, unknown>;
  /** SUNAT cache status (null = aún no consultado). */
  sunat?: { estado?: string; fecha_consulta?: string } | null;
  /** Backend-assigned flow bucket for each stage (used by the table filter). */
  flow_states?: Partial<Record<FlowStageKey, string>>;
  /** SQL index row, present only on sql_index search hits. */
  sql?: Record<string, unknown>;
}

export interface FlowPerTipo {
  graphql: number;
  in_mov: number;
  in_intelisis: number;
  full: number;
  pending_in_intelisis: number;
  unaffected_in_intelisis: number;
  cancelled_in_intelisis: number;
  missing_in_mov: number;
  missing_in_intelisis: number;
}

export type FlowStageKey = "mov" | "intelisis" | "sunat";

export interface FlowStateCount {
  key: string;
  label: string;
  count: number;
}

export interface FlowStageSummary {
  key: FlowStageKey;
  enabled: boolean;
  total: number;
  /** Documents with a known state (SUNAT: excludes "sin consultar"). */
  consulted: number;
  states: FlowStateCount[];
}

export interface FlowBreakdown {
  per_tipo: Record<string, FlowPerTipo>;
  totals: FlowPerTipo;
  stages?: Partial<Record<FlowStageKey, FlowStageSummary>>;
}

export interface SummaryResponse {
  documents: Record<string, Voucher[]>;
  sql_count: number;
  graphql_count: number;
  intelisis_enabled: boolean;
  intelisis_count: number;
  sunat_enabled: boolean;
  flow?: FlowBreakdown;
  intelisis_warning?: string | null;
  range: { start: string; end: string };
}

export interface SearchResponse {
  results: Voucher[];
  source: "sql_index" | "graphql_fallback";
  searched_range?: { start: string; end: string };
  intelisis_enabled: boolean;
  intelisis_warning?: string | null;
  /**
   * Aviso de degradación del fallback de notas de crédito
   * (`credit_notes_unavailable`): los resultados pueden estar incompletos.
   */
  nc_warning?: string | null;
  sunat_enabled: boolean;
}

export type SunatScope = "no_aceptados" | "todos";

/**
 * Lo mínimo que el validador necesita de un documento.
 *
 * Lo cumplen tanto un `Voucher` (origen SynerPOS) como una fila de la
 * pantalla Intelisis UFE: el backend arma el payload final.
 */
export interface SunatDocumentInput {
  tipo: string;
  number?: string;
  date?: string;
  crossTotal?: number;
  /** Monto declarado por el generador; el backend lo prefiere sobre crossTotal. */
  importe_sunat?: number;
}

/** Documento seleccionable para una consulta a SUNAT. */
export interface SunatSelectable extends SunatDocumentInput {
  sunat?: { estado?: string; fecha_consulta?: string } | null;
}

export interface SunatOmitted {
  aceptados: number;
  en_proceso: number;
  sin_confirmar: number;
  invalidos: { tipo: string; number: string; reason: string }[];
}

export interface SunatSubmissionResponse {
  solicitud_id: string;
  estado: string;
  fase: string;
  mensaje: string;
  total: number;
  alcance: SunatScope;
  por_enviar: number;
  chunks_total: number;
  chunks_done: number;
  enviados: number;
  omitidos: SunatOmitted;
  trabajos: { trabajo_id: number; cantidad: number; estado?: string }[];
  errores: { cantidad: number; mensaje: string; sin_confirmar?: boolean }[];
  porcentaje: number;
  iniciado_en: string;
  actualizado_en: string;
  reutilizada?: boolean;
}

export interface SunatJobResponse {
  trabajo_id: number;
  estado: string;
  total: number;
  procesados: number;
  exitosos: number;
  errores: number;
  pendientes: number;
  porcentaje: number;
  mensaje: string;
  resultados: { serie: string; numero: string; estado: string }[];
  actualizado_en: string;
}

export interface DocumentResponse {
  document: Voucher;
}

/** Manual resend to dbo.MovSynerPos (INSERT-only, backend re-queries detail). */
export type MovSynerPosEstado =
  | "insertado"
  | "reparado"
  | "sin_cambios"
  | "conflicto"
  | "error";

/** Only identity leaves the browser; amounts and lines are never trusted. */
export interface MovSynerPosRequestDocumento {
  tipo: TipoDocumento;
  oid: string;
  number?: string;
  date?: string;
}

export interface MovSynerPosDetalle {
  tipo: TipoDocumento | string;
  oid: string;
  number: string;
  estado: MovSynerPosEstado;
  lineas_insertadas: number;
  lineas_existentes: number;
  lineas_faltantes: number;
  error: string | null;
  /** Registros existentes que bloquean la inserción (solo en `conflicto`). */
  conflictos?: MovSynerPosConflictoRegistro[];
}

/** Identity of the MovSynerPos row that owns a conflicting serie/idx. */
export interface MovSynerPosConflictoRegistro {
  oid: string;
  number: string;
  lineas: number;
  total: string | null;
  fecha: string;
}

export interface MovSynerPosResponse {
  solicitud_id: string;
  total: number;
  insertados: number;
  reparados: number;
  sin_cambios: number;
  conflictos: number;
  errores: number;
  detalle: MovSynerPosDetalle[];
}

/**
 * Borrado quirúrgico de un comprobante erróneo/duplicado en MovSynerPos.
 *
 * La identidad completa `(oid, tipo, number)` es obligatoria: la serie es la
 * salvaguarda contra borrar el `oid` equivocado. `forzar` solo se usa después
 * de un 409 (Intelisis ya concluyó la venta).
 */
export interface MovSynerPosDeleteRequest {
  oid: string;
  tipo: TipoDocumento | string;
  number: string;
  motivo: string;
  forzar?: boolean;
}

export interface MovSynerPosDeleteResponse {
  solicitud_id: string;
  oid: string;
  tipo: string;
  number: string;
  estado: "eliminado";
  lineas_eliminadas: number;
  mensaje: string;
  intelisis_estatus: string | null;
}

/* --- Pantalla Intelisis UFE (comprobantes de origen Intelisis) --------- */

/** Estado tecnico del generador (7 valores, los del drawer). */
export type UfeEstadoGeneracion =
  | "generado"
  | "error_validacion"
  | "omitido_validacion"
  | "sin_bloque"
  | "en_proceso"
  | "sin_registro"
  | "fuera_de_bitacora";

/** Vocabulario del bloque "Generador" (paridad con la pestana FE del PHP). */
export type UfeGenerador =
  | "OK REGISTRADO"
  | "SIN OK"
  | "SIN TRAZA"
  | "NO APLICA";

/** Resultado de la revision: CONFORME o REVISAR. */
export type UfeResultado = "CONFORME" | "REVISAR";

/** Estado de la venta en el ERP (`dbo.Venta.Estatus`). */
export type UfeEstatusErp =
  | "CONCLUIDO"
  | "PENDIENTE"
  | "SINAFECTAR"
  | "CANCELADO";

/** Situación documental de una venta sin comprobante electrónico. */
export type IntelisisUfeSituacion = "sin_documento" | "documento_invalido";

/** Estado SUNAT: reemplaza al estado del portal de Carvajal (D15). */
export type UfeEstadoSunat =
  | "ACEPTADO"
  | "AUTORIZADO"
  | "PENDIENTE"
  | "PROCESANDO"
  | "SUNAT NO ENCONTRADO"
  | "SUNAT NO ACEPTADO"
  | "ERROR"
  | "SUNAT SIN CONSULTA";

export interface IntelisisUfeRow {
  id_venta: number;
  /** Tipo de movimiento: BO, FA, NC, ND. */
  tipo: string;
  /** TipoDocumentoPU de Intelisis: 01, 03, 07, 08. */
  tipo_documento_pu: string;
  /** Documento oficial (de la bitacora) o estimado si no hay traza. */
  documento: string;
  documento_estimado: boolean;
  documento_teorico: string;
  /** Identidad en SUNAT: prefijo de tipo + serie + correlativo. */
  comprobante: string;
  mov: string;
  mov_id: string;
  fecha_emision: string;
  sucursal: number;
  sucursal_nombre: string;
  cliente: string;
  cliente_codigo: string;
  ruc: string;
  importe: number;
  impuestos: number;
  total: number;
  /** Monto que se envia a SUNAT: el declarado por el generador. */
  importe_sunat: number;
  estatus_erp: string;
  /** Documento que acredita (notas de credito). */
  referencia: string;
  estado_generacion: UfeEstadoGeneracion;
  generador: UfeGenerador;
  incidencias: string[];
  resultado: UfeResultado;
  detalle_incidencia: string | null;
  /** Emitido hoy dentro de la ventana de gracia: todavia no es un fallo. */
  en_espera: boolean;
  /** No aplica el generador (nota de credito que acredita un SE-*). */
  exento_generador: boolean;
  fuera_de_bitacora: boolean;
  etapa: string;
  intentos: number;
  ok_registrados: number;
  ultimo_intento: string;
  hash: string;
  archivo_out: string;
  procedimiento: string;
  tipo_sunat: string;
  sunat: { estado: string; consultado: string } | null;
  estado_sunat: UfeEstadoSunat;
  reenvio: { estado: string | null; id: number | null } | null;
}

export interface IntelisisUfeSucursal {
  sucursal: number;
  nombre: string;
  ventas: number;
  incidencias: number;
}

export interface IntelisisUfeKpis {
  /** Documentos en la grilla (solo CONCLUIDO/PENDIENTE). */
  total: number;
  /** Ventas del eje en el ERP: los cuatro estados (incluye las que no tienen documento). */
  total_ventas: number;
  conformes: number;
  con_incidencia: number;
  /** Incidencia D19: solo CONCLUIDO sin registro en la bitácora. */
  sin_traza: number;
  /** PENDIENTE sin registro: todavía no debía pasar por el generador. */
  pendientes_conclusion: number;
  en_espera: number;
  no_aplica: number;
  sin_cobertura_sunat: number;
  /** Documentos con tipo SUNAT válido (los que se pueden consultar). */
  sunat_consultables: number;
  /** Desglose por estatus del ERP: los cuatro estados del período. */
  por_estatus: { key: string; count: number }[];
  /** Lo que la grilla puede devolver (CONCLUIDO/PENDIENTE): alimenta el filtro. */
  por_estatus_listado: { key: string; count: number }[];
  /** Desglose por estado del generador (columna Estado). */
  por_estado_generacion: { key: string; count: number }[];
  /** Desglose por estado SUNAT. */
  por_estado_sunat: { key: string; count: number }[];
  por_generador: { key: string; count: number }[];
  por_incidencia: { key: string; count: number }[];
  por_sucursal: IntelisisUfeSucursal[];
}

/**
 * Filtros de la pantalla.
 *
 * Los de la fila de la tabla (`tipo` incluido) se aplican al instante en el
 * navegador; los KPIs y `tipos` viajan en la consulta al servidor.
 */
export interface IntelisisUfeFiltros {
  estado?: string;
  /** Estado derivado del card Validador (sin traza, pendientes, etc.). */
  derivado?: string;
  /** Estatus de la venta en el ERP (columna ERP). */
  estatus?: string;
  /** Tipo de la fila de filtros de la tabla: no viaja al servidor. */
  tipo?: string;
  /** Tipos de documento de la consulta (chips del panel): FA, BO, NC, ND. */
  tipos?: string[];
  generador?: string;
  sunat?: string;
  sucursal?: number;
  q?: string;
}

export interface IntelisisUfeResponse {
  desde: string;
  hasta: string;
  bitacora_desde: string;
  intelisis_enabled: boolean;
  kpis: IntelisisUfeKpis;
  /** Filas que vuelve el listado (ya recortadas, si aplica). */
  filtrados: number;
  /** Filas que pasan el filtro, antes del recorte. */
  filtrados_total?: number;
  /** True cuando el listado se recorto por el tope de filas. */
  truncado?: boolean;
  max_filas?: number;
  rows: IntelisisUfeRow[];
}

/**
 * Una venta registrada en Intelisis que nunca llegó a afectarse.
 *
 * `situacion` distingue las dos causas: nunca pasó por la bitácora
 * (`sin_documento`) o el generador dejó un número inválido
 * (`documento_invalido`, p. ej. `175-00000000`), que no es un comprobante.
 */
export interface IntelisisUfeSinDocumentoRow {
  id_venta: number;
  mov: string;
  /** Folio del movimiento: 189 de 304 no tienen (`null`). */
  mov_id: string | null;
  documento: string | null;
  documento_invalido: string | null;
  situacion: IntelisisUfeSituacion;
  fecha_emision: string;
  sucursal: number;
  sucursal_nombre: string;
  cliente: string;
  total: number;
}

export interface IntelisisUfeSinDocumentoResponse {
  desde: string;
  hasta: string;
  intelisis_enabled: boolean;
  total: number;
  max_filas: number;
  truncado: boolean;
  rows: IntelisisUfeSinDocumentoRow[];
}

/** Un intento del generador en la bitacora. */
export interface IntelisisUfeIntento {
  log_id: number;
  estado: string;
  etapa: string;
  documento: string;
  detalle: string;
  error_mensaje: string;
  fecha_inicio: string;
  fecha_fin: string;
  archivo_out: string;
  procedimiento: string;
  duracion_ms: number | null;
  hash: string;
  tipo_movimiento: string;
}

/* --- Diagnostico de afectacion en Intelisis (SINAFECTAR / PENDIENTE) ----- */

export type AfectacionEstado =
  | "concluida"
  | "pendiente"
  | "sin_afectar"
  | "cancelada"
  | "desconocida";

export type AfectacionCausa =
  | "transito_pendiente"
  | "lote_fuera_almacen"
  | "sin_stock_lote"
  | "error_afectacion"
  | "sin_intentos"
  | "parcial"
  | "ok"
  | "desconocida";

export interface AfectacionIntento {
  id: number;
  accion: string;
  base: string;
  generar_mov: string;
  usuario: string;
  usuario_nombre: string;
  fecha: string;
  ok: number | null;
  motivo: string;
  tipo: string;
  referencia: string;
  exito: boolean;
}

export interface AfectacionTransito {
  id_inv: number;
  mov_id: string;
  fecha_emision: string;
  almacen_origen: string;
  almacen_destino: string;
  articulo?: string;
  serie_lote: string;
  cantidad: number;
  coincide_lote: boolean;
}

export interface AfectacionLinea {
  renglon: number;
  articulo: string;
  sub_cuenta: string;
  serie_lote: string;
  cantidad: number;
  existe_en_almacen: boolean;
  existencia: number;
  sucursales_con_lote: string;
  sin_stock?: boolean;
  transitos_pendientes?: AfectacionTransito[];
  cantidad_en_transito_lote?: number;
  cantidad_en_transito_articulo?: number;
}

/**
 * Por que una venta esta SINAFECTAR o PENDIENTE en Intelisis.
 *
 * `disponible=false` cuando el login de lectura no pudo acceder ni a
 * `dbo.Venta`; en ese caso solo viajan `motivo` y `detalle`. Si faltan
 * objetos secundarios (bitacora, lotes), `faltantes` los lista y el resto
 * del diagnostico se muestra igual.
 */
export interface AfectacionVenta {
  disponible: boolean;
  id_venta: number;
  motivo?: string;
  detalle?: string;
  datos_completos?: boolean;
  faltantes?: string[];
  estatus?: string;
  estado?: AfectacionEstado;
  causa?: AfectacionCausa;
  diagnostico?: string;
  mov?: string;
  mov_id?: string;
  sucursal?: number;
  sucursal_nombre?: string;
  almacen?: string;
  fecha_emision?: string;
  fecha_registro?: string | null;
  fecha_conclusion?: string | null;
  movimiento_generado?: boolean | null;
  intentos?: number;
  intentos_fallidos?: number;
  intentos_exitosos?: number;
  intentos_disponibles?: boolean;
  lineas_disponibles?: boolean;
  transitos_disponibles?: boolean;
  primer_intento?: string | null;
  ultimo_intento?: string | null;
  ultimo_usuario?: string;
  ultimo_usuario_nombre?: string;
  ultimo_ok?: number | null;
  ultimo_motivo?: string;
  ultimo_tipo?: string;
  ultimo_ref?: string;
  ultimo_fallo_ok?: number | null;
  ultimo_fallo_motivo?: string;
  ultimo_fallo_tipo?: string;
  ultimo_fallo_ref?: string;
  ultimo_fallo_fecha?: string | null;
  lineas?: AfectacionLinea[];
  lineas_con_problema?: number;
  lineas_con_transito?: number;
  lineas_con_transito_lote?: number;
  transitos_pendientes?: AfectacionTransito[];
  intentos_detalle?: AfectacionIntento[];
}

/** Trazabilidad de un comprobante (lo que muestra el drawer). */
export interface IntelisisUfeDetalle {
  id_venta: number;
  venta: IntelisisUfeRow;
  intentos: IntelisisUfeIntento[];
  /** Diagnostico de afectacion en el ERP (SINAFECTAR/PENDIENTE). */
  afectacion?: AfectacionVenta | null;
  sunat: { estado: string; consultado: string } | null;
  estado_sunat: UfeEstadoSunat;
}

export interface IntelisisUfeValidacion {
  id_venta: number;
  documento: string;
  comprobante: string;
  estado: string;
  resultado: {
    estado?: string;
    codigo_sunat?: string;
    ruc_estado?: string;
    ruc_condicion?: string;
    observaciones?: string[];
  };
}

/** Resultado de buscar un comprobante por su numero oficial. */
export interface IntelisisUfeBusqueda {
  documento_buscado: string;
  intelisis_enabled: boolean;
  encontrados: number;
  rows: IntelisisUfeRow[];
}

/* --- Cola de reenvios del ERP (`dbo.FE_Reenvio`) ------------------------ */

/** Los 7 estados reales de `CK_FE_Reenvio_Estado`. */
export type IntelisisReenvioEstado =
  | "EN_COLA"
  | "EJECUTANDO"
  | "FINALIZADO_OK"
  | "FINALIZADO_REVISAR"
  | "NO_EJECUTADO"
  | "NO_CONFIRMADO"
  | "REVISADO_MANUAL";

/** Resultado del encolado de un documento. */
export interface IntelisisReenvioDetalle {
  id_venta: number;
  documento: string;
  tipo: string;
  procedimiento: string;
  estado: "encolado" | "ya_registrado" | "rechazado";
  /** Razon del rechazo (o confirmacion de idempotencia). */
  motivo: string;
  queue_id: number | null;
}

export interface IntelisisReenvioResultado {
  total: number;
  encolados: number;
  duplicados: number;
  rechazados: number;
  detalle: IntelisisReenvioDetalle[];
}

/** Una fila de `dbo.FE_Reenvio` (los nombres son los de la tabla del ERP). */
export interface IntelisisReenvioFila {
  ID: number;
  IDVenta: number;
  Tipo: string;
  Procedimiento: string;
  Usuario: string;
  Motivo: string;
  Estado: IntelisisReenvioEstado;
  Creado: string | null;
  Inicio: string | null;
  Fin: string | null;
  SPID: number | null;
  LogDesde: number | null;
  LogHasta: number | null;
  Retorno: string | null;
  Detalle: string | null;
  RevisadoPor: string | null;
  Revision: string | null;
  LoteID: number | null;
}

/** Heartbeat del worker PHP del ERP (`dbo.FE_Worker`). */
export interface IntelisisFeWorker {
  ID: number;
  UltimoContacto: string | null;
  Estado: string | null;
  TrabajoID: number | null;
  SPID: number | null;
}

/** Respuesta de `GET /reenvios`: espejo de `feop_queue` del ERP. */
export interface IntelisisReenvioCola {
  /** El mutex `RMAND2:FE:WORKER` esta tomado. */
  ocupado: boolean;
  worker: IntelisisFeWorker | null;
  pendientes: number;
  sin_confirmar: number;
  activos: IntelisisReenvioFila[];
  historial: IntelisisReenvioFila[];
  resumen: Record<string, number>;
  total: number;
  /** Si el encolado esta habilitado (lo agrega el borde). */
  habilitado?: boolean;
  /** Tope de documentos por solicitud (lo agrega el borde). */
  max_batch?: number;
}

export interface IntelisisReenvioResolucion {
  queue_id: number;
  estado: IntelisisReenvioEstado;
  mensaje: string;
}

/* --- SerieSucursal (catálogo de series por sucursal en PU_SynerPOS) ----- */

export interface SerieSucursal {
  sucursal: number;
  nombre: string;
  prefijo: string;
  seriesynerpos: string | null;
}

export interface SerieSucursalCreateRequest {
  sucursal: number;
  nombre: string;
  prefijo?: string;
  seriesynerpos?: string | null;
}

export interface SerieSucursalUpdateRequest {
  nombre: string;
  prefijo?: string;
  seriesynerpos?: string | null;
}

/* --- Terminales / logs POS (API /api/pos) ------------------------------- */

export type PosNivel = "INFO" | "WARN" | "ERROR" | "UNKNOWN";

export interface PosVentana {
  desde: string;
  hasta: string;
  tz: string;
  dias: number;
}

export interface PosFuente {
  cache: "hit" | "miss";
  latenciaMs?: number;
  upstreamMs?: number;
  parcial: boolean;
}

export interface PosKpis {
  ultimoEvento: string | null;
}

export interface PosSerie {
  bucket: string;
  info: number;
  warn: number;
  error: number;
  unknown: number;
}

export interface PosClave {
  clave: string;
  nivel: PosNivel;
  conteo: number;
  ultima: string;
}

export interface PosVersion {
  version: string;
  conteo: number;
}

export interface PosEvento {
  oid: string;
  fecha: string;
  nivel: PosNivel;
  clave: string;
  instancia: string;
  mensaje: string;
  pedido: string | null;
  importe: string | null;
  moneda: string | null;
  serial: string | null;
  version: string | null;
}

export interface PosClientLog {
  oid: string;
  fecha: string;
  nivel: PosNivel;
  clave: string;
  instancia: string;
  mensaje: string;
  value: string | null;
}

export interface PosEventoValor {
  version: string | null;
  serial: string | null;
  pedido: string | null;
  importe: string | null;
  importeCobrado?: string | null;
  moneda: string | null;
  elapsedMs: number | null;
  tipoDocumento: string | null;
  documento: string | null;
  pasarela: string | null;
  marca?: string | null;
  panEnmascarado: string | null;
  /** Importe ya aplicado antes de descartar los pagos (API 1.1). */
  importeAplicado?: string | null;
  /** Medios de pago descartados, p. ej. `["CASH", "ELECTRONIC"]`. */
  tiposPago?: string[];
  /** Cantidad de pagos descartados; no se expone su contenido. */
  pagosDescartados?: number | null;
  balanceId?: string | null;
  balanceNumber?: string | null;
  previousState?: string | null;
  failedEndpoint?: string | null;
  excepcion?: string | null;
  excepcionMensaje?: string | null;
}

export interface PosEventoDetalle extends PosEvento {
  valor: PosEventoValor | null;
}

export interface PosEventosPage {
  items: PosEvento[];
  total: number;
  page: number;
  limit: number;
  hayMas: boolean;
}

export interface PosAnalysis {
  ventana: PosVentana;
  generadoEn: string;
  fuente: PosFuente;
  kpis: PosKpis;
  series: PosSerie[];
  claves: PosClave[];
  versiones: PosVersion[];
  eventos: PosEventosPage;
  logs?: PosClientLog[];
  aviso: string;
}

export interface PosEventoResponse {
  evento: PosEventoDetalle;
  fuente: PosFuente;
}



