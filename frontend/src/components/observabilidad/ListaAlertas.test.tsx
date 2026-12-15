// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AlertaItem } from "../../api/observabilidad";
import { ListaAlertas } from "./ListaAlertas";

afterEach(cleanup);

const ALERTA_POS: AlertaItem = {
  id: 41,
  clave: "pos_backlog",
  proceso: "POS",
  severidad: "media",
  valor_actual: "4.433 pend. · 186 días",
  umbral: "> 200 pendientes o > 7 días",
  mensaje: "POS: 4.433 eventos pendientes en EventoD.",
  accion_sugerida: "Verificar tendencia diaria del backlog.",
  ruta_ui: "#/observabilidad/pos",
  primera: "2026-12-14T11:30:00-05:00",
  ultima: "2026-12-14T11:35:00-05:00",
  resuelta_en: null,
  mttr_min: null,
  veces: 2,
  estado: "abierta",
};

const ALERTA_SIRE: AlertaItem = {
  ...ALERTA_POS,
  id: 42,
  clave: "sire_estancada",
  proceso: "Libros",
  severidad: "alta",
  mensaje: "SIRE: 6 cargas detenidas.",
  ruta_ui: "#/observabilidad",
};

const ALERTA_FRESCURA: AlertaItem = {
  ...ALERTA_POS,
  id: 43,
  clave: "frescura",
  proceso: "Plataforma",
  severidad: "media",
  mensaje: "Frescura degradada.",
  ruta_ui: "#/observabilidad",
};

describe("ListaAlertas", () => {
  it("ordena por prioridad, traduce títulos y corrige destinos seguros", () => {
    const onVerFuentes = vi.fn();
    render(
      <ListaAlertas
        items={[ALERTA_POS, ALERTA_SIRE, ALERTA_FRESCURA]}
        hrefHistorial="#/observabilidad/alertas"
        onVerFuentes={onVerFuentes}
      />,
    );

    const filas = screen.getAllByRole("listitem");
    // Alta (SIRE) aparece primero aunque haya llegado después de Media (POS).
    expect(filas[0].textContent).toContain("Cargas SIRE detenidas en proceso");
    expect(filas[1].textContent).toContain("Acumulación de eventos POS pendientes");

    expect(
      screen
        .getByRole("link", { name: /Revisar en Libros y SIRE/ })
        .getAttribute("href"),
    ).toBe("#/observabilidad/libros");
    expect(
      screen
        .getByRole("link", { name: /Revisar en POS e Integración/ })
        .getAttribute("href"),
    ).toBe("#/observabilidad/pos");
    expect(
      screen
        .getByRole("link", { name: /Ver historial completo/ })
        .getAttribute("href"),
    ).toBe("#/observabilidad/alertas");

    fireEvent.click(screen.getByRole("button", { name: /Ver estado de fuentes/ }));
    expect(onVerFuentes).toHaveBeenCalledTimes(1);
  });

  it("muestra estado vacío positivo en lenguaje formal", () => {
    render(<ListaAlertas items={[]} />);
    expect(
      screen.getByText(
        /Sin alertas activas: todos los procesos operan dentro de los umbrales esperados/,
      ),
    ).toBeTruthy();
  });
});
