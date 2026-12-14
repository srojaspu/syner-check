// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { FrescuraFuente } from "../../api/observabilidad";
import { BandaFrescura } from "./BandaFrescura";

afterEach(cleanup);

const FUENTES: FrescuraFuente[] = [
  {
    fuente: "FE_Ejecucion",
    ultimo: "2026-12-14T11:34:37-05:00",
    lag_min: 2,
    umbral_min: 15,
    estado: "ok",
    etl_estado: "OK",
    etl_ultimo_ok: "2026-12-14T11:35:01-05:00",
    actualizado: "2026-12-14T11:35:04-05:00",
    mart_lag_min: 1,
    mart_estancado: false,
    motivo: null,
  },
  {
    fuente: "POS_Eventos",
    ultimo: "2026-12-13T19:15:16-05:00",
    lag_min: 985,
    umbral_min: 60,
    estado: "atrasado",
    etl_estado: "OK",
    etl_ultimo_ok: "2026-12-14T11:35:04-05:00",
    actualizado: "2026-12-14T11:35:04-05:00",
    mart_lag_min: 1,
    mart_estancado: false,
    motivo: "origen_sin_actividad",
  },
  {
    fuente: "Libros_PLE",
    ultimo: null,
    lag_min: null,
    umbral_min: 720,
    estado: "sin_dato",
    etl_estado: null,
    etl_ultimo_ok: null,
    actualizado: null,
    mart_lag_min: null,
    mart_estancado: false,
    motivo: null,
  },
];

describe("BandaFrescura", () => {
  it("renderiza los 3 estados con texto, no solo color", () => {
    const { container } = render(<BandaFrescura fuentes={FUENTES} />);

    expect(screen.getByText("FE_Ejecucion: al día")).toBeTruthy();
    expect(screen.getByText("POS_Eventos: atrasado")).toBeTruthy();
    expect(screen.getByText("Libros_PLE: sin dato")).toBeTruthy();
    expect(screen.getByText("1 fuente con dato atrasado")).toBeTruthy();
    expect(container.querySelector("[title]")).toBeNull();
  });

  it("envuelve cada fuente en el trigger de TooltipHint", () => {
    render(<BandaFrescura fuentes={FUENTES} />);

    const pill = screen.getByText("POS_Eventos: atrasado");
    expect(pill.closest('[data-slot="tooltip-trigger"]')).not.toBeNull();
  });

  it("muestra estado de carga sin fuentes", () => {
    render(<BandaFrescura fuentes={[]} cargando />);
    expect(screen.getByText("Verificando frescura de datos…")).toBeTruthy();
  });
});
