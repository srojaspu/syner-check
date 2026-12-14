# Esqueleto de referencia — cómo se conecta cada capa

No es código para copiar tal cual: define la **forma exacta y las fronteras** de cada archivo para mantener arquitectura hexagonal estricta y coherencia total con `syner-check-web` (`pos_logs`, `intelisis_ufe`, `TooltipHint`, `TTLCache`, `logging_setup`).

Regla de oro: **todo el SQL vive en `src/infrastructure/observabilidad_sql.py`** y **toda la lógica de clasificación/cálculo vive en `src/domain/observabilidad.py`**.

---

## 1. Dominio (sin I/O, sin SQL, sin FastAPI)

```python
# src/domain/observabilidad.py
from dataclasses import dataclass

ESTADOS_FRESCURA = ("ok", "atrasado", "sin_dato")
ESTADOS_ALERTA_VALIDOS = frozenset({"abierta", "resuelta", "todas"})
ORDENES_INCIDENCIA_VALIDOS = frozenset({"importe", "casos"})


@dataclass(frozen=True)
class FuenteFrescura:
    fuente: str
    ultimo: str | None
    lag_min: int | None
    umbral_min: int
    etl_estado: str | None = None


def clasificar_frescura(f: FuenteFrescura) -> str:
    if f.ultimo is None or f.lag_min is None:
        return "sin_dato"
    if f.etl_estado == "ERROR" or f.lag_min > f.umbral_min:
        return "atrasado"
    return "ok"


def porcentaje(parte: int | float, total: int | float) -> float | None:
    if total <= 0:
        return None
    return round(100.0 * parte / total, 2)


def delta_pct(actual: float, anterior: float) -> float | None:
    if anterior <= 0:
        return None
    return round(100.0 * (actual - anterior) / anterior, 2)


def promedio_ponderado(suma: int, cantidad: int) -> int | None:
    if cantidad <= 0:
        return None
    return round(suma / cantidad)


def estado_global(alertas_criticas: int, alertas_altas: int,
                  worker_lag_min: int | None, fuentes_degradadas: int) -> str:
    if alertas_criticas > 0 or worker_lag_min is None or worker_lag_min > 15:
        return "critico"
    if alertas_altas > 0 or fuentes_degradadas > 0:
        return "atencion"
    return "normal"


def recomendacion_sunat(pct_429: float | None, pct_sondeo: float | None) -> str | None:
    if pct_429 is not None and pct_429 > 5.0 and (pct_sondeo or 0.0) >= 70.0:
        return (
            f"Aumentar intervalo de sondeo de estado.php: {pct_sondeo:.1f}% del "
            f"tráfico son sondeos y la tasa 429 ({pct_429:.2f}%) supera el 5%."
        )
    return None
```

Pruebas: tabla de casos en `tests/test_observabilidad_domain.py`, sin mocks.

---

## 2. Puerto (lo que la aplicación necesita, no cómo se obtiene)

```python
# src/application/observabilidad_ports.py
from typing import Any, Protocol


class MetricReader(Protocol):
    def etl_version(self) -> int: ...
    def resumen(self) -> dict[str, Any]: ...
    def frescura(self) -> list[dict[str, Any]]: ...
    def serie_fe(self, desde: str, hasta: str) -> list[dict[str, Any]]: ...
    def embudo_fe(self, desde: str, hasta: str) -> list[dict[str, Any]]: ...
    def incidencias_fe(self, desde: str, hasta: str, limit: int, orden: str) -> list[dict[str, Any]]: ...
    def diagnostico_fe(self, desde: str, hasta: str) -> dict[str, Any]: ...
    def uso_sunat(self, desde: str, hasta: str) -> list[dict[str, Any]]: ...
    def trabajos_sunat(self, desde: str, hasta: str, limit: int) -> dict[str, Any]: ...
    def backlog_pos(self, desde: str, hasta: str) -> dict[str, Any]: ...
    def envios_pos(self, desde: str, hasta: str) -> dict[str, Any]: ...
    def firmas_pos(self, desde: str, hasta: str, limit: int) -> list[dict[str, Any]]: ...
    def alertas(self, estado: str, limit: int) -> list[dict[str, Any]]: ...
```

---

## 3. Caso de uso (orquesta, valida whitelists, no conoce SQL ni HTTP)

