import { useEffect, useRef, useState } from "react";
import {
  AuthError,
  RequestAbortedError,
  getAfectacionVenta,
} from "../api/client";
import type { AfectacionVenta } from "../api/types";

/**
 * Diagnostico de afectacion de una venta de Intelisis.
 *
 * Se dispara solo cuando el detalle tiene un `IntelisisID`; sin el (por
 * ejemplo, un documento que todavia no esta en Intelisis) no hay request.
 * El endpoint devuelve un objeto con `disponible=false` si faltan grants:
 * eso es un resultado valido, no un error de red.
 */
export function useAfectacion(
  idVenta: number | null,
  onAuthFailure: () => void,
) {
  const [data, setData] = useState<AfectacionVenta | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seq = useRef(0);
  // El callback puede cambiar de identidad en cada render: guardarlo en una
  // ref evita relanzar la consulta y perder el resultado ya cargado.
  const authRef = useRef(onAuthFailure);
  useEffect(() => {
    authRef.current = onAuthFailure;
  }, [onAuthFailure]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    abortRef.current?.abort();
    seq.current += 1;
    const actual = seq.current;

    if (!idVenta || idVenta <= 0) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setData(null);
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const resultado = await getAfectacionVenta(idVenta, controller.signal);
        if (actual !== seq.current) return;
        setData(resultado);
      } catch (err: unknown) {
        if (err instanceof RequestAbortedError || actual !== seq.current) return;
        if (err instanceof AuthError) {
          authRef.current();
          return;
        }
        setError(
          err instanceof Error ? err.message : "Error de consulta",
        );
      } finally {
        if (actual === seq.current) setLoading(false);
      }
    })();
  }, [idVenta]);

  return { data, loading, error };
}
