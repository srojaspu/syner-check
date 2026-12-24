"""Dominio del módulo de Observabilidad.

Capa pura: sin I/O, sin SQL, sin FastAPI. Aquí viven las reglas que el
servidor decide (clasificación de frescura, estado global, porcentajes,
deltas, recomendación de backoff SUNAT y validación de parámetros con
listas blancas). El frontend solo pinta lo que estas funciones resuelven.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime, timedelta
from typing import Any, Iterable

from src.domain.errors import InvalidRangeError
from src.domain.pos_logs import LIMA_TZ

ESTADOS_FRESCURA = ("ok", "atrasado", "sin_dato")
ESTADOS_ALERTA_VALIDOS = frozenset({"abierta", "resuelta", "todas"})
ORDENES_INCIDENCIA_VALIDOS = frozenset({"importe", "casos"})
PERIODOS_VALIDOS = (7, 30, 90)

MAX_RANGE_DAYS = 93
DEFAULT_RANGE_DAYS = 7
DEFAULT_LIMIT = 20
MAX_LIMIT = 200

# Cada cuánto corre el ETL (5 min) x 3: si el mart no se refresca en ese
# margen, la frescura almacenada ya no es confiable.
FRESCURA_MART_STALE_MIN = 15

# Pico de intentos de login fallidos por día (Almacén, fase 1.1).
ALMACEN_LOGIN_FALLOS_PICO_DIA = 15

# Firmas estructuralmente ruidosas conocidas de SynerLogPU. Se marcan en la
# UI para no priorizar trabajo humano sobre ellas.
RUIDOS_CONOCIDOS = (
    "no valid instance could be evaluated",
)


class InvalidObservabilityFilterError(InvalidRangeError):
    """Parámetro de observabilidad fuera de whitelist o rango."""


def _sin_acentos(texto: str) -> str:
    normal = unicodedata.normalize("NFKD", texto)
    return "".join(c for c in normal if not unicodedata.combining(c))


def parse_fecha(raw: Any, etiqueta: str = "fecha") -> date:
    """``YYYY-MM-DD`` estricto -> ``date``; cualquier otra forma es 400."""
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    texto = str(raw or "").strip()
    if len(texto) != 10:
        raise InvalidObservabilityFilterError(
            f"El parámetro {etiqueta} debe tener formato YYYY-MM-DD."
        )
    try:
        return date.fromisoformat(texto)
    except ValueError as exc:
        raise InvalidObservabilityFilterError(
            f"El parámetro {etiqueta} no es una fecha válida."
        ) from exc


def validar_rango(
    desde: Any,
    hasta: Any,
    *,
    max_days: int = MAX_RANGE_DAYS,
) -> tuple[date, date]:
    """Valida el rango inclusivo y el tope de días (por defecto 93)."""
    inicio = parse_fecha(desde, "desde")
    fin = parse_fecha(hasta, "hasta")
    if fin < inicio:
        raise InvalidObservabilityFilterError(
            "La fecha 'hasta' debe ser mayor o igual a 'desde'."
        )
    dias = (fin - inicio).days + 1
    if dias > max_days:
        raise InvalidObservabilityFilterError(
            f"El rango máximo es de {max_days} días."
        )
    return inicio, fin


def validar_limit(raw: Any, *, default: int = DEFAULT_LIMIT) -> int:
    if raw is None or raw == "":
        return default
    try:
        valor = int(raw)
    except (TypeError, ValueError) as exc:
        raise InvalidObservabilityFilterError(
            "El parámetro limit debe ser un entero."
        ) from exc
    if valor < 1 or valor > MAX_LIMIT:
        raise InvalidObservabilityFilterError(
            f"El parámetro limit debe estar entre 1 y {MAX_LIMIT}."
        )
    return valor


def validar_orden_incidencia(raw: Any) -> str:
    texto = str(raw or "importe").strip().lower()
    if texto not in ORDENES_INCIDENCIA_VALIDOS:
        raise InvalidObservabilityFilterError(
            "El orden debe ser 'importe' o 'casos'."
        )
    return texto


_FIRMA_HASH_RE = re.compile(r"^[0-9a-fA-F]{64}$")


def validar_firma_hash(raw: Any) -> str:
    """Valida el hash SHA-256 (hex de 64) de una firma de incidencia."""
    texto = str(raw or "").strip()
    if not _FIRMA_HASH_RE.match(texto):
        raise InvalidObservabilityFilterError(
            "El parámetro firma_hash debe ser un hash SHA-256 de 64 caracteres hexadecimales."
        )
    return texto.upper()


def validar_estado_alerta(raw: Any) -> str:
    texto = str(raw or "abierta").strip().lower()
    if texto not in ESTADOS_ALERTA_VALIDOS:
        raise InvalidObservabilityFilterError(
            "El estado debe ser 'abierta', 'resuelta' o 'todas'."
        )
    return texto


TIPOS_EVENTO_POS_VALIDOS = frozenset({"U", "I"})


def validar_tipo_evento_pos(raw: Any) -> str:
    texto = str(raw or "").strip().upper()
    if texto not in TIPOS_EVENTO_POS_VALIDOS:
        raise InvalidObservabilityFilterError(
            "El tipo de evento POS debe ser 'U' o 'I'."
        )
    return texto


def porcentaje(parte: float | int | None, total: float | int | None) -> float | None:
    if parte is None or total is None or total <= 0:
        return None
    return round(100.0 * float(parte) / float(total), 2)


def delta_pct(actual: float | int | None, anterior: float | int | None) -> float | None:
    if actual is None or anterior is None or anterior <= 0:
        return None
    return round(100.0 * (float(actual) - float(anterior)) / float(anterior), 2)


def delta_pp(actual: float | None, anterior: float | None) -> float | None:
    """Diferencia en puntos porcentuales entre dos porcentajes 0-100."""
    if actual is None or anterior is None:
        return None
    return round(float(actual) - float(anterior), 2)


def promedio_ponderado(suma: float | int | None, cantidad: int | None) -> int | None:
    """Promedio real a partir de suma y conteo (sin promediar promedios)."""
    if cantidad is None or cantidad <= 0 or suma is None:
        return None
    return round(float(suma) / float(cantidad))


def promedio_simple(valores: Iterable[float | int | None]) -> float | None:
    utiles = [float(v) for v in valores if v is not None]
    if not utiles:
        return None
    return sum(utiles) / len(utiles)


def clasificar_frescura(
    ultimo: Any,
    lag_min: int | None,
    umbral_min: int,
    etl_estado: str | None = None,
) -> str:
    """Estado de una fuente combinando su lag y la salud del ETL."""
    if ultimo is None or lag_min is None:
        return "sin_dato"
    etl = (etl_estado or "").strip().upper()
    if etl == "ERROR" or lag_min > umbral_min:
        return "atrasado"
    return "ok"


def motivo_frescura(estado: str, etl_estado: str | None) -> str | None:
    """Distingue fallo del ETL vs ausencia de actividad en el origen."""
    etl = (etl_estado or "").strip().upper()
    if etl == "ERROR":
        return "etl_error"
    if estado == "atrasado":
        return "origen_sin_actividad"
    return None


def parse_instante(raw: Any) -> datetime | None:
    """``datetime``/ISO 8601 -> ``datetime`` con zona America/Lima.

    Rechaza fechas sin hora (``date`` o ``YYYY-MM-DD``): interpretarlas como
    medianoche produciría lags falsos de horas.
    """
    if isinstance(raw, datetime):
        momento = raw
    elif isinstance(raw, str):
        texto = raw.strip()
        if "T" not in texto and " " not in texto:
            return None
        try:
            momento = datetime.fromisoformat(texto)
        except ValueError:
            return None
    else:
        return None
    if momento.tzinfo is None:
        momento = momento.replace(tzinfo=LIMA_TZ)
    return momento.astimezone(LIMA_TZ)


def minutos_desde(marca: Any, ahora: datetime) -> int | None:
    """Minutos transcurridos entre ``marca`` y ``ahora`` (nunca negativos)."""
    momento = parse_instante(marca)
    if momento is None:
        return None
    if ahora.tzinfo is None:
        ahora = ahora.replace(tzinfo=LIMA_TZ)
    return max(0, int((ahora - momento).total_seconds() // 60))


def dias_desde(marca: Any, ahora: datetime) -> int | None:
    """Días completos transcurridos entre ``marca`` y ``ahora``."""
    minutos = minutos_desde(marca, ahora)
    if minutos is None:
        return None
    return minutos // 1440


def es_pico_login_fallido(fallos: int) -> bool:
    """Marca los días con intentos fallidos de acceso por encima del umbral."""
    return fallos > ALMACEN_LOGIN_FALLOS_PICO_DIA


def evaluar_frescura(
    ultimo: Any,
    lag_min: int | None,
    umbral_min: int,
    etl_estado: str | None,
    actualizado: Any,
    ahora: datetime,
    *,
    stale_min: int = FRESCURA_MART_STALE_MIN,
) -> tuple[str, str | None, int | None, bool]:
    """Estado/motivo de la fuente y salud del propio mart.

    El ``lag_min`` almacenado es fresco mientras el ETL corre; si el ETL se
    detiene, ``actualizado`` se congela y el lag queda obsoleto. Ese es el
    punto ciego que el servidor no puede deducir del lag almacenado, así que
    se marca la fuente como ``atrasado``/``etl_error``.

    Devuelve ``(estado, motivo, mart_lag_min, mart_estancado)``.
    """
    estado = clasificar_frescura(ultimo, lag_min, umbral_min, etl_estado)
    mart_lag = minutos_desde(actualizado, ahora)
    estancado = mart_lag is not None and mart_lag > stale_min
    if estancado:
        estado = "atrasado"
        motivo = "etl_error"
    else:
        motivo = motivo_frescura(estado, etl_estado)
    return estado, motivo, mart_lag, estancado


def estado_global(
    alertas_criticas: int,
    alertas_altas: int,
    worker_lag_min: int | None,
    fuentes_degradadas: int,
) -> str:
    """Semáforo global determinista (regla del contrato de API)."""
    if alertas_criticas > 0 or (
        worker_lag_min is not None and worker_lag_min > 15
    ):
        return "critico"
    if alertas_altas > 0 or fuentes_degradadas > 0:
        return "atencion"
    return "normal"


def recomendacion_sunat(
    pct_429: float | None, pct_sondeo: float | None
) -> str | None:
    """Regla determinista de backoff para el sondeo de estado.php."""
    if pct_429 is None or pct_429 <= 5.0:
        return None
    if (pct_sondeo or 0.0) < 70.0:
        return None
    sondeo = f"{pct_sondeo:.1f}".replace(".", ",")
    return (
        f"Aumentar intervalo de sondeo de estado.php: {sondeo}% del tráfico "
        f"son sondeos y la tasa 429 ({pct_429:.2f}%) supera el 5%."
    )


def es_incidencia(estado: str | None, procesamiento: str | None) -> bool:
    """Misma regla que el ETL: cuenta como incidencia activa."""
    estado_n = _sin_acentos(str(estado or "")).strip().lower()
    proc_n = _sin_acentos(str(procesamiento or "")).strip().lower()
    if estado_n in ("incidencia", "excepcion"):
        return True
    return "incidencia" in proc_n or "excepci" in proc_n


def es_ruido_conocido(firma: str | None) -> bool:
    texto = " ".join(str(firma or "").split()).lower()
    if not texto:
        return False
    return any(ruido in texto for ruido in RUIDOS_CONOCIDOS)


def rango_anterior(desde: date, hasta: date) -> tuple[date, date]:
    """Ventana previa de igual longitud, inmediatamente anterior."""
    dias = (hasta - desde).days + 1
    return desde - timedelta(days=dias), desde - timedelta(days=1)
