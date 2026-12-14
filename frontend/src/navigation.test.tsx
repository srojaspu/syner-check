// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PrimaryNav } from "./components/PrimaryNav";
import { rutaDesdeHash, ubicacionDesdeHash } from "./hooks/useHashRoute";

afterEach(cleanup);

describe("ruteo por hash", () => {
  it("mapea las secciones conocidas", () => {
    expect(rutaDesdeHash("#/comprobantes")).toBe("comprobantes");
    expect(rutaDesdeHash("#/intelisis-ufe")).toBe("intelisis-ufe");
    expect(rutaDesdeHash("#/series-sucursal")).toBe("series-sucursal");
    expect(rutaDesdeHash("#/terminales")).toBe("terminales");
    expect(rutaDesdeHash("#/observabilidad")).toBe("observabilidad");
  });

  it("parsea subruta y params de observabilidad y deep-links", () => {
    const obs = ubicacionDesdeHash("#/observabilidad/sunat");
    expect(obs.seccion).toBe("observabilidad");
    expect(obs.vista).toBe("sunat");
    expect(obs.params.size).toBe(0);

    const ufe = ubicacionDesdeHash("#/intelisis-ufe?documento=110-00063776");
    expect(ufe.seccion).toBe("intelisis-ufe");
    expect(ufe.vista).toBeNull();
    expect(ufe.params.get("documento")).toBe("110-00063776");

    const terminales = ubicacionDesdeHash(
      "#/terminales?desde=2026-12-08&hasta=2026-12-14",
    );
    expect(terminales.seccion).toBe("terminales");
    expect(terminales.params.get("desde")).toBe("2026-12-08");
    expect(terminales.params.get("hasta")).toBe("2026-12-14");
  });

  it("cae en comprobantes ante un hash desconocido", () => {
    expect(rutaDesdeHash("")).toBe("comprobantes");
    expect(rutaDesdeHash("#/otra-cosa")).toBe("comprobantes");
  });
});

describe("PrimaryNav", () => {
  it("marca la seccion activa con aria-current", () => {
    render(<PrimaryNav ruta="intelisis-ufe" />);

    const activo = screen.getByRole("link", { name: "Intelisis UFE" });
    const inactivo = screen.getByRole("link", { name: "SynerPos" });
    expect(activo.getAttribute("aria-current")).toBe("page");
    expect(inactivo.getAttribute("aria-current")).toBeNull();
  });

  it("navega con enlaces reales", () => {
    render(<PrimaryNav ruta="comprobantes" />);

    expect(
      screen.getByRole("link", { name: "SynerPos" }).getAttribute("href"),
    ).toBe("#/comprobantes");
    expect(
      screen.getByRole("link", { name: "Intelisis UFE" }).getAttribute("href"),
    ).toBe("#/intelisis-ufe");
    expect(
      screen.getByRole("link", { name: "Terminales" }).getAttribute("href"),
    ).toBe("#/terminales");
    expect(
      screen.getByRole("link", { name: "Observabilidad" }).getAttribute("href"),
    ).toBe("#/observabilidad");
  });
});
