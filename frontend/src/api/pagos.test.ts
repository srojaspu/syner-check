import { describe, expect, it } from "vitest";
import { desglosarPagos } from "./pagos";
import type { DocPayment } from "./types";

function pago(overrides: Partial<DocPayment> = {}): DocPayment {
  return {
    type: "Efectivo - Cobranza",
    amount: 100,
    currency: { isoCode: "PEN" },
    ...overrides,
  };
}

describe("desglosarPagos · réplica de lo que guarda MovSynerPos", () => {
  it("efectivo: CardProvider es el propio type y el PanMask queda en '-'", () => {
    const { pagos, vuelto } = desglosarPagos("BOLETA", [
      pago({ name: "PP-187145", amount: 5042.99 }),
    ]);

    expect(vuelto).toBe(0);
    expect(pagos).toEqual([
      {
        medio: "Efectivo - Cobranza",
        proveedor: "Efectivo - Cobranza",
        referencia: "-",
        autorizacion: "",
        importe: 5042.99,
        moneda: "PEN",
      },
    ]);
  });

  it("efectivo en USD agrega el sufijo de moneda", () => {
    const { pagos } = desglosarPagos("FACTURA", [
      pago({ currency: { isoCode: "USD" }, amount: 50 }),
    ]);

    expect(pagos[0].proveedor).toBe("Efectivo - Cobranza - USD");
  });

  it("separa 'Efectivo - Pago' como vuelto y no lo lista como medio", () => {
    const { pagos, vuelto } = desglosarPagos("BOLETA", [
      pago({ amount: 400 }),
      pago({ type: "Efectivo - Pago", amount: 81.98 }),
      pago({ type: "Tarjeta - Cobranza", cardProvider: "VISA", message: "8518", amount: 39 }),
    ]);

    expect(vuelto).toBe(81.98);
    expect(pagos.map((p) => p.medio)).toEqual([
      "Efectivo - Cobranza",
      "Tarjeta - Cobranza",
    ]);
    expect(pagos[1]).toMatchObject({
      proveedor: "VISA",
      referencia: "8518",
      importe: 39,
    });
  });

  it("pago electrónico: proveedor de tarjeta, PanMask y autorización", () => {
    const { pagos } = desglosarPagos("FACTURA", [
      pago({
        type: "Pago Electronico - Cobranza",
        medio: "TARJETA",
        cardProvider: "VISA",
        panMask: "428076**2387",
        authorization: "006310",
        amount: 1975,
      }),
    ]);

    expect(pagos[0]).toMatchObject({
      medio: "Pago Electronico - Cobranza",
      proveedor: "VISA",
      referencia: "428076**2387",
      autorizacion: "006310",
    });
  });

  it("puntos: usa pointsPaymentTypeValue y 'transacción - puntos'", () => {
    const { pagos } = desglosarPagos("BOLETA", [
      pago({
        type: "Reg. de cobro con puntos",
        pointsPaymentTypeKey: "SENTUA_POINTS",
        pointsPaymentTypeValue: "Sentua Beauty Club",
        transactionId: "",
        pointsAmount: 0,
        amount: 5.55,
      }),
    ]);

    expect(pagos[0]).toMatchObject({
      proveedor: "Sentua Beauty Club",
      referencia: " - 0",
      importe: 5.55,
    });
  });

  it("abono a cuenta: resuelve el banco desde el mensaje", () => {
    const { pagos } = desglosarPagos("BOLETA", [
      pago({
        type: "Reg. de cobro con puntos",
        pointsPaymentTypeKey: "ABONO_CUENTA",
        message: "ABONO BCP SINTETICO",
        transactionId: "TX-001",
        pointsAmount: 500,
      }),
    ]);

    expect(pagos[0]).toMatchObject({
      proveedor: "Abono Cta.BCP",
      referencia: "TX-001 - 500",
    });
  });

  it("nota de crédito como medio: pisa el PanMask con la serie", () => {
    const { pagos } = desglosarPagos("BOLETA", [
      pago({
        type: "Pago con Nota de Credito",
        creditNote: "BS30-00000017",
        amount: 789,
      }),
    ]);

    expect(pagos[0]).toMatchObject({
      proveedor: "Pago con Nota de Credito",
      referencia: "BS30-00000017",
    });
  });

  it("en NC el vuelto es 'Efectivo - Cobranza' (no 'Efectivo - Pago')", () => {
    const { pagos, vuelto } = desglosarPagos("NOTA DE CREDITO", [
      pago({ type: "Efectivo - Cobranza", amount: 5 }),
      pago({ type: "Efectivo - Pago", amount: 10 }),
    ]);

    expect(vuelto).toBe(5);
    expect(pagos.map((p) => p.medio)).toEqual(["Efectivo - Pago"]);
  });

  it("tolera payments nulos o vacíos", () => {
    expect(desglosarPagos("BOLETA", null)).toEqual({ pagos: [], vuelto: 0 });
    expect(desglosarPagos("BOLETA", [])).toEqual({ pagos: [], vuelto: 0 });
  });
});
