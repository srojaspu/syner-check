// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipHint } from "./TooltipHint";

afterEach(cleanup);

describe("TooltipHint", () => {
  it("muestra su contenido con el tooltip de la app", () => {
    render(
      <TooltipHint defaultOpen content={<p>Lote 5L02 · Desde A109</p>}>
        <span>Mismo lote</span>
      </TooltipHint>,
    );

    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("Lote 5L02 · Desde A109");
  });

  it("envuelve el disparador en el trigger de la app", () => {
    render(
      <TooltipHint content="Ayuda">
        <span>Ver detalle</span>
      </TooltipHint>,
    );

    const texto = screen.getByText("Ver detalle");
    expect(texto.closest('[data-slot="tooltip-trigger"]')).not.toBeNull();
  });
});
