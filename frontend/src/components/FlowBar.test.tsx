// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowBreakdown, FlowStageKey } from "../api/types";
import { FlowBar } from "./FlowBar";

afterEach(cleanup);

const flow: FlowBreakdown = {
  per_tipo: {},
  totals: {
    graphql: 4,
    in_mov: 3,
    in_intelisis: 3,
    full: 1,
    pending_in_intelisis: 1,
    unaffected_in_intelisis: 1,
    cancelled_in_intelisis: 0,
    missing_in_mov: 1,
    missing_in_intelisis: 1,
  },
  stages: {
    mov: {
      key: "mov",
      enabled: true,
      total: 4,
      consulted: 4,
      states: [
        { key: "en_mov", label: "En Mov", count: 3 },
        { key: "falta_mov", label: "Falta en Mov", count: 1 },
      ],
    },
    intelisis: {
      key: "intelisis",
      enabled: true,
      total: 4,
      consulted: 4,
      states: [
        { key: "completo", label: "Completo", count: 1 },
        { key: "pendiente", label: "Pendiente", count: 1 },
        { key: "sin_afectar", label: "Sin afectar", count: 1 },
        { key: "cancelado", label: "Cancelado", count: 0 },
        { key: "ausente", label: "No encontrado", count: 1 },
      ],
    },
    sunat: {
      key: "sunat",
      enabled: true,
      total: 4,
      consulted: 3,
      states: [
        { key: "aceptado", label: "Aceptado", count: 2 },
        { key: "no_existe", label: "No encontrado", count: 0 },
        { key: "en_proceso", label: "En proceso", count: 1 },
        { key: "sin_consultar", label: "Sin consultar", count: 1 },
      ],
    },
  },
};

function renderFlow({
  intelisisEnabled = true,
  sunatEnabled = true,
  loading = false,
  selectedStage = null,
  selectedState = null,
}: {
  intelisisEnabled?: boolean;
  sunatEnabled?: boolean;
  loading?: boolean;
  selectedStage?: FlowStageKey | null;
  selectedState?: string | null;
} = {}) {
  const onSelectState = vi.fn();
  const onClearSelection = vi.fn();
  render(
    <FlowBar
      flow={flow}
      intelisisEnabled={intelisisEnabled}
      intelisisCount={3}
      sunatEnabled={sunatEnabled}
      loading={loading}
      selectedStage={selectedStage}
      selectedState={selectedState}
      onSelectState={onSelectState}
      onClearSelection={onClearSelection}
    />,
  );
  return { onSelectState, onClearSelection };
}

describe("FlowBar", () => {
  it("shows the SUNAT card outside the flow, without an arrow", () => {
    const { container } = render(
      <FlowBar
        flow={flow}
        intelisisEnabled
        intelisisCount={3}
        sunatEnabled
        onSelectState={() => {}}
      />,
    );
    const sunat = screen.getByRole("button", { name: /SUNAT/ });
    expect(sunat.textContent).toContain("2");
    expect(screen.queryByText("En paralelo · Factus")).toBeNull();
    expect(container.querySelectorAll("button")).toHaveLength(3);
  });

  it("opens the MovSynerPos state popover and selects Falta en Mov", async () => {
    const user = userEvent.setup();
    const { onSelectState } = renderFlow();

    await user.click(screen.getByRole("button", { name: /MovSynerPos/ }));

    expect(await screen.findByText("MovSynerPos · estados")).toBeTruthy();
    await user.click(
      await screen.findByRole("button", { name: /Falta en Mov/ }),
    );
    expect(onSelectState).toHaveBeenCalledWith("mov", "falta_mov");
  });

  it("shows skeletons instead of stale counts while loading", () => {
    const { container } = render(
      <FlowBar
        flow={flow}
        intelisisEnabled
        intelisisCount={3}
        sunatEnabled
        loading
        onSelectState={() => {}}
      />,
    );

    const card = screen.getByLabelText("Flujo de documentos");
    expect(card.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText("3 en Punidas")).toBeNull();
    expect(screen.queryByText("4")).toBeNull();
    expect(screen.queryByText(/documentos completan el flujo/)).toBeNull();
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);

    const sunat = screen.getByRole("button", {
      name: /SUNAT/,
    }) as HTMLButtonElement;
    expect(sunat.disabled).toBe(true);
  });

  it("opens the Intelisis state popover and hides zero-count states", async () => {
    const user = userEvent.setup();
    const { onSelectState } = renderFlow();

    await user.click(screen.getByRole("button", { name: /Intelisis/ }));

    expect(await screen.findByText("Intelisis · estados")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Completo/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pendiente/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /No encontrado/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Cancelado/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: /Completo/ }));
    expect(onSelectState).toHaveBeenCalledWith("intelisis", "completo");
  });

  it("shows SINAFECTAR as its own Intelisis state", async () => {
    const user = userEvent.setup();
    const { onSelectState } = renderFlow();

    expect(screen.getByText(/1 sin afectar en Intelisis/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Intelisis/ }));
    await user.click(
      await screen.findByRole("button", { name: /Sin afectar/ }),
    );

    expect(onSelectState).toHaveBeenCalledWith("intelisis", "sin_afectar");
  });

  it("opens the SUNAT state popover and selects a state for the table", async () => {
    const user = userEvent.setup();
    const { onSelectState } = renderFlow();

    await user.click(screen.getByRole("button", { name: /SUNAT/ }));

    expect(await screen.findByText("SUNAT · estados")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /No encontrado/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: /Aceptado/ }));
    expect(onSelectState).toHaveBeenCalledWith("sunat", "aceptado");
  });

  it("highlights the selected state and clears the filter", async () => {
    const user = userEvent.setup();
    const { onClearSelection } = renderFlow({
      selectedStage: "sunat",
      selectedState: "aceptado",
    });

    await user.click(screen.getByRole("button", { name: /SUNAT/ }));

    expect(await screen.findByText("Filtro aplicado en la tabla.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Quitar filtro/ }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("explains when SUNAT is not available", async () => {
    const user = userEvent.setup();
    renderFlow({ sunatEnabled: false });

    await user.click(screen.getByRole("button", { name: /SUNAT/ }));

    expect(
      await screen.findByText(
        "La validación SUNAT no está configurada en esta instancia.",
      ),
    ).toBeTruthy();
  });
});
