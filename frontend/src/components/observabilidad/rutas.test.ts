import { describe, expect, it } from "vitest";
import {
  enlaceIntelisisUfePeriodo,
  hrefIntelisisUfe,
  hrefTerminales,
  resolverDestinoAlerta,
  sanitizarRutaInterna,
} from "./rutas";

describe("rutas seguras de Observabilidad", () => {
  it("acepta solo hashes internos de la whitelist y rechaza protocolos externos", () => {
    expect(sanitizarRutaInterna("#/observabilidad/pos")).toBe(
      "#/observabilidad/pos",
    );
    expect(
      sanitizarRutaInterna("#/intelisis-ufe?documento=601-00092181&id_venta=12"),
    ).toBe("#/intelisis-ufe?documento=601-00092181&id_venta=12");

    expect(sanitizarRutaInterna("javascript:alert(1)")).toBeNull();
    expect(sanitizarRutaInterna("https://evil.example/phish")).toBeNull();
    expect(sanitizarRutaInterna("//evil.example")).toBeNull();
    expect(sanitizarRutaInterna("#/ruta-desconocida")).toBeNull();
    expect(sanitizarRutaInterna("")).toBeNull();
  });

  it("corrige destinos de alertas genéricas y enfoca fuentes en frescura", () => {
    expect(
      resolverDestinoAlerta({
        clave: "sire_estancada",
        proceso: "Libros",
        ruta_ui: "#/observabilidad",
      }),
    ).toEqual({
      href: "#/observabilidad/libros",
      etiqueta: "Revisar en Libros y SIRE",
    });

    expect(
      resolverDestinoAlerta({
        clave: "frescura",
        proceso: "Plataforma",
        ruta_ui: "#/observabilidad",
      }),
    ).toEqual({
      href: null,
      etiqueta: "Ver estado de fuentes",
      enfocarFuentes: true,
    });

    expect(
      resolverDestinoAlerta({
        clave: "pos_backlog",
        proceso: "POS",
        ruta_ui: "javascript:void(0)",
      }),
    ).toEqual({
      href: null,
      etiqueta: "Sin vista asociada",
    });
  });

  it("construye deep-links completos hacia Intelisis UFE", () => {
    expect(
      hrefIntelisisUfe({ documento: "601-00092181", idVenta: 7541909 }),
    ).toBe("#/intelisis-ufe?documento=601-00092181&id_venta=7541909");

    expect(hrefIntelisisUfe({ idVenta: 7541909 })).toBe(
      "#/intelisis-ufe?id_venta=7541909",
    );

    expect(
      hrefIntelisisUfe({ desde: "2026-09-15", hasta: "2026-12-15" }),
    ).toBe("#/intelisis-ufe?desde=2026-11-15&hasta=2026-12-15");
  });

  it("acota los enlaces hacia Intelisis UFE al máximo de 31 días y marca el recorte", () => {
    const corto = enlaceIntelisisUfePeriodo("2026-12-01", "2026-12-15");
    expect(corto.acotado).toBe(false);
    expect(corto.href).toBe("#/intelisis-ufe?desde=2026-12-01&hasta=2026-12-15");

    const largo = enlaceIntelisisUfePeriodo("2026-09-17", "2026-12-15");
    expect(largo.acotado).toBe(true);
    expect(largo.desdeEfectivo).toBe("2026-11-15");
    expect(largo.hastaEfectivo).toBe("2026-12-15");
    expect(largo.href).toBe("#/intelisis-ufe?desde=2026-11-15&hasta=2026-12-15");
  });

  it("acota los enlaces hacia Terminales al máximo de 31 días", () => {
    const corto = hrefTerminales("2026-12-09", "2026-12-15");
    expect(corto.acotado).toBe(false);
    expect(corto.href).toBe("#/terminales?desde=2026-12-09&hasta=2026-12-15");

    const largo = hrefTerminales("2026-09-17", "2026-12-15");
    expect(largo.acotado).toBe(true);
    expect(largo.desdeEfectivo).toBe("2026-11-15");
    expect(largo.hastaEfectivo).toBe("2026-12-15");
    expect(largo.href).toBe("#/terminales?desde=2026-11-15&hasta=2026-12-15");
  });
});
