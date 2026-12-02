import { describe, expect, it } from "vitest";
import { estadoFlujoIntelisis, estatusIntelisis } from "./intelisisFlujo";
import type { Voucher } from "./types";

function doc(intelisis?: Record<string, unknown>): Voucher {
  return {
    oid: "1",
    number: "BS29-00003455",
    tipo: "BOLETA",
    in_sql: true,
    intelisis,
  };
}

describe("estadoFlujoIntelisis", () => {
  it("traduce CONCLUIDO a COMPLETO", () => {
    expect(estadoFlujoIntelisis(doc({ EstatusIntelisis: "CONCLUIDO" }))).toBe(
      "COMPLETO",
    );
  });

  it("separa SINAFECTAR de PENDIENTE", () => {
    expect(estadoFlujoIntelisis(doc({ EstatusIntelisis: "SINAFECTAR" }))).toBe(
      "SIN_AFECTAR",
    );
    expect(estadoFlujoIntelisis(doc({ EstatusIntelisis: "PENDIENTE" }))).toBe(
      "PENDIENTE",
    );
  });

  it("traduce CANCELADO y tolera espacios/minusculas", () => {
    expect(
      estadoFlujoIntelisis(doc({ EstatusIntelisis: " cancelado " })),
    ).toBe("CANCELADO");
  });

  it("sin cabecera Intelisis cae en PENDIENTE como antes", () => {
    expect(estadoFlujoIntelisis(doc())).toBe("PENDIENTE");
    expect(estadoFlujoIntelisis(doc({ EstatusIntelisis: null }))).toBe(
      "PENDIENTE",
    );
  });
});

describe("estatusIntelisis", () => {
  it("normaliza el estatus y tolera intelisis no-objeto", () => {
    expect(estatusIntelisis(doc({ EstatusIntelisis: "  sinafectar " }))).toBe(
      "SINAFECTAR",
    );
    expect(estatusIntelisis(doc())).toBe("");
  });
});