```python
# src/application/observabilidad.py
from src.domain.errors import InvalidRangeError
from src.domain.observabilidad import (
    ORDENES_INCIDENCIA_VALIDOS,
    clasificar_frescura,
    porcentaje,
    promedio_ponderado,
)


def obtener_embudo(reader, desde: str, hasta: str) -> dict:
    filas = reader.embudo_fe(desde, hasta)
    total = sum(f["casos"] for f in filas)
    importe_total = round(sum(float(f["importe"]) for f in filas), 2)
    return {
        "total": total,
        "importe_total": importe_total,
        "segmentos": [{**f, "pct": porcentaje(f["casos"], total)} for f in filas],
    }


def obtener_incidencias(reader, desde: str, hasta: str, *, limit: int, orden: str) -> dict:
    if orden not in ORDENES_INCIDENCIA_VALIDOS:
        raise InvalidRangeError("Orden inválido; use 'importe' o 'casos'.")
    filas = reader.incidencias_fe(desde, hasta, limit=limit + 1, orden=orden)
    truncado = len(filas) > limit
    items = filas[:limit]
    total_importe = round(sum(float(f["importe"]) for f in items), 2)
    return {
        "orden": orden,
        "importe_total_riesgo": total_importe,
        "items": [{**f, "pct_importe": porcentaje(float(f["importe"]), total_importe)} for f in items],
        "truncado": truncado,
    }
```

---

## 4. Adaptador SQL (único lugar con SQL; parametrizado y ponderado real)

```python
# src/infrastructure/observabilidad_sql.py
# Config de conexión: reutiliza INTELISIS_HOST/USER/PASSWORD (misma instancia
# 172.0.1.156) cambiando solo database a OBS_DB (default: PU_Observabilidad).
# OBS_USER/OBS_PASSWORD quedan opcionales por si se separa el login a futuro.
from src.domain.errors import UpstreamError

# El orden se selecciona por mapa cerrado; NUNCA se interpola input del usuario.
_ORDEN_INCIDENCIA_SQL = {
    "importe": "importe DESC, casos DESC",
    "casos": "casos DESC, importe DESC",
}


class ObservabilidadSqlAdapter:
    def __init__(self, conexion):
        self._cn = conexion  # inyectable para pruebas

    def serie_fe(self, desde: str, hasta: str) -> list[dict]:
        # Promedio ponderado real (ms_suma / con_duracion) + p50/p95 diarios desde fe_latencia_dia.
        sql = """
            SELECT f.dia,
                   SUM(f.ejecuciones) AS ejecuciones,
                   SUM(CASE WHEN f.estado = 'ERROR' THEN f.ejecuciones ELSE 0 END) AS errores,
                   SUM(CASE WHEN f.estado = 'OMITIDO_VALIDACION' THEN f.ejecuciones ELSE 0 END) AS omitidos,
                   CAST(SUM(f.ms_suma) / NULLIF(SUM(f.con_duracion), 0) AS int) AS ms_prom,
                   MAX(l.ms_p50) AS ms_p50,
                   MAX(l.ms_p95) AS ms_p95,
                   MAX(f.ms_max) AS ms_max
            FROM obs.fe_ejecucion_dia f
            LEFT JOIN obs.fe_latencia_dia l ON l.dia = f.dia
            WHERE f.dia >= ? AND f.dia < ?
            GROUP BY f.dia
            ORDER BY f.dia
        """
        try:
            with self._cn() as cn:
                cur = cn.cursor()
                cur.execute(sql, desde, hasta)  # parámetros ?, nunca f-strings
                cols = [c[0] for c in cur.description]
                return [dict(zip(cols, row)) for row in cur.fetchall()]
        except Exception as exc:
            raise UpstreamError(
                f"Mart query failed: {type(exc).__name__}",
                public_message="Mart no disponible.",
            ) from exc
```

---

## 5. Wiring (caché `TTLCache` + logs ODD + envoltura) y router delgado

