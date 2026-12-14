// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AlertaItem } from "../../api/observabilidad";
import { ListaAlertas } from "./ListaAlertas";

afterEach(cleanup);

const ALERTA: AlertaItem = {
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

describe("ListaAlertas", () => {
  it("muestra valor actual, umbral, accion sugerida y enlace", () => {
    render(<ListaAlertas items={[ALERTA]} hrefHistorial="#/observabilidad/alertas" />);

    expect(screen.getByText("MEDIA")).toBeTruthy();
    expect(screen.getByText(ALERTA.mensaje)).toBeTruthy();
    expect(screen.getByText(/Valor: 4\.433 pend\./)).toBeTruthy();
    expect(screen.getByText(/Umbral: > 200 pendientes/)).toBeTruthy();
    expect(
      screen.getByText(/Acción: Verificar tendencia diaria del backlog\./),
    ).toBeTruthy();
    expect(screen.getByText("Repetida ×2")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Investigar/ }).getAttribute("href")).toBe(
      "#/observabilidad/pos",
    );
    expect(screen.getByRole("link", { name: /Ver historial/ }).getAttribute("href")).toBe(
      "#/observabilidad/alertas",
    );
  });

  it("muestra estado vacio positivo", () => {
    render(<ListaAlertas items={[]} />);
    expect(
      screen.getByText("Sin alertas abiertas — todos los procesos dentro de umbral."),
    ).toBeTruthy();
  });
});
