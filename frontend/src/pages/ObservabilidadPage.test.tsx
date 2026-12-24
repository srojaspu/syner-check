// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ObservabilidadPage, { resumenMarkdown } from "./ObservabilidadPage";
import type {
  AlertasDatos,
  Envoltura,
  FrescuraDatos,
  ResumenDatos,
} from "../api/observabilidad";

const mocks = vi.hoisted(() => ({
  resumen: vi.fn(),
  frescura: vi.fn(),
  alertas: vi.fn(),
  feSerie: vi.fn(),
  feEmbudo: vi.fn(),
  feIncidencias: vi.fn(),
  feDiagnostico: vi.fn(),
  sunatUso: vi.fn(),
  sunatTrabajos: vi.fn(),
  posBacklog: vi.fn(),
  posBacklogDetalle: vi.fn(),
  posEnvios: vi.fn(),
  posEnviosDetalle: vi.fn(),
  posFirmas: vi.fn(),
  posFirmaDetalle: vi.fn(),
  libros: vi.fn(),
  almacen: vi.fn(),
}));

vi.mock("../api/observabilidad", () => ({
  getObservabilidadResumen: mocks.resumen,
  getObservabilidadFrescura: mocks.frescura,
  getObservabilidadAlertas: mocks.alertas,
  getObservabilidadFeSerie: mocks.feSerie,
  getObservabilidadFeEmbudo: mocks.feEmbudo,
  getObservabilidadFeIncidencias: mocks.feIncidencias,
  getObservabilidadFeDiagnostico: mocks.feDiagnostico,
  getObservabilidadSunatUso: mocks.sunatUso,
  getObservabilidadSunatTrabajos: mocks.sunatTrabajos,
  getObservabilidadPosBacklog: mocks.posBacklog,
  getObservabilidadPosBacklogDetalle: mocks.posBacklogDetalle,
  getObservabilidadPosEnvios: mocks.posEnvios,
  getObservabilidadPosEnviosDetalle: mocks.posEnviosDetalle,
  getObservabilidadPosFirmas: mocks.posFirmas,
  getObservabilidadPosFirmaDetalle: mocks.posFirmaDetalle,
  getObservabilidadLibros: mocks.libros,
  getObservabilidadAlmacen: mocks.almacen,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const RESUMEN: Envoltura<ResumenDatos> = {
  request_id: "abc123",
  etl_version: 1842,
  generado_en: "2026-12-14T11:40:00-05:00",
  ventana: null,
  datos: {
    estado_global: "atencion",
    fe: {
      ejecuciones: 164,
      errores: 0,
      omitidos: 1,
      en_proceso: 1,
      bloqueos_activos: 0,
      zombis_historicos: 7,
      ms_prom: 2180,
      ms_max: 16490,
      incidencias_activas: 21,
      importe_riesgo: 354861.72,
      delta_ejecuciones_pct: 4.2,
      ultimo: "2026-12-14T11:31:11-05:00",
    },
    sunat: {
      llamadas: 6606,
      pct_429: 9.76,
      delta_pct_429_pp: 2.15,
      trabajos_error: 13,
      pct_error_docs: 3.45,
    },
    pos: {
      pendientes: 4433,
      delta_pendientes_7d: 12,
      mas_antiguo_dias: 186,
      no_enviados: 1257,
      no_enviados_docs: 730,
      no_enviados_importe: 1072457.85,
      sucursales_afectadas: 1,
    },
    libros: { ple_error: 20, sire_estancadas: 6 },
    worker: { estado: "EN_ESPERA", min_sin_latido: 0, diario_activo: false },
    alertas: { abiertas: 2, critica: 0, alta: 1, media: 1 },
    fuentes_degradadas: 1,
  },
  avisos: [
    "POS_Eventos: sin registros nuevos desde hace 16 h 25 min (límite 60 min); el ETL funciona correctamente.",
  ],
};

const FRESCURA: Envoltura<FrescuraDatos> = {
  request_id: "abc123",
  etl_version: 1842,
  generado_en: "2026-12-14T11:40:00-05:00",
  ventana: null,
  datos: {
    fuentes: [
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
    ],
  },
  avisos: [],
};

const ALERTAS: Envoltura<AlertasDatos> = {
  request_id: "abc123",
  etl_version: 1842,
  generado_en: "2026-12-14T11:40:00-05:00",
  ventana: null,
  datos: {
    resumen_mttr: { episodios_resueltos: 14, mttr_prom_min: 27 },
    items: [
      {
        id: 41,
        clave: "pos_backlog",
        proceso: "POS",
        severidad: "media",
        valor_actual: "4.433 pend. · 186 días",
        umbral: "> 200 pendientes o > 7 días",
        mensaje: "POS: 4.433 eventos pendientes en EventoD.",
        accion_sugerida: "Verificar tendencia diaria.",
        ruta_ui: "#/observabilidad/pos",
        primera: "2026-12-14T11:30:00-05:00",
        ultima: "2026-12-14T11:35:00-05:00",
        resuelta_en: null,
        mttr_min: null,
        veces: 2,
        estado: "abierta",
      },
    ],
  },
  avisos: [],
};

function ok() {
  mocks.resumen.mockResolvedValue(RESUMEN);
  mocks.frescura.mockResolvedValue(FRESCURA);
  mocks.alertas.mockResolvedValue(ALERTAS);
}

describe("ObservabilidadPage (Resumen general)", () => {
  it("muestra actualización de datos, estado general, KPIs formales, avisos desplegables y alertas", async () => {
    ok();
    render(<ObservabilidadPage onAuthFailure={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText(/Estado general: Atención requerida/)).toBeTruthy(),
    );
    expect(screen.getByText("Generador FE: actualizado")).toBeTruthy();
    expect(screen.getByText("Eventos POS: desactualizado")).toBeTruthy();
    expect(
      screen.getByText(/1 fuente sin registros nuevos en origen/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Ver detalle/ }));
    expect(
      screen.getByText(
        "POS_Eventos: sin registros nuevos desde hace 16 h 25 min (límite 60 min); el ETL funciona correctamente.",
      ),
    ).toBeTruthy();

    expect(screen.getByText("164 emisiones")).toBeTruthy();
    expect(screen.getByText("6,606 consultas")).toBeTruthy();
    expect(screen.getByText("4,433 pendientes")).toBeTruthy();
    expect(screen.getByText("En espera")).toBeTruthy();
    expect(
      screen.getByText("POS: 4.433 eventos pendientes en EventoD."),
    ).toBeTruthy();
    expect(screen.queryByText("Actualizando…")).toBeNull();
  });

  it("muestra error con Reintentar cuando falla el resumen", async () => {
    mocks.resumen.mockRejectedValue(new Error("Mart no disponible."));
    mocks.frescura.mockResolvedValue(FRESCURA);
    mocks.alertas.mockResolvedValue(ALERTAS);
    render(<ObservabilidadPage onAuthFailure={vi.fn()} />);

    await waitFor(() =>
      expect(
        screen.getByText("No se pudo cargar el resumen general"),
      ).toBeTruthy(),
    );
    expect(screen.getByText("Mart no disponible.")).toBeTruthy();
    expect(mocks.resumen).toHaveBeenCalledTimes(1);
  });

  it("anuncia una subruta desconocida en lugar de mostrar el resumen sin aviso", () => {
    ok();
    render(<ObservabilidadPage onAuthFailure={vi.fn()} vista="otra" />);

    expect(screen.getByText("otra: vista en construcción")).toBeTruthy();
    expect(screen.getByText("Volver al resumen general")).toBeTruthy();
    expect(mocks.resumen).not.toHaveBeenCalled();
  });

  it("navega a la vista Validador SUNAT con subnavegación activa", async () => {
    mocks.frescura.mockResolvedValue(FRESCURA);
    mocks.sunatUso.mockResolvedValue({
      ...RESUMEN,
      ventana: { desde: "2026-12-08", hasta: "2026-12-14", tz: "America/Lima" },
      datos: {
        total: 100,
        pct_sondeo: 98.3,
        pct_429: 9.8,
        razon_sondeo_validacion: 57.5,
        recomendacion: "Aumentar intervalo de sondeo de estado.php.",
        items: [],
      },
    });
    mocks.sunatTrabajos.mockResolvedValue({
      ...RESUMEN,
      datos: {
        resumen_estados: [],
        errores_por_tipo: [],
        trabajos_recientes_error: [],
      },
    });
    render(<ObservabilidadPage onAuthFailure={vi.fn()} vista="sunat" />);

    await waitFor(() =>
      expect(
        screen.getByText("Control de frecuencia de consultas (límite SUNAT)"),
      ).toBeTruthy(),
    );
    expect(screen.getByText(/Aumentar intervalo de sondeo/)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Validador SUNAT" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(mocks.resumen).not.toHaveBeenCalled();
  });
});

describe("resumenMarkdown", () => {
  it("genera un bloque formal sin PII con estado, montos y acciones", () => {
    const texto = resumenMarkdown(
      RESUMEN.datos,
      ALERTAS.datos.items,
      RESUMEN.generado_en,
    );
    expect(texto).toContain("# Observabilidad — Atención requerida");
    expect(texto).toContain("S/ 354,861.72");
    expect(texto).toContain("S/ 1,072,457.85");
    expect(texto).toContain(
      "[MEDIA] Acumulación de eventos POS pendientes: POS: 4.433 eventos pendientes en EventoD.",
    );
    expect(texto).toContain("Acción recomendada: Verificar tendencia diaria.");
  });
});