```python
# src/interfaces/observabilidad_wiring.py
import logging
import time
from fastapi import HTTPException
from app.logging_setup import request_id_var
from src.application.pos_logs_cache import TTLCache
from src.domain.errors import InvalidRangeError, UpstreamError

logger = logging.getLogger("syner_check.observabilidad")
_cache = TTLCache(max_entries=64, max_bytes=16 * 1024 * 1024)


def _envolver(endpoint: str, ventana: dict | None, loader) -> dict:
    reader = _reader()  # None si OBS_ENABLED=false
    if reader is None:
        raise HTTPException(503, "Observabilidad no configurada.")
    t0 = time.perf_counter()
    try:
        version = reader.etl_version()
        key = f"{endpoint}:{version}:{ventana}"
        cache_hit = _cache.get(key) is not None
        datos = _cache.get_or_load(key, lambda: loader(reader), ttl=60.0)
    except InvalidRangeError as exc:
        raise HTTPException(400, str(exc)) from exc
    except UpstreamError as exc:
        logger.warning("obs.upstream_error endpoint=%s err=%s", endpoint, exc)
        raise HTTPException(503, exc.public_message or "Mart no disponible.") from exc
    ms = round((time.perf_counter() - t0) * 1000)
    logger.info("obs.query endpoint=%s cache_hit=%s mart_ms=%d etl_version=%d",
                endpoint, cache_hit, ms, version)
    return {
        "request_id": request_id_var.get(),
        "etl_version": version,
        "generado_en": ahora_iso(),
        "ventana": ventana,
        "datos": datos,
        "avisos": [],
    }
```

```python
# app/routers/observabilidad.py (mismo patrón que app/routers/pos_logs.py)
@router.get("/frescura")
async def frescura(request: Request):
    _protected(request)                        # current_user o 401
    return await run_blocking(wiring_frescura)  # trabajo bloqueante en pool
```

Lo que **no** va en el router: SQL, cálculo de porcentajes/deltas, reglas de severidad, formateo de fechas ni gestión de caché.

---

## 6. Frontend (el servidor decide, la UI pinta con `TooltipHint`)

```ts
// frontend/src/api/observabilidad.ts
export type FrescuraFuente = {
  fuente: string;
  ultimo: string | null;
  lag_min: number | null;
  umbral_min: number;
  estado: "ok" | "atrasado" | "sin_dato";
  etl_estado: "OK" | "ERROR" | "DEGRADADA" | null;
  etl_ultimo_ok: string | null;
  motivo: "origen_sin_actividad" | "etl_error" | null;
};
```

```tsx
// Componente presentacional: no compara fechas ni recalcula umbrales.
// Usa TooltipHint (estándar del repo) en lugar de `title` nativo.
import { TooltipHint } from "@/components/TooltipHint";

const TONO = {
  ok: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  atrasado: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  sin_dato: "bg-muted text-muted-foreground",
} as const;

export function BandaFrescura({ fuentes }: { fuentes: FrescuraFuente[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {fuentes.map((f) => (
        <TooltipHint
          key={f.fuente}
          content={`Umbral: ${f.umbral_min} min · ETL: ${f.etl_estado ?? "N/D"}`}
        >
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${TONO[f.estado]}`}>
            {f.fuente}: {f.estado === "ok" ? "al día" : f.estado === "sin_dato" ? "sin dato" : "atrasado"}
          </span>
        </TooltipHint>
      ))}
    </div>
  );
}
```

El estado nunca depende solo del color y ningún tooltip usa `title` nativo.

---

## 7. Pruebas por capa (mismo nombre que el módulo)

| Archivo | Doble | Qué afirma |
|---|---|---|
| `tests/test_observabilidad_domain.py` | ninguno | frescura (incl. `etl_estado='ERROR'`), `estado_global`, deltas, promedio ponderado, recomendación SUNAT, whitelists |
| `tests/test_observabilidad_use_cases.py` | `FakeMetricReader` | los 12 casos de uso: totales, porcentajes, truncamiento, orden por `importe`/`casos` |
| `tests/test_observabilidad_infra.py` | conexión falsa | SQL con `?`, promedio ponderado, whitelist `_ORDEN_INCIDENCIA_SQL`, mapeo a `UpstreamError` |
| `tests/test_observabilidad_api.py` | `TestClient` + wiring monkeypatched | 200/400/401/503, `Cache-Control: no-store`, `request_id`, `etl_version` |
| `frontend/src/components/observabilidad/*.test.tsx` | ninguno | `BandaFrescura` con `TooltipHint`, `TarjetaKpi` (`null` → `—`), `ListaAlertas` con `accion_sugerida` |
