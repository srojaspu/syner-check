import { useEffect, useRef, useState, type DependencyList } from "react";
import { AuthError, RequestAbortedError } from "../api/client";

/**
 * Carga un recurso de Observabilidad con cancelación, error parcial y
 * botón Reintentar. `deps` dispara una nueva consulta (rango, filtro, tick).
 */
export function useObservabilidadRecurso<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
  onAuthFailure: () => void,
  fallback = "No se pudo cargar la información.",
) {
  const [datos, setDatos] = useState<T | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setCargando(true);
    setError(null);
    void loaderRef
      .current(signal)
      .then((valor) => {
        if (!signal.aborted) setDatos(valor);
      })
      .catch((err: unknown) => {
        if (err instanceof AuthError) {
          onAuthFailure();
          return;
        }
        if (err instanceof RequestAbortedError) return;
        if (!signal.aborted) {
          setError(err instanceof Error ? err.message : fallback);
        }
      })
      .finally(() => {
        if (!signal.aborted) setCargando(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, onAuthFailure]);

  return {
    datos,
    cargando,
    error,
    recargar: () => setTick((n) => n + 1),
  };
}
