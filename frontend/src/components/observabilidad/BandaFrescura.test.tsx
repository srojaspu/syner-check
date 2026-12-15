// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { FrescuraFuente } from "../../api/observabilidad";
import { BandaFrescura, ayudaActualizacion } from "./BandaFrescura";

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
    fuente: "PLE",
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
  it("renderiza los 3 estados con lenguaje formal y texto, no solo color", () => {
    const { container } = render(<BandaFrescura fuentes={FUENTES} />);

    expect(screen.getByText("Actualización de datos")).toBeTruthy();
    expect(screen.getByText("Generador FE: actualizado")).toBeTruthy();
    expect(screen.getByText("Eventos POS: desactualizado")).toBeTruthy();
    expect(screen.getByText("Libros PLE: sin datos")).toBeTruthy();
    expect(
      screen.getByText(/1 fuente desactualizada · proceso automático operativo/),
    ).toBeTruthy();
    expect(container.querySelector("[title]")).toBeNull();
  });

  it("envuelve cada fuente en el trigger de TooltipHint", () => {
    render(<BandaFrescura fuentes={FUENTES} />);

    const pill = screen.getByText("Eventos POS: desactualizado");
    expect(pill.closest('[data-slot="tooltip-trigger"]')).not.toBeNull();
  });

  it("muestra estado de carga sin fuentes", () => {
    render(<BandaFrescura fuentes={[]} cargando />);
    expect(
      screen.getByText("Verificando actualización de datos…"),
    ).toBeTruthy();
  });

  it("resume el mart detenido y explica el motivo en lenguaje formal", () => {
    const estancada: FrescuraFuente = {
      ...FUENTES[0],
      actualizado: "2026-12-14T10:29:00-05:00",
      mart_lag_min: 71,
      mart_estancado: true,
      estado: "atrasado",
      motivo: "etl_error",
      etl_estado: "ERROR",
    };
    render(<BandaFrescura fuentes={[estancada]} />);

    expect(screen.getByText("Datos sin actualizar hace 1 h 11 min")).toBeTruthy();
    const ayuda = ayudaActualizacion(estancada);
    expect(ayuda).toContain("no se actualizan desde hace 1 h 11 min");
    expect(ayuda).toContain("puede estar desactualizada");
  });
});
