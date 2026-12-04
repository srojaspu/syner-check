// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AfectacionIntelisis } from "./AfectacionIntelisis";
import type {
  AfectacionTransito,
  AfectacionVenta,
} from "../api/types";

afterEach(cleanup);

const TRANSITO_MISMO_LOTE: AfectacionTransito = {
  id_inv: 4216471,
  mov_id: "120-1822",
  fecha_emision: "2026-10-22",
  almacen_origen: "A109",
  almacen_destino: "A120",
  articulo: "E100000066",
  serie_lote: "5L02",
  cantidad: 1,
  coincide_lote: true,
};

function data(overrides: Partial<AfectacionVenta> = {}): AfectacionVenta {
  return {
    disponible: true,
    datos_completos: true,
    faltantes: [],
    id_venta: 7548475,
    estatus: "PENDIENTE",
    estado: "pendiente",
    causa: "lote_fuera_almacen",
    diagnostico:
      "El lote/serie 6F03A3 del articulo E100000103 no existe en el almacen A120 (sucursal 120).",
    mov: "SE-Factura",
    mov_id: "120-00001695",
    sucursal: 120,
    sucursal_nombre: "Boutique Dior Jockey Plaza",
    almacen: "A120",
    fecha_registro: "2026-12-02 16:10:30",
    fecha_conclusion: null,
    movimiento_generado: true,
    intentos: 1,
    intentos_fallidos: 1,
    intentos_exitosos: 0,
    intentos_disponibles: true,
    lineas_disponibles: true,
    ultimo_intento: "2026-12-02 16:10:30",
    ultimo_usuario: "CAJABDJK10",
    ultimo_usuario_nombre: "Boutique Dior Cja SynerPos",
    ultimo_ok: 20090,
    ultimo_motivo: "El número de Serie/Lote no existe",
    ultimo_tipo: "ERROR",
    ultimo_ref: "Articulo: E100000103 - 6F03A3",
    ultimo_fallo_ok: 20090,
    ultimo_fallo_motivo: "El número de Serie/Lote no existe",
    ultimo_fallo_tipo: "ERROR",
    ultimo_fallo_ref: "Articulo: E100000103 - 6F03A3",
    ultimo_fallo_fecha: "2026-12-02 16:10:30",
    lineas_con_problema: 1,
    lineas: [
      {
        renglon: 1,
        articulo: "E100000103",
        sub_cuenta: "",
        serie_lote: "6F03A3",
        cantidad: 1,
        existe_en_almacen: false,
        existencia: 0,
        sucursales_con_lote: "1, 104, 110",
      },
    ],
    intentos_detalle: [
      {
        id: 21062805,
        accion: "AFECTAR",
        base: "TODO",
        generar_mov: "Todo",
        usuario: "CAJABDJK10",
        usuario_nombre: "Boutique Dior Cja SynerPos",
        fecha: "2026-12-02 16:10:30",
        ok: 20090,
        motivo: "El número de Serie/Lote no existe",
        tipo: "ERROR",
        referencia: "Articulo: E100000103 - 6F03A3",
        exito: false,
      },
    ],
    ...overrides,
  };
}

