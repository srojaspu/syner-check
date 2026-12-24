// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  feIncidenciasDocumentos: vi.fn(),
  feDiagnostico: vi.fn(),
  sunatUso: vi.fn(),
  sunatTrabajos: vi.fn(),
  posBacklog: vi.fn(),
  posBacklogDetalle: vi.fn(),
  posEnvios: vi.fn(),
  posEnviosDetalle: vi.fn(),
  posFirmas: vi.fn(),
  posFirmaDetalle: vi.fn(),
  alertas: vi.fn(),
  libros: vi.fn(),
  almacen: vi.fn(),
}));

vi.mock("../../api/observabilidad", () => ({
  getObservabilidadFeSerie: mocks.feSerie,
  getObservabilidadFeEmbudo: mocks.feEmbudo,
  getObservabilidadFeIncidencias: mocks.feIncidencias,
  getObservabilidadFeIncidenciaDocumentos: mocks.feIncidenciasDocumentos,
  getObservabilidadFeDiagnostico: mocks.feDiagnostico,
  getObservabilidadSunatUso: mocks.sunatUso,
  getObservabilidadSunatTrabajos: mocks.sunatTrabajos,
  getObservabilidadPosBacklog: mocks.posBacklog,
  getObservabilidadPosBacklogDetalle: mocks.posBacklogDetalle,
  getObservabilidadPosEnvios: mocks.posEnvios,
  getObservabilidadPosEnviosDetalle: mocks.posEnviosDetalle,
  getObservabilidadPosFirmas: mocks.posFirmas,
  getObservabilidadPosFirmaDetalle: mocks.posFirmaDetalle,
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
            firma_hash: "906BD4D14FCD6619A7DE2C4D8AA2999409A970CF15E4A3030587BC89014C326C",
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
    mocks.feIncidenciasDocumentos.mockResolvedValue(
      envoltura({
        firma_hash: "906BD4D14FCD6619A7DE2C4D8AA2999409A970CF15E4A3030587BC89014C326C",
        items: [
          {
            comprobante: "B970-00026239",
            tipo: "03",
            codigo: "2017",
            dia: "2026-12-14",
            importe: 153.5,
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

    fireEvent.click(screen.getByRole("button", { name: /^Ver comprobantes:/ }));
    await waitFor(() =>
      expect(screen.getByText("B970-00026239")).toBeTruthy(),
    );
    expect(mocks.feIncidenciasDocumentos).toHaveBeenCalledWith(
      "906BD4D14FCD6619A7DE2C4D8AA2999409A970CF15E4A3030587BC89014C326C",
      expect.objectContaining({ desde: expect.any(String), hasta: expect.any(String) }),
    );
    expect(screen.getByText("Boleta de venta")).toBeTruthy();
    expect(screen.getByText("2017")).toBeTruthy();
    const dialogo = screen.getByRole("dialog");
    const enlaceDoc = within(dialogo).getByRole("link", {
      name: /Ver en Intelisis UFE/,
    });
    expect(enlaceDoc.getAttribute("href")).toBe(
      "#/intelisis-ufe?documento=B970-00026239",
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
            firma_hash: "A".repeat(64),
            firma: "No valid instance could be evaluated",
            tipo: "GraphQL",
            eventos: 427423,
            pct: 78.12,
            ruido_conocido: true,
            primera: "2026-12-07T00:01:12-05:00",
            ultima: "2026-12-14T04:10:00-05:00",
          },
          {
            firma_hash: "B".repeat(64),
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
    mocks.posEnviosDetalle.mockResolvedValue({
      ...envoltura([
        {
          dia: "2026-12-15",
          sucursal: "104",
          serie_numero: "BS12-00000293",
          importe: 1707,
        },
        {
          dia: "2026-12-11",
          sucursal: "104",
          serie_numero: "BS27-00000054",
          importe: 99,
        },
      ]),
      sucursal: "104",
      truncado: true,
    });
    mocks.posFirmaDetalle.mockResolvedValue(
      envoltura({
        firma_hash: "B".repeat(64),
        firma: "no available server",
        tipo: "QR",
        eventos: 87,
        dias_activos: 2,
        promedio_diario: 43.5,
        primera: "2026-12-13T10:00:00-05:00",
        ultima: "2026-12-14T04:10:00-05:00",
        por_dia: [
          {
            dia: "2026-12-14",
            eventos: 87,
            primera: "2026-12-14T00:01:12-05:00",
            ultima: "2026-12-14T04:10:00-05:00",
          },
        ],
        articulos: [
          {
            pu_articulo: "ART-001",
            eventos: 80,
            primera: "2026-12-14T00:01:12-05:00",
            ultima: "2026-12-14T04:10:00-05:00",
          },
        ],
      }),
    );
    mocks.posBacklogDetalle.mockResolvedValue(
      envoltura({
        tipo: "U",
        total: 4347,
        truncado: true,
        por_parametro: [
          {
            parametro: "Categoria",
            eventos: 434,
            articulos: 420,
            primero: "2026-06-11T12:47:46-05:00",
            ultimo: "2026-12-14T09:47:27-05:00",
          },
        ],
        items: [
          {
            id: 557403,
            sec: 557403,
            tipo: "U",
            fecha: "2026-06-11T12:47:46-05:00",
            llave: "LG083001",
            parametro: "Codigo_SKU",
            valor: "LG083001",
          },
        ],
      }),
    );

    render(<VistaPos onAuthFailure={vi.fn()} tick={0} />);

    await waitFor(() =>
      expect(screen.getByText("4,326 pendientes")).toBeTruthy(),
    );
    expect(screen.getByText("Actualización (U)")).toBeTruthy();
    expect(screen.getByText(/Incremento de \+23 eventos/)).toBeTruthy();
    expect(screen.getByText("Sucursal 104")).toBeTruthy();
    expect(screen.queryByText("No valid instance could be evaluated")).toBeNull();
    expect(screen.getByText("no available server")).toBeTruthy();
    expect(screen.getByText(/Se excluyeron 1 registro de ruido conocido/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ruido conocido/i })).toBeNull();

    const enlace = screen.getByRole("link", {
      name: /Abrir en Terminales/,
    });
    expect(enlace.getAttribute("href")).toMatch(
      /^#\/terminales\?desde=\d{4}-\d{2}-\d{2}&hasta=\d{4}-\d{2}-\d{2}$/,
    );

    // Detalle de la cola EventoD: qué campos y artículos están pendientes.
    fireEvent.click(
      screen.getByRole("button", {
        name: /Ver detalle de la cola: Actualización \(U\)/,
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByText("LG083001").length).toBeGreaterThan(0),
    );
    expect(screen.getByText("Qué está pendiente por campo")).toBeTruthy();
    expect(screen.getByText("Categoria")).toBeTruthy();
    expect(
      screen.getByText(/Se muestran los 1 eventos más antiguos de 4,347 pendientes/),
    ).toBeTruthy();
    expect(mocks.posBacklogDetalle).toHaveBeenCalledWith("U", { limit: 100 });
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    await waitFor(() =>
      expect(screen.queryByText("Qué está pendiente por campo")).toBeNull(),
    );

    // Detalle del registro POS: evolución diaria y artículos afectados.
    fireEvent.click(screen.getByRole("button", { name: /Ver detalle del registro/ }));
    await waitFor(() =>
      expect(screen.getByText("ART-001")).toBeTruthy(),
    );
    expect(screen.getByText("Evolución diaria")).toBeTruthy();
    expect(screen.getByText("Días con actividad")).toBeTruthy();
    expect(mocks.posFirmaDetalle).toHaveBeenCalledWith(
      "B".repeat(64),
      expect.objectContaining({ desde: expect.any(String), hasta: expect.any(String) }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));

    // Al pulsar la sucursal debe abrirse el detalle con los comprobantes
    // (el backend devuelve la lista directamente en `datos`).
    fireEvent.click(screen.getByText("Sucursal 104"));
    await waitFor(() =>
      expect(screen.getByText("BS12-00000293")).toBeTruthy(),
    );
    expect(screen.getByText("BS27-00000054")).toBeTruthy();
    expect(
      screen.getByText("2 comprobantes pendientes de envío a Intelisis"),
    ).toBeTruthy();
    expect(screen.getByText(/Lista truncada al límite de comprobantes/)).toBeTruthy();
    expect(screen.queryByText("Sin comprobantes pendientes para esta sucursal.")).toBeNull();
    expect(mocks.posEnviosDetalle).toHaveBeenCalledWith(
      "104",
      expect.objectContaining({ desde: expect.any(String), hasta: expect.any(String) }),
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
