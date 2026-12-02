import type { DocPayment, TipoDocumento } from "./types";

/** Valor que producción escribe cuando el dato no existe (`docs/posController.js`). */
const SENTINEL = "-";

export interface PagoDetalle {
  /** Etiqueta de SynerPos (`Payment.type`), p. ej. "Efectivo - Cobranza". */
  medio: string;
  /** `CardProviderN` que se guarda en MovSynerPos. */
  proveedor: string;
  /** `PanMaskN` que se guarda en MovSynerPos. */
  referencia: string;
  /** `authorization` de SynerPos, cuando viene. */
  autorizacion: string;
  importe: number;
  /** Moneda del propio pago; el documento puede estar en otra. */
  moneda: string | null;
}

export interface PagosDesglosados {
  pagos: PagoDetalle[];
  /**
   * Suma del tipo que MovSynerPos guarda en la columna `vuelto` (no ocupa un
   * slot de pago): `Efectivo - Pago` en B/F y `Efectivo - Cobranza` en NC.
   */
  vuelto: number;
}

function texto(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

/** `value || "-"` de producción: null, "" y 0 caen al sentinela. */
function orDash(value: unknown): string {
  if (value === null || value === undefined) return SENTINEL;
  if (typeof value === "string" && value.trim() === "") return SENTINEL;
  return String(value);
}

/** Réplica de `_abono_provider` de producción para ABONO_CUENTA. */
function abonoProvider(message: unknown): string {
  const text = String(message ?? "").toLowerCase();
  if (text.includes("bcp")) return "Abono Cta.BCP";
  if (text.includes("bbva")) return "Abono Cta.BBVA";
  if (text.includes("scotia")) return "Abono Cta.Scotia";
  if (text.includes("interbank")) return "Abono Cta.Interbank";
  if (text.includes("visa")) return "Visa Soles";
  if (text.includes("mastercard")) return "Mastercard Soles";
  if (text.includes("diners")) return "Diners Soles";
  if (text.includes("amex")) return "AMEX";
  return "Abono Cta.OTRO";
}

/** Tipo que MovSynerPos acumula en `vuelto` según el documento. */
function tipoVuelto(tipo: TipoDocumento): string {
  return tipo === "NOTA DE CREDITO" ? "Efectivo - Cobranza" : "Efectivo - Pago";
}

function detallePago(payment: DocPayment): Omit<PagoDetalle, "medio"> {
  const type = texto(payment.type);
  const currency = payment.currency?.isoCode ?? "";

  if (payment.pointsPaymentTypeKey != null) {
    const proveedor =
      payment.pointsPaymentTypeKey === "ABONO_CUENTA"
        ? abonoProvider(payment.message)
        : payment.pointsPaymentTypeValue || "Puntos";
    return {
      proveedor,
      referencia: `${payment.transactionId ?? ""} - ${payment.pointsAmount ?? 0}`,
      autorizacion: texto(payment.authorization),
      importe: Number(payment.amount ?? 0),
      moneda: payment.currency?.isoCode ?? null,
    };
  }

  const proveedor =
    type === "Efectivo - Cobranza" && currency === "USD"
      ? payment.cardProvider || `${type} - USD`
      : payment.cardProvider || type || "Pago";

  let referencia =
    type === "Tarjeta - Cobranza"
      ? orDash(payment.message)
      : orDash(payment.panMask);

  // Producción: la NC usada como medio pisa el PanMask del slot.
  if (payment.creditNote != null) referencia = String(payment.creditNote);

  return {
    proveedor,
    referencia,
    autorizacion: texto(payment.authorization),
    importe: Number(payment.amount ?? 0),
    moneda: payment.currency?.isoCode ?? null,
  };
}

/**
 * Traduce los `payments` de SynerPos al desglose que se ve en MovSynerPos:
 * `CardProviderN` → Proveedor, `PanMaskN` → Referencia y `vuelto` aparte.
 *
 * No reordena medios ni inventa filas: replica `docs/posController.js` y
 * `src/domain/movsynerpos.py`.
 */
export function desglosarPagos(
  tipo: TipoDocumento,
  payments?: DocPayment[] | null,
): PagosDesglosados {
  const vueltoTipo = tipoVuelto(tipo);
  const pagos: PagoDetalle[] = [];
  let vuelto = 0;

  for (const payment of payments ?? []) {
    if (!payment || typeof payment !== "object") continue;
    const type = texto(payment.type);
    if (type === vueltoTipo) {
      vuelto += Number(payment.amount ?? 0);
      continue;
    }
    pagos.push({
      medio: type || payment.medio || payment.name || "Pago",
      ...detallePago(payment),
    });
  }

  return { pagos, vuelto };
}