describe("AfectacionIntelisis", () => {  it("muestra el motivo, los intentos y el usuario responsable", () => {
    render(<AfectacionIntelisis data={data()} />);

    expect(screen.getAllByText("Pendiente").length).toBeGreaterThan(0);
    expect(screen.getByText("Lote fuera del almacén")).toBeTruthy();
    expect(screen.getByText(/no existe en el almacen A120/)).toBeTruthy();
    expect(screen.getAllByText("20090").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Falló").length).toBe(1);
    expect(
      screen.getAllByText("Boutique Dior Cja SynerPos").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("CAJABDJK10").length).toBeGreaterThan(0);
    // La linea del lote no existe en el almacen del documento.
    expect(screen.getByText("No")).toBeTruthy();
    expect(screen.getByText("1, 104, 110")).toBeTruthy();
  });

  it("avisa cuando falta un grant sin inventar el motivo", () => {
    render(
      <AfectacionIntelisis
        data={data({
          faltantes: ["AfectarBitacora", "SerieLote"],
          intentos: 0,
          intentos_disponibles: false,
          lineas: [],
          lineas_disponibles: false,
        })}
      />,
    );

    expect(
      screen.getByText(/Falta permiso de lectura sobre/),
    ).toBeTruthy();
    expect(screen.getByText(/AfectarBitacora, SerieLote/)).toBeTruthy();
    expect(
      screen.getByText(/No se pudo leer la bitácora de afectación/),
    ).toBeTruthy();
  });

  it("distingue una venta sin datos de una degradada", () => {
    render(
      <AfectacionIntelisis
        data={{
          disponible: false,
          id_venta: 1,
          motivo: "sin_permiso",
          detalle: "El login de lectura no tiene SELECT sobre Venta.",
        }}
      />,
    );

    expect(
      screen.getByText(/No se pudo leer la afectación en Intelisis/),
    ).toBeTruthy();
    expect(screen.getByText(/SELECT sobre Venta/)).toBeTruthy();
  });

  it("muestra tránsitos pendientes del mismo lote y el detalle para afectarlo", () => {
    render(
      <AfectacionIntelisis
        data={data({
          causa: "transito_pendiente",
          diagnostico:
            "Falta existencia del lote/serie 5L02 del articulo E100000066 en el almacen A120 (sucursal 120), pero existe el transito pendiente 120-1822 (desde A109, 2026-10-22) con 1 unid. del mismo lote. Afecta el transito en Intelisis para liberar la venta.",
          transitos_disponibles: true,
          transitos_pendientes: [TRANSITO_MISMO_LOTE],
          lineas_con_transito: 1,
          lineas_con_transito_lote: 1,
          lineas: [
            {
              renglon: 1,
              articulo: "E100000066",
              sub_cuenta: "",
              serie_lote: "5L02",
              cantidad: 1,
              existe_en_almacen: true,
              existencia: 0,
              sucursales_con_lote: "",
              sin_stock: true,
              transitos_pendientes: [TRANSITO_MISMO_LOTE],
              cantidad_en_transito_lote: 1,
              cantidad_en_transito_articulo: 1,
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("Tránsito pendiente")).toBeTruthy();
    expect(screen.getByText("Sin stock")).toBeTruthy();
    expect(screen.getByText("Mismo lote · +1")).toBeTruthy();
    expect(
      screen.getByText("Tránsitos pendientes hacia A120 (1)"),
    ).toBeTruthy();
    expect(screen.getAllByText("120-1822").length).toBeGreaterThan(0);
    expect(screen.getByText("A109")).toBeTruthy();
    expect(screen.getByText("Mismo lote")).toBeTruthy();
  });

  it("diferencia un tránsito de otro lote y avisa si falta permiso sobre Inv/InvD", () => {
    const transitoOtro = {
      id_inv: 4259645,
      mov_id: "922-3749",
      fecha_emision: "2026-12-03",
      almacen_origen: "LU003",
      almacen_destino: "A922",
      articulo: "PF03927",
      serie_lote: "J0033",
      cantidad: 7,
      coincide_lote: false,
    };

    const { rerender } = render(
      <AfectacionIntelisis
        data={data({
          causa: "sin_stock_lote",
          almacen: "A922",
          transitos_disponibles: true,
          transitos_pendientes: [transitoOtro],
          lineas: [
            {
              renglon: 1,
              articulo: "PF03927",
              sub_cuenta: "",
              serie_lote: "I0107",
              cantidad: 2,
              existe_en_almacen: true,
              existencia: 1,
              sucursales_con_lote: "",
              sin_stock: true,
              transitos_pendientes: [transitoOtro],
              cantidad_en_transito_lote: 0,
              cantidad_en_transito_articulo: 7,
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("Sin existencia en almacén")).toBeTruthy();
    expect(screen.getByText("Insuf.")).toBeTruthy();
    expect(screen.getByText("Otro lote · +7")).toBeTruthy();
    expect(screen.getByText("Otro lote")).toBeTruthy();

    rerender(
      <AfectacionIntelisis
        data={data({
          faltantes: ["Inv"],
          transitos_disponibles: false,
          transitos_pendientes: [],
        })}
      />,
    );

    expect(screen.getByText("Sin permiso")).toBeTruthy();
    expect(
      screen.getByText(/falta permiso sobre Inv\/InvD/i),
    ).toBeTruthy();
  });
});
