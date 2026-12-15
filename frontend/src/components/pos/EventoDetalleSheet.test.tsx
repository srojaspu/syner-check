// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PosEventoDetalle } from "../../api/types";
import { NIVEL_CRITERIO } from "./posCatalog";
import { EventoDetalleSheet } from "./EventoDetalleSheet";

afterEach(() => {
  cleanup();
});

const DESCARTADO: PosEventoDetalle = {
  oid: "80957.49465",
  fecha: "2026-11-18T17:11:27.250-05:00",
  nivel: "WARN",
  clave: "SALE_PAYMENTS_DISCARDED",
  instancia: "Modulo Semi - La Rambla",
  mensaje:
    "Applied payments discarded: the operator left the payment screen before emission. Order 03902, PEN 53.47.",
  pedido: "03902",
  importe: "53.47",
  moneda: "PEN",
  serial: "S1",
  version: "3.2.3",
  valor: {
    version: "3.2.3",
    serial: "S1",
    pedido: "03902",
    importe: "53.47",
    moneda: "PEN",
    elapsedMs: null,
    tipoDocumento: null,
    documento: null,
    pasarela: null,
    panEnmascarado: null,
    importeAplicado: "35.00",
    tiposPago: ["CASH", "ELECTRONIC"],
    pagosDescartados: 2,
  },
};

function pintar(evento: PosEventoDetalle) {
  render(
    <EventoDetalleSheet
      open
      onOpenChange={vi.fn()}
      loading={false}
      evento={evento}
    />,
  );
  return screen.getByLabelText("Detalle del evento");
}

describe("EventoDetalleSheet — criterio de nivel y pagos descartados (API 1.1)", () => {
  it("explica el criterio de Advertencia y muestra los importes aplicados", () => {
    const sheet = pintar(DESCARTADO);

    expect(within(sheet).getByText(NIVEL_CRITERIO.WARN)).toBeTruthy();
    expect(
      within(sheet).getByText(
        "El operador salió del pago con importes ya aplicados y los descartó. No se emitió comprobante; el pedido queda abierto para volver a cobrarlo.",
      ),
    ).toBeTruthy();

    const interpretacion = within(sheet).getByText(/Aplicado 35\.00 PEN/);
    expect(interpretacion.textContent).toContain("Medios: Efectivo, Pasarela");

    expect(
      within(sheet).getByText("Importe aplicado antes de salir"),
    ).toBeTruthy();
    expect(within(sheet).getByText("35.00 PEN")).toBeTruthy();
    expect(within(sheet).getByText("Pagos descartados")).toBeTruthy();
    expect(within(sheet).getByText("2")).toBeTruthy();
  });

  it("muestra el criterio de Error para una emisión inconclusa", () => {
    const sheet = pintar({
      ...DESCARTADO,
      oid: "80957.50000",
      nivel: "ERROR",
      clave: "SALE_EMISSION_INCONCLUSIVE",
      valor: null,
    });

    expect(within(sheet).getByText(NIVEL_CRITERIO.ERROR)).toBeTruthy();
    expect(within(sheet).queryByText("Pagos descartados")).toBeNull();
  });
});
