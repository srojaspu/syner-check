import type { AlertaItem } from "../../api/observabilidad";

/** Etiquetas formales y comprensibles para las fuentes de datos del mart. */
const FUENTES: Record<string, { nombre: string; descripcion: string }> = {
  FE_Ejecucion: {
    nombre: "Generador FE",
    descripcion: "Ejecuciones del generador de comprobantes electrónicos en Intelisis.",
  },
  FE_Portal: {
    nombre: "Portal Carvajal",
    descripcion: "Cargas activas y estados de aceptación en el portal OSE.",
  },
  FE_Worker: {
    nombre: "Servicio de reenvío FE",
    descripcion: "Latido y estado del servicio encargado de procesar la cola de reenvíos.",
  },
  POS_Eventos: {
    nombre: "Eventos POS",
    descripcion: "Cola de sincronización de eventos (EventoD) desde puntos de venta.",
  },
  Syner_LogPU: {
    nombre: "Registros SynerPos",
    descripcion: "Eventos técnicos y de integración registrados por SynerPos.",
  },
  SUNAT_Http: {
    nombre: "Validador SUNAT",
    descripcion: "Solicitudes HTTP registradas por el servicio de validación SUNAT.",
  },
  PLE: {
    nombre: "Libros PLE",
    descripcion: "Ejecuciones de generación de libros electrónicos contables (PLE).",
  },
  SIRE: {
    nombre: "Cargas SIRE",
    descripcion: "Control de cargas contables enviadas al sistema SIRE.",
  },
  Almacen: {
    nombre: "Lotes de almacén",
    descripcion: "Inventario de lotes y control de fechas de vencimiento en almacén.",
  },
};

export function nombreFuente(clave: string): string {
  return FUENTES[clave]?.nombre ?? clave;
}

export function descripcionFuente(clave: string): string | null {
  return FUENTES[clave]?.descripcion ?? null;
}

/** Títulos formales para las reglas de alerta (evita exponer claves técnicas crudas). */
const REGLAS: Record<string, string> = {
  fe_worker: "Servicio de reenvío FE sin respuesta",
  fe_error: "Errores en el generador de facturación electrónica",
  fe_procesando: "Procesos de facturación electrónica retenidos",
  sunat_trabajo_error: "Lotes de validación SUNAT con error",
  sunat_429: "Límite de consultas SUNAT superado (HTTP 429)",
  sire_estancada: "Cargas SIRE detenidas en proceso",
  pos_backlog: "Acumulación de eventos POS pendientes",
  pos_no_enviados: "Comprobantes POS pendientes de envío a Intelisis",
  frescura: "Fuentes sin actualización reciente",
};

export function tituloRegla(clave: string): string {
  return REGLAS[clave] ?? clave;
}

const ESTADOS_WORKER: Record<string, string> = {
  EN_ESPERA: "En espera",
  PROCESANDO: "Procesando",
  EJECUTANDO: "En ejecución",
  DETENIDO: "Detenido",
  ERROR: "Con error",
};

export function etiquetaEstadoWorker(estado: string | null | undefined): string | null {
  if (!estado) return null;
  const clave = estado.trim().toUpperCase();
  return ESTADOS_WORKER[clave] ?? estado;
}

const ESTADOS_SUNAT_TRABAJO: Record<string, { etiqueta: string; tono: "ok" | "alerta" | "critico" | "neutro" }> = {
  COMPLETADO: { etiqueta: "Completado", tono: "ok" },
  COMPLETADO_ERROR: { etiqueta: "Completado con errores", tono: "alerta" },
  ERROR: { etiqueta: "Con error", tono: "critico" },
  EN_PROCESO: { etiqueta: "En proceso", tono: "neutro" },
  PENDIENTE: { etiqueta: "Pendiente", tono: "neutro" },
};

export function estadoSunatTrabajo(estado: string | null | undefined) {
  if (!estado) return { etiqueta: "Sin estado", tono: "neutro" as const };
  const clave = estado.trim().toUpperCase();
  return (
    ESTADOS_SUNAT_TRABAJO[clave] ?? {
      etiqueta: estado,
      tono: "neutro" as const,
    }
  );
}

