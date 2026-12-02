import type { Voucher } from "./types";

/**
 * Estados del eje Intelisis de la tabla de comprobantes.
 *
 * Los valores son las claves que alimentan el filtro de la columna "Flujo" y
 * el Excel exportado; no son el estatus crudo de `dbo.Venta`.
 */
export type IntelisisFlowState =
  | "COMPLETO"
  | "PENDIENTE"
  | "SIN_AFECTAR"
  | "CANCELADO";

/** Estatus crudo de `dbo.Venta` (PUnidas), normalizado para comparar. */
export function estatusIntelisis(doc: Voucher): string {
  const raw = doc.intelisis;
  if (typeof raw !== "object" || raw === null) return "";
  return String(
    (raw as Record<string, unknown>).EstatusIntelisis ?? "",
  )
    .trim()
    .toUpperCase();
}

/**
 * Traduce `Venta.Estatus` al estado del flujo.
 *
 * `SINAFECTAR` es un borrador del ERP (sin registro ni comprobante emitido):
 * se informa aparte para no confundirlo con `PENDIENTE`, que ya esta
 * registrado y solo espera conclusion.
 */
export function estadoFlujoIntelisis(doc: Voucher): IntelisisFlowState {
  const estatus = estatusIntelisis(doc);
  if (estatus === "CONCLUIDO") return "COMPLETO";
  if (estatus === "CANCELADO") return "CANCELADO";
  if (estatus === "SINAFECTAR") return "SIN_AFECTAR";
  return "PENDIENTE";
}
