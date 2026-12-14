// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TarjetaKpi } from "./TarjetaKpi";

afterEach(cleanup);

describe("TarjetaKpi", () => {
  it("pinta null como raya, nunca cero", () => {
    render(<TarjetaKpi titulo="Worker" valor={null} />);
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("muestra valor, delta y subtexto tal cual los entrega el servidor", () => {
    render(
      <TarjetaKpi
        titulo="FE hoy"
        valor="164 ejec."
        delta={{ texto: "+4,20% vs 7d ant.", tono: "neutro" }}
        subtexto="0 err · 21 inc. activas"
      />,
    );
    expect(screen.getByText("164 ejec.")).toBeTruthy();
    expect(screen.getByText("+4,20% vs 7d ant.")).toBeTruthy();
    expect(screen.getByText("0 err · 21 inc. activas")).toBeTruthy();
  });

  it("navega con un enlace real cuando recibe href", () => {
    render(
      <TarjetaKpi titulo="POS" valor="4.433 pend." href="#/observabilidad/pos" />,
    );
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("#/observabilidad/pos");
  });
});