const ERRORES_SUNAT: Record<string, { etiqueta: string; detalle: string }> = {
  RESPUESTA_INCOMPLETA: {
    etiqueta: "Respuesta incompleta de SUNAT",
    detalle: "El servicio externo de SUNAT devolvió una respuesta parcial o vacía.",
  },
  HTTP_SUNAT: {
    etiqueta: "Error de comunicación con SUNAT",
    detalle: "Fallo HTTP o tiempo de espera agotado al consultar a SUNAT.",
  },
  ERROR_TECNICO: {
    etiqueta: "Error técnico del validador",
    detalle: "Incidencia interna en el servicio de validación local.",
  },
  SIN_CLASIFICAR: {
    etiqueta: "Sin clasificación específica",
    detalle: "El lote registró un error sin categoría detallada en la respuesta.",
  },
};

export function infoErrorSunat(tipo: string | null | undefined) {
  if (!tipo) {
    return { etiqueta: "Sin clasificación", detalle: null };
  }
  const clave = tipo.trim().toUpperCase();
  return (
    ERRORES_SUNAT[clave] ?? {
      etiqueta: tipo,
      detalle: null,
    }
  );
}

const TIPOS_EVENTO_POS: Record<string, { etiqueta: string; descripcion: string }> = {
  U: {
    etiqueta: "Actualización (U)",
    descripcion: "Eventos de actualización de registros pendientes de sincronizar.",
  },
  I: {
    etiqueta: "Inserción (I)",
    descripcion: "Eventos de creación de nuevos registros pendientes de sincronizar.",
  },
  D: {
    etiqueta: "Eliminación (D)",
    descripcion: "Eventos de baja o eliminación pendientes de sincronizar.",
  },
};

export function infoTipoEventoPos(tipo: string | null | undefined) {
  if (!tipo) return { etiqueta: "Sin tipo", descripcion: null };
  const clave = tipo.trim().toUpperCase();
  return (
    TIPOS_EVENTO_POS[clave] ?? {
      etiqueta: tipo,
      descripcion: null,
    }
  );
}

const ESTADOS_PLE: Record<string, { etiqueta: string; tono: "ok" | "critico" | "alerta" | "neutro" }> = {
  TERMINADO: { etiqueta: "Finalizado", tono: "ok" },
  OK: { etiqueta: "Finalizado", tono: "ok" },
  ERROR: { etiqueta: "Con error", tono: "critico" },
  PROCESANDO: { etiqueta: "En proceso", tono: "alerta" },
};

export function estadoLibroPle(estado: string | null | undefined) {
  if (!estado) return { etiqueta: "Sin estado", tono: "neutro" as const };
  const clave = estado.trim().toUpperCase();
  if (clave.includes("ERROR")) {
    return { etiqueta: "Con error", tono: "critico" as const };
  }
  return (
    ESTADOS_PLE[clave] ?? {
      etiqueta: estado,
      tono: "neutro" as const,
    }
  );
}

/** Pluralización natural en español (evita fórmulas mecánicas como `fuente(s)`). */
export function plural(
  cantidad: number,
  singular: string,
  pluralForma: string,
): string {
  return `${cantidad.toLocaleString("es-PE")} ${
    cantidad === 1 ? singular : pluralForma
  }`;
}

export const PESO_SEVERIDAD: Record<string, number> = {
  critica: 0,
  alta: 1,
  media: 2,
  baja: 3,
};

/** Ordena alertas priorizando las más críticas primero (sin mutar el arreglo original). */
export function ordenarAlertasPorSeveridad(items: AlertaItem[]): AlertaItem[] {
  return [...items].sort((a, b) => {
    const pesoA = PESO_SEVERIDAD[a.severidad.toLowerCase()] ?? 9;
    const pesoB = PESO_SEVERIDAD[b.severidad.toLowerCase()] ?? 9;
    return pesoA - pesoB;
  });
}

const NOMBRES_DESTINO: Record<string, string> = {
  "#/observabilidad/fe": "Facturación Electrónica",
  "#/observabilidad/sunat": "Validador SUNAT",
  "#/observabilidad/pos": "POS e Integración",
  "#/observabilidad/alertas": "Alertas e historial",
  "#/observabilidad/libros": "Libros y SIRE",
  "#/observabilidad/almacen": "Almacén y accesos",
  "#/observabilidad": "Resumen general",
  "#/intelisis-ufe": "Intelisis UFE",
  "#/terminales": "Terminales",
  "#/comprobantes": "SynerPos",
};

/** Traduce un destino hash a un nombre legible para los botones de navegación. */
export function nombreDestino(href: string): string {
  const limpio = href.split("?")[0].toLowerCase();
  return NOMBRES_DESTINO[limpio] ?? "detalle";
}
