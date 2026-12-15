// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VistaAlmacen } from "./VistaAlmacen";
import { VistaAlertas } from "./VistaAlertas";
import { VistaFe } from "./VistaFe";
import { VistaLibros } from "./VistaLibros";
import { VistaPos } from "./VistaPos";
import { VistaSunat } from "./VistaSunat";

const mocks = vi.hoisted(() => ({
  feSerie: vi.fn(),
  feEmbudo: vi.fn(),
  feIncidencias: vi.fn(),
  feDiagnostico: vi.fn(),
  sunatUso: vi.fn(),
  sunatTrabajos: vi.fn(),
  posBacklog: vi.fn(),
  posEnvios: vi.fn(),
  posFirmas: vi.fn(),
  alertas: vi.fn(),
  libros: vi.fn(),
  almacen: vi.fn(),
}));

vi.mock("../../api/observabilidad", () => ({
  getObservabilidadFeSerie: mocks.feSerie,
  getObservabilidadFeEmbudo: mocks.feEmbudo,
  getObservabilidadFeIncidencias: mocks.feIncidencias,
  getObservabilidadFeDiagnostico: mocks.feDiagnostico,
  getObservabilidadSunatUso: mocks.sunatUso,
  getObservabilidadSunatTrabajos: mocks.sunatTrabajos,
  getObservabilidadPosBacklog: mocks.posBacklog,
  getObservabilidadPosEnvios: mocks.posEnvios,
  getObservabilidadPosFirmas: mocks.posFirmas,
  getObservabilidadAlertas: mocks.alertas,
  getObservabilidadLibros: mocks.libros,
  getObservabilidadAlmacen: mocks.almacen,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const envoltura = <T,>(datos: T) => ({
  request_id: "req",
  etl_version: 1,
  generado_en: "2026-12-14T11:40:00-05:00",
  ventana: { desde: "2026-12-08", hasta: "2026-12-14", tz: "America/Lima" },
  datos,
  avisos: [],
});

describe("VistaFe", () => {
  it("muestra serie, embudo, incidencias y bloqueos con deep-link completo a Intelisis UFE", async () => {
    mocks.feSerie.mockResolvedValue(
      envoltura({
        puntos: [
          {
            dia: "2026-12-13",
            ejecuciones: 979,
            errores: 0,
            omitidos: 0,
            ms_prom: 2003,
            ms_p50: 1740,
            ms_p95: 5120,
            ms_max: 16490,
          },
        ],
        comparativa: {
          ejecuciones_delta_pct: 3.4,
          errores_delta: -2,
          ms_p95_delta_pct: -6.1,
        },
      }),
    );
    mocks.feEmbudo.mockResolvedValue(
      envoltura({
        total: 5204,
        importe_total: 7124890.5,
        importe_riesgo: 28410.2,
        tasa_aceptacion_pct: 99.94,
        segmentos: [
          {
            estado: "Aceptado",
            procesamiento: "Publicado al Receptor",
            casos: 5021,
            pct: 96.48,
            importe: 6980112.1,
          },
        ],
      }),
    );
    mocks.feIncidencias.mockResolvedValue(
      envoltura({
        orden: "importe",
        importe_total_riesgo: 354861.72,
        items: [
          {
            firma: "El valor de venta por ítem difiere de los importes consignados.",
            estado: "Incidencia",
            procesamiento: "Incidencia",
            casos: 6,
            importe: 346493.73,
            pct_importe: 97.64,
            primera: "2026-11-18",
            ultima: "2026-12-12",
          },
        ],
        truncado: false,
      }),
    );
    mocks.feDiagnostico.mockResolvedValue(
      envoltura({
        errores_generador: [],
        bloqueos: {
          recientes: [],
          zombis_historicos: [
            {
              log_id: 60371,
              id_venta: 7541909,
              documento: "110-00063776",
              sucursal: 110,
              etapa: "ESPERANDO_HASH",
              fecha_inicio: "2026-11-29T17:36:46-05:00",
              min_en_proceso: 21260,
            },
          ],
        },
        reenvios: {
          total: 48,
          ok: 47,
          revision_manual: 1,
          pct_revision: 2.08,
          seg_prom: 4,
        },
      }),
    );

    render(<VistaFe onAuthFailure={vi.fn()} tick={0} />);

    await waitFor(() =>
      expect(
        screen.getByText(
          "El valor de venta por ítem difiere de los importes consignados.",
        ),
      ).toBeTruthy(),
    );
    expect(screen.getByText("5,204")).toBeTruthy();
    expect(screen.getByText(/48 reenvíos/)).toBeTruthy();
    const enlace = screen.getByRole("link", {
      name: /Ver en Intelisis UFE/,
    });
    expect(enlace.getAttribute("href")).toBe(
      "#/intelisis-ufe?documento=110-00063776&id_venta=7541909",
    );
  });
});

describe("VistaSunat", () => {
  it("muestra control de frecuencia, 429 resaltado y lotes con error", async () => {
    mocks.sunatUso.mockResolvedValue(
      envoltura({
        total: 6606,
        pct_sondeo: 98.27,
        pct_429: 9.76,
        razon_sondeo_validacion: 57.5,
        recomendacion:
          "Aumentar intervalo de sondeo de estado.php: la tasa 429 supera el 5%.",
        items: [
          {
            ruta: "/api/v1/trabajos/estado.php",
            metodo: "GET",
            codigo: 429,
            llamadas: 645,
            pct: 9.76,
            ms_prom: 9,
          },
        ],
      }),
    );
    mocks.sunatTrabajos.mockResolvedValue(
      envoltura({
        resumen_estados: [
          {
            estado: "COMPLETADO_ERROR",
            trabajos: 13,
            documentos: 637,
            errores: 22,
            pct_error: 3.45,
            ultimo: "2026-12-14T09:14:23-05:00",
          },
        ],
        errores_por_tipo: [
          { error_tipo: "RESPUESTA_INCOMPLETA", casos: 20, pct: 90.91 },
        ],
        trabajos_recientes_error: [
          {
            trabajo_id: 681,
            correlation_id: "sc-9a3f21",
            aplicacion_origen: "syner-check",
            total: 50,
            errores: 4,
            duracion_s: 38,
            solicitado: "2026-12-14T09:14:23-05:00",
          },
        ],
      }),
    );

    render(<VistaSunat onAuthFailure={vi.fn()} tick={0} />);

    await waitFor(() =>
      expect(
        screen.getByText("Control de frecuencia de consultas (límite SUNAT)"),
      ).toBeTruthy(),
    );
    expect(screen.getByText(/Aumentar intervalo de sondeo/)).toBeTruthy();
    expect(screen.getByText("429 · Límite aplicado")).toBeTruthy();
    expect(screen.getByText("Respuesta incompleta de SUNAT")).toBeTruthy();
    expect(screen.getByText("Completado con errores")).toBeTruthy();
    expect(screen.getByText("#681")).toBeTruthy();
  });
});

describe("VistaPos", () => {
  it("muestra backlog, pendientes por sucursal, filtro de ruido y enlace seguro a Terminales", async () => {
    mocks.posBacklog.mockResolvedValue(
      envoltura({
        actual: [
          {
            tipo: "U",
            pendientes: 4326,
            mas_antiguo: "2026-06-11T12:47:46-05:00",
            dias_max: 186,
          },
        ],
        tendencia_diaria: [
          { dia: "2026-12-08", pendientes: 4410 },
          { dia: "2026-12-14", pendientes: 4433 },
        ],
        delta_periodo: 23,
        no_enviados_docs: 730,
        no_enviados_importe: 1072457.85,
      }),
    );
    mocks.posEnvios.mockResolvedValue(
      envoltura({
        total_lineas: 1257,
        total_documentos: 730,
        total_importe: 1072457.85,
        por_sucursal: [
          {
            sucursal: "104",
            no_enviados: 1257,
            documentos: 730,
            importe: 1072457.85,
            pct_docs: 100,
          },
        ],
        serie_diaria: [],
      }),
    );
    mocks.posFirmas.mockResolvedValue(
      envoltura({
        total_eventos: 547120,
        items: [
          {
            firma: "No valid instance could be evaluated",
            tipo: "GraphQL",
            eventos: 427423,
            pct: 78.12,
            ruido_conocido: true,
            primera: "2026-12-07T00:01:12-05:00",
            ultima: "2026-12-14T04:10:00-05:00",
          },
          {
            firma: "no available server",
            tipo: "QR",
            eventos: 87,
            pct: 1.42,
            ruido_conocido: false,
            primera: "2026-12-14T00:01:12-05:00",
            ultima: "2026-12-14T04:10:00-05:00",
          },
        ],
        truncado: false,
      }),
    );

    render(<VistaPos onAuthFailure={vi.fn()} tick={0} />);

    await waitFor(() =>
      expect(screen.getByText("4,326 pendientes")).toBeTruthy(),
    );
    expect(screen.getByText("Actualización (U)")).toBeTruthy();
    expect(screen.getByText(/Incremento de \+23 eventos/)).toBeTruthy();
    expect(screen.getByText("Sucursal 104")).toBeTruthy();
    expect(
      screen.getByText("No valid instance could be evaluated"),
    ).toBeTruthy();

    // Ocultar ruido conocido deja visibles solo los incidentes reales.
    fireEvent.click(screen.getByRole("button", { name: "Ocultar ruido conocido" }));
    expect(screen.queryByText("No valid instance could be evaluated")).toBeNull();
    expect(screen.getByText("no available server")).toBeTruthy();

    const enlace = screen.getByRole("link", {
      name: /Abrir en Terminales/,
    });
    expect(enlace.getAttribute("href")).toMatch(
      /^#\/terminales\?desde=\d{4}-\d{2}-\d{2}&hasta=\d{4}-\d{2}-\d{2}$/,
    );
  });
});

describe("VistaAlertas", () => {
  it("muestra KPIs e historial y filtra por estado y severidad", async () => {
    mocks.alertas.mockResolvedValue(
      envoltura({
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
      }),
    );

    render(<VistaAlertas onAuthFailure={vi.fn()} tick={0} />);

    await waitFor(() =>
      expect(screen.getByText("Registro histórico de incidentes (1)")).toBeTruthy(),
    );
    expect(screen.getByText("27 min")).toBeTruthy();
    expect(
      screen.getByText("Acumulación de eventos POS pendientes (2 ciclos)"),
    ).toBeTruthy();
    expect(
      screen.getByText("POS: 4.433 eventos pendientes en EventoD."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Activas" }));
    await waitFor(() =>
      expect(mocks.alertas).toHaveBeenLastCalledWith(
        { estado: "abierta", limit: 100 },
        expect.any(AbortSignal),
      ),
    );
  });
});

describe("VistaLibros", () => {
  it("muestra PLE por tipo/estado y cargas SIRE detenidas", async () => {
    mocks.libros.mockResolvedValue(
      envoltura({
        ple: [
          {
            tipo: "VENTAS",
            estado: "OK",
            ejecuciones: 250,
            seg_prom: 12,
            ultimo: "2026-12-14T06:00:00-05:00",
          },
          {
            tipo: "COMPRAS",
            estado: "ERROR",
            ejecuciones: 20,
            seg_prom: null,
            ultimo: "2026-12-13T06:00:00-05:00",
          },
        ],
        sire: [
          {
            id_carga: 77,
            tipo: "RVIE",
            periodo: "202507",
            estado: "Procesando",
            procesados: 100,
            con_errores: 2,
            fecha_carga: "2026-12-01T08:00:00-05:00",
            mensaje: "En proceso",
            dias_estancada: 13,
            estancada: true,
          },
        ],
      }),
    );

    render(<VistaLibros onAuthFailure={vi.fn()} tick={0} />);

    await waitFor(() =>
      expect(
        screen.getByText("Generación de libros electrónicos (PLE)"),
      ).toBeTruthy(),
    );
    expect(screen.getByText("VENTAS")).toBeTruthy();
    expect(screen.getByText("Con error")).toBeTruthy();
    expect(screen.getByText("#77")).toBeTruthy();
    expect(screen.getByText("2025-07")).toBeTruthy();
    expect(screen.getByText("En proceso · detenida")).toBeTruthy();
    expect(screen.getAllByText("13 días").length).toBeGreaterThan(0);
    expect(screen.queryByText("Reintentar")).toBeNull();
  });
});

describe("VistaAlmacen", () => {
  it("muestra lotes por estado, nota de limitación y pico de fallos", async () => {
    mocks.almacen.mockResolvedValue(
      envoltura({
        lotes: [
          {
            estado: "REGISTRADO",
            lotes: 120,
            venc_pre2000: 3,
            venc_lejanos: 1,
            venc_nulos: 2,
          },
        ],
        lotes_dia: "2026-12-14",
        logins: [
          { dia: "2026-12-13", intentos: 40, fallos: 3, pico: false },
          { dia: "2026-12-14", intentos: 80, fallos: 20, pico: true },
        ],
        nota: "La tabla de lotes no registra fecha de creación; la antigüedad exacta de un lote no está disponible.",
      }),
    );

    render(<VistaAlmacen onAuthFailure={vi.fn()} tick={0} />);

    await waitFor(() =>
      expect(
        screen.getByText("Inventario de lotes por estado · corte al 14/12/2026"),
      ).toBeTruthy(),
    );
    expect(screen.getByText("REGISTRADO")).toBeTruthy();
    expect(screen.getByText("Pico de fallos")).toBeTruthy();
    expect(screen.getByText(/no registra fecha de creación/)).toBeTruthy();
  });
});
