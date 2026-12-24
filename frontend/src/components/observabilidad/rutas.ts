import type { AlertaItem } from "../../api/observabilidad";
import { nombreDestino } from "./etiquetas";

/**
 * Validación y construcción centralizada de enlaces internos del módulo de
 * Observabilidad. Evita rutas inseguras (p. ej. protocolos externos o
 * `javascript:`) y asegura que cada deep-link viaje con parámetros válidos
 * para la pantalla de destino.
 */

const RUTA_INTERNA_SEGURA =
  /^#\/(observabilidad|intelisis-ufe|terminales|comprobantes|series-sucursal)(\/[a-z0-9-]+)?(\?[^#\s]*)?$/i;

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Tope real aceptado por la pantalla de Terminales (`src/domain/pos_logs.py`). */
export const MAX_DIAS_TERMINALES = 31;

/** Devuelve la ruta solo si pertenece a la whitelist de hashes internos de la app. */
export function sanitizarRutaInterna(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const texto = raw.trim();
  if (!RUTA_INTERNA_SEGURA.test(texto)) return null;
  return texto;
}

export interface DestinoAlerta {
  href: string | null;
  etiqueta: string;
  /** True cuando la alerta apunta al estado de actualización de fuentes. */
  enfocarFuentes?: boolean;
}

const RUTA_FALLBACK_PROCESO: Record<string, string> = {
  libros: "#/observabilidad/libros",
  almacen: "#/observabilidad/almacen",
  "almacén": "#/observabilidad/almacen",
};

function rutaEfectivaAlerta(
  clave: string,
  proceso: string,
  rutaCruda: string | null | undefined,
): string | null {
  const candidata = sanitizarRutaInterna(rutaCruda);
  const esGenerica = !candidata || candidata.toLowerCase() === "#/observabilidad";
  if (!esGenerica) return candidata;
  if (clave === "sire_estancada") return "#/observabilidad/libros";
  return RUTA_FALLBACK_PROCESO[proceso] ?? candidata;
}

/**
 * Resuelve de forma segura y consistente a dónde debe llevar una alerta.
 * Corrige rutas genéricas (`#/observabilidad`) para que ninguna acción quede
 * apuntando sin efecto a la misma pantalla.
 */
export function resolverDestinoAlerta(
  alerta: Pick<AlertaItem, "clave" | "proceso" | "ruta_ui">,
): DestinoAlerta {
  const clave = (alerta.clave || "").trim().toLowerCase();
  const proceso = (alerta.proceso || "").trim().toLowerCase();

  if (clave === "frescura") {
    return {
      href: null,
      etiqueta: "Ver estado de fuentes",
      enfocarFuentes: true,
    };
  }

  const destino = rutaEfectivaAlerta(clave, proceso, alerta.ruta_ui);
  if (!destino) {
    return { href: null, etiqueta: "Sin vista asociada" };
  }
  return {
    href: destino,
    etiqueta: `Revisar en ${nombreDestino(destino)}`,
  };
}

function esIdVentaValido(idVenta: number | null | undefined): idVenta is number {
  return typeof idVenta === "number" && Number.isInteger(idVenta) && idVenta > 0;
}

/**
 * Enlace seguro hacia Intelisis UFE.
 * - Con `documento` y/o `idVenta`: abre la búsqueda por comprobante y despliega
 *   automáticamente la ficha de trazabilidad correspondiente.
 * - Con `desde` y `hasta` (sin documento): abre Intelisis UFE en el período
 *   indicado (acotado al máximo de 31 días) y aplica la consulta.
 */
export function hrefIntelisisUfe(opciones: {
  documento?: string | null;
  idVenta?: number | null;
  desde?: string | null;
  hasta?: string | null;
}): string | null {
  const qs = new URLSearchParams();
  const doc = (opciones.documento ?? "").trim();
  if (doc) qs.set("documento", doc);
  if (esIdVentaValido(opciones.idVenta)) qs.set("id_venta", String(opciones.idVenta));

  if (qs.size > 0) return `#/intelisis-ufe?${qs.toString()}`;

  const rango = acotarRangoFechas(
    opciones.desde ?? "",
    opciones.hasta ?? "",
    MAX_DIAS_TERMINALES,
  );
  if (!rango) return null;
  qs.set("desde", rango.desde);
  qs.set("hasta", rango.hasta);
  return `#/intelisis-ufe?${qs.toString()}`;
}

export interface EnlacePeriodoUfe {
  href: string | null;
  acotado: boolean;
  desdeEfectivo: string;
  hastaEfectivo: string;
}

/**
 * Enlace seguro hacia Intelisis UFE para un período explícito. Si el rango
 * supera el máximo del destino (31 días) lo acota y lo indica con `acotado`
 * para que la UI no silencie el recorte.
 */
export function enlaceIntelisisUfePeriodo(
  desde: string,
  hasta: string,
): EnlacePeriodoUfe {
  const rango = acotarRangoFechas(desde, hasta, MAX_DIAS_TERMINALES);
  if (!rango) {
    return {
      href: null,
      acotado: false,
      desdeEfectivo: desde,
      hastaEfectivo: hasta,
    };
  }
  const qs = new URLSearchParams({
    desde: rango.desde,
    hasta: rango.hasta,
  });
  return {
    href: `#/intelisis-ufe?${qs.toString()}`,
    acotado: rango.acotado,
    desdeEfectivo: rango.desde,
    hastaEfectivo: rango.hasta,
  };
}

function acotarRangoFechas(
  desde: string,
  hasta: string,
  maxDias: number,
): { desde: string; hasta: string; acotado: boolean } | null {
  if (!FECHA_ISO.test(desde) || !FECHA_ISO.test(hasta)) return null;
  const inicioMs = Date.parse(`${desde}T00:00:00Z`);
  const finMs = Date.parse(`${hasta}T00:00:00Z`);
  if (Number.isNaN(inicioMs) || Number.isNaN(finMs) || finMs < inicioMs) {
    return null;
  }
  const diaMs = 24 * 60 * 60 * 1000;
  const dias = Math.round((finMs - inicioMs) / diaMs) + 1;
  if (dias <= maxDias) {
    return { desde, hasta, acotado: false };
  }
  const nuevoInicio = new Date(finMs - (maxDias - 1) * diaMs)
    .toISOString()
    .slice(0, 10);
  return { desde: nuevoInicio, hasta, acotado: true };
}

/**
 * Enlace seguro hacia Terminales en la ventana analizada.
 * Terminales admite hasta 31 días; si Observabilidad está en 90 días, se acota
 * automáticamente a los últimos 31 días para evitar errores al abrir la vista.
 */
export function hrefTerminales(
  desde: string,
  hasta: string,
): { href: string; acotado: boolean; desdeEfectivo: string; hastaEfectivo: string } {
  const rango = acotarRangoFechas(desde, hasta, MAX_DIAS_TERMINALES);
  if (!rango) {
    return {
      href: "#/terminales",
      acotado: false,
      desdeEfectivo: desde,
      hastaEfectivo: hasta,
    };
  }
  const qs = new URLSearchParams({
    desde: rango.desde,
    hasta: rango.hasta,
  });
  return {
    href: `#/terminales?${qs.toString()}`,
    acotado: rango.acotado,
    desdeEfectivo: rango.desde,
    hastaEfectivo: rango.hasta,
  };
}
