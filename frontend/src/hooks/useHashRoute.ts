import { useEffect, useMemo, useState } from "react";

/** Secciones de primer nivel de la aplicacion. */
export type AppRoute =
  | "comprobantes"
  | "intelisis-ufe"
  | "series-sucursal"
  | "terminales"
  | "observabilidad";

const RUTAS: Record<string, AppRoute> = {
  "#/comprobantes": "comprobantes",
  "#/intelisis-ufe": "intelisis-ufe",
  "#/series-sucursal": "series-sucursal",
  "#/terminales": "terminales",
  "#/observabilidad": "observabilidad",
};

export const RUTA_COMPROBANTES: AppRoute = "comprobantes";

/** Hash parseado: `#/<seccion>/<vista>?<params>` (vista y params opcionales). */
export interface HashUbicacion {
  seccion: AppRoute;
  /** Subruta dentro de la seccion (`#/observabilidad/fe` -> `"fe"`). */
  vista: string | null;
  /** Query params del hash (deep-links, p. ej. `documento`, `desde`). */
  params: URLSearchParams;
}

/** Hash -> ubicacion. Cualquier seccion desconocida cae en comprobantes. */
export function ubicacionDesdeHash(hash: string): HashUbicacion {
  const raw = (hash || "").replace(/^#/, "");
  const [rutaParte = "", queryParte = ""] = raw.split("?");
  const segmentos = rutaParte.split("/").filter(Boolean);
  const seccion =
    RUTAS[`#/${segmentos[0] ?? ""}`] ?? RUTA_COMPROBANTES;
  const vista = segmentos.length > 1 ? segmentos.slice(1).join("/") : null;
  return { seccion, vista, params: new URLSearchParams(queryParte) };
}

/** Hash -> ruta de primer nivel. */
export function rutaDesdeHash(hash: string): AppRoute {
  return ubicacionDesdeHash(hash).seccion;
}

function useHashCrudo(): string {
  const [hash, setHash] = useState(() =>
    typeof window === "undefined" ? "" : window.location.hash,
  );

  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return hash;
}

/**
 * Ruteo por hash (`#/comprobantes`, `#/observabilidad/<vista>?param=...`).
 *
 * Sin router: deep link y boton "atras" funcionan de inmediato y el shell
 * queda listo para un router futuro.
 */
export function useHashUbicacion(): HashUbicacion {
  const hash = useHashCrudo();
  return useMemo(() => ubicacionDesdeHash(hash), [hash]);
}

export function useHashRoute(): AppRoute {
  return useHashUbicacion().seccion;
}
