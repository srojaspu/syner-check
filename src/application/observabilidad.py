"""Casos de uso del módulo de Observabilidad.

Orquestan el ``MetricReader`` y aplican las reglas del dominio: porcentajes,
deltas, truncamiento y whitelists. No conocen SQL, HTTP ni caché.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from src.application.observabilidad_ports import MetricReader
from src.domain.observabilidad import (
    FRESCURA_MART_STALE_MIN,
    delta_pct,
    delta_pp,
    dias_desde,
    es_incidencia,
    es_pico_login_fallido,
    es_ruido_conocido,
    estado_global,
    evaluar_frescura,
    porcentaje,
    promedio_simple,
    rango_anterior,
    recomendacion_sunat,
)
from src.domain.pos_logs import LIMA_TZ


def _int(value: Any, default: int = 0) -> int:
    if value is None:
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _int_or_none(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _float(value: Any, default: float = 0.0) -> float:
    if value is None:
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _float_or_none(value: Any) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _money(value: Any) -> float:
    return round(_float(value), 2)


def _text(value: Any, default: str = "") -> str:
    if value is None:
        return default
    return str(value)


def _iso_date(value: date) -> str:
    return value.isoformat()


# --- Torre de control -------------------------------------------------------
def obtener_resumen(reader: MetricReader) -> dict[str, Any]:
    base = reader.resumen() or {}
    comp = reader.comparativa(7) or {}

    criticas = _int(base.get("alertas_criticas"))
    altas = _int(base.get("alertas_altas"))
    worker_lag = _int_or_none(base.get("worker_min_sin_latido"))
    fuentes = _int(base.get("fuentes_degradadas"))

    pos_actual = _int_or_none(comp.get("pos_pendientes_actual"))
    pos_previo = _int_or_none(comp.get("pos_pendientes_previo"))
    delta_pendientes = (
        pos_actual - pos_previo
        if pos_actual is not None and pos_previo is not None
        else None
    )

    prev_llamadas = _int(comp.get("sunat_llamadas_previo"))
    prev_429 = _int(comp.get("sunat_429_previo"))
    pct_429_previo = porcentaje(prev_429, prev_llamadas)

    return {
        "estado_global": estado_global(criticas, altas, worker_lag, fuentes),
        "fe": {
            "ejecuciones": _int(base.get("fe_ejecuciones")),
            "errores": _int(base.get("fe_errores")),
            "omitidos": _int(base.get("fe_omitidos")),
            "en_proceso": _int(base.get("fe_en_proceso")),
            "bloqueos_activos": _int(base.get("fe_bloqueos_activos")),
            "zombis_historicos": _int(base.get("fe_zombis_historicos")),
            "ms_prom": _int_or_none(base.get("fe_ms_prom")),
            "ms_max": _int_or_none(base.get("fe_ms_max")),
            "incidencias_activas": _int(base.get("fe_incidencias_activas")),
            "importe_riesgo": _money(base.get("fe_importe_riesgo")),
            "delta_ejecuciones_pct": delta_pct(
                comp.get("fe_ejecuciones_actual"),
                comp.get("fe_ejecuciones_previo"),
            ),
            "ultimo": base.get("fe_ultimo"),
        },
        "sunat": {
            "llamadas": _int(base.get("sunat_llamadas")),
            "pct_429": _float_or_none(base.get("sunat_pct_429")),
            "delta_pct_429_pp": delta_pp(
                _float_or_none(base.get("sunat_pct_429")), pct_429_previo
            ),
            "trabajos_error": _int(base.get("sunat_trabajos_error")),
            "pct_error_docs": _float_or_none(base.get("sunat_pct_error_docs")),
        },
        "pos": {
            "pendientes": _int(base.get("pos_pendientes")),
            "delta_pendientes_7d": delta_pendientes,
            "mas_antiguo_dias": _int_or_none(base.get("pos_mas_antiguo_dias")),
            "no_enviados": _int(base.get("pos_no_enviados")),
            "no_enviados_docs": _int(base.get("pos_no_enviados_docs")),
            "no_enviados_importe": _money(base.get("pos_no_enviados_importe")),
            "sucursales_afectadas": _int(base.get("pos_sucursales_afectadas")),
        },
        "libros": {
            "ple_error": _int(base.get("libros_ple_error")),
            "sire_estancadas": _int(base.get("libros_sire_estancadas")),
        },
        "worker": {
            "estado": base.get("worker_estado"),
            "min_sin_latido": worker_lag,
            "diario_activo": bool(base.get("worker_diario_activo") or False),
        },
        "alertas": {
            "abiertas": _int(base.get("alertas_abiertas")),
            "critica": criticas,
            "alta": altas,
            "media": _int(base.get("alertas_medias")),
        },
        "fuentes_degradadas": fuentes,
    }


# --- Frescura ---------------------------------------------------------------
def obtener_frescura(
    reader: MetricReader,
    *,
    ahora: datetime | None = None,
    stale_min: int | None = None,
) -> dict[str, Any]:
    """Frescura por fuente, vigilando también que el propio mart se refresque."""
    referencia = ahora or datetime.now(LIMA_TZ)
    umbral_mart = FRESCURA_MART_STALE_MIN if stale_min is None else stale_min
    fuentes: list[dict[str, Any]] = []
    for row in reader.frescura() or []:
        etl_estado = row.get("etl_estado")
        ultimo = row.get("ultimo")
        actualizado = row.get("actualizado")
        lag_min = _int_or_none(row.get("lag_min"))
        umbral_min = _int(row.get("umbral_min"))
        estado, motivo, mart_lag, estancado = evaluar_frescura(
            ultimo,
            lag_min,
            umbral_min,
            etl_estado,
            actualizado,
            referencia,
            stale_min=umbral_mart,
        )
        fuentes.append(
            {
                "fuente": row.get("fuente"),
                "ultimo": ultimo,
                "lag_min": lag_min,
                "umbral_min": umbral_min,
                "estado": estado,
                "etl_estado": etl_estado,
                "etl_ultimo_ok": row.get("etl_ultimo_ok"),
                "actualizado": actualizado,
                "mart_lag_min": mart_lag,
                "mart_estancado": estancado,
                "motivo": motivo,
            }
        )
    return {"fuentes": fuentes}


# --- FE / Carvajal ----------------------------------------------------------
def serie_fe(
    reader: MetricReader, desde: date, hasta: date
) -> dict[str, Any]:
    actual = reader.serie_fe(_iso_date(desde), _iso_date(hasta))
    prev_desde, prev_hasta = rango_anterior(desde, hasta)
    previo = reader.serie_fe(_iso_date(prev_desde), _iso_date(prev_hasta))

    puntos = [
        {
            "dia": row.get("dia"),
            "ejecuciones": _int(row.get("ejecuciones")),
            "errores": _int(row.get("errores")),
            "omitidos": _int(row.get("omitidos")),
            "ms_prom": _int_or_none(row.get("ms_prom")),
            "ms_p50": _int_or_none(row.get("ms_p50")),
            "ms_p95": _int_or_none(row.get("ms_p95")),
            "ms_max": _int_or_none(row.get("ms_max")),
        }
        for row in actual
    ]

    ejecuciones_actual = sum(p["ejecuciones"] for p in puntos)
    ejecuciones_previo = sum(_int(r.get("ejecuciones")) for r in previo)
    errores_actual = sum(p["errores"] for p in puntos)
    errores_previo = sum(_int(r.get("errores")) for r in previo)
    p95_actual = promedio_simple(r.get("ms_p95") for r in actual)
    p95_previo = promedio_simple(r.get("ms_p95") for r in previo)

    return {
        "puntos": puntos,
        "comparativa": {
            "ejecuciones_delta_pct": delta_pct(
                ejecuciones_actual, ejecuciones_previo
            ),
            "errores_delta": errores_actual - errores_previo,
            "ms_p95_delta_pct": delta_pct(p95_actual, p95_previo),
        },
    }


def embudo_fe(
    reader: MetricReader, desde: date, hasta: date
) -> dict[str, Any]:
    filas = reader.embudo_fe(_iso_date(desde), _iso_date(hasta))
    total = sum(_int(f.get("casos")) for f in filas)
    importe_total = _money(sum(_float(f.get("importe")) for f in filas))
    casos_incidencia = 0
    importe_riesgo = 0.0
    segmentos = []
    for fila in filas:
        casos = _int(fila.get("casos"))
        importe = _money(fila.get("importe"))
        if es_incidencia(fila.get("estado"), fila.get("procesamiento")):
            casos_incidencia += casos
            importe_riesgo += importe
        segmentos.append(
            {
                "estado": fila.get("estado"),
                "procesamiento": fila.get("procesamiento"),
                "casos": casos,
                "pct": porcentaje(casos, total),
                "importe": importe,
            }
        )
    return {
        "total": total,
        "importe_total": importe_total,
        "importe_riesgo": round(importe_riesgo, 2),
        "tasa_aceptacion_pct": porcentaje(total - casos_incidencia, total),
        "segmentos": segmentos,
    }


def incidencias_fe(
    reader: MetricReader, desde: date, hasta: date, *, limit: int, orden: str
) -> dict[str, Any]:
    data = reader.incidencias_fe(
        _iso_date(desde), _iso_date(hasta), limit=limit + 1, orden=orden
    )
    filas = list(data.get("items") or [])
    truncado = len(filas) > limit
    filas = filas[:limit]
    total_riesgo = _money(data.get("total_importe"))

    items = [
        {
            "firma_hash": fila.get("firma_hash"),
            "firma": fila.get("firma"),
            "estado": fila.get("estado"),
            "procesamiento": fila.get("procesamiento"),
            "casos": _int(fila.get("casos")),
            "importe": _money(fila.get("importe")),
            "pct_importe": porcentaje(_float(fila.get("importe")), total_riesgo),
            "primera": fila.get("primera"),
            "ultima": fila.get("ultima"),
        }
        for fila in filas
    ]
    return {
        "orden": orden,
        "importe_total_riesgo": total_riesgo,
        "items": items,
        "truncado": truncado,
    }


def documentos_incidencia_fe(
    reader: MetricReader,
    desde: date,
    hasta: date,
    *,
    firma_hash: str,
    limit: int,
) -> dict[str, Any]:
    """Comprobantes que explican una incidencia agrupada por firma."""
    filas = list(
        reader.incidencia_fe_documentos(
            _iso_date(desde), _iso_date(hasta), firma_hash=firma_hash, limit=limit + 1
        )
    )
    truncado = len(filas) > limit
    filas = filas[:limit]
    return {
        "firma_hash": firma_hash,
        "items": [
            {
                "comprobante": _text(fila.get("comprobante")),
                "tipo": (_text(fila.get("tipo")).strip() or None),
                "codigo": (_text(fila.get("codigo")).strip() or None),
                "dia": fila.get("dia"),
                "importe": _money(fila.get("importe")),
            }
            for fila in filas
        ],
        "truncado": truncado,
    }


def diagnostico_fe(
    reader: MetricReader, desde: date, hasta: date
) -> dict[str, Any]:
    data = reader.diagnostico_fe(_iso_date(desde), _iso_date(hasta))
    reenvios = data.get("reenvios") or {}
    total = _int(reenvios.get("total"))
    revision = _int(reenvios.get("revision_manual"))
    bloqueos = data.get("bloqueos") or {}
    return {
        "errores_generador": [
            {
                "error_numero": _int(fila.get("error_numero")),
                "error_procedimiento": fila.get("error_procedimiento"),
                "etapa": fila.get("etapa"),
                "sucursal": _int_or_none(fila.get("sucursal")),
                "casos": _int(fila.get("casos")),
                "ultimo": fila.get("ultimo"),
            }
            for fila in data.get("errores_generador") or []
        ],
        "bloqueos": {
            "recientes": list(bloqueos.get("recientes") or []),
            "zombis_historicos": list(bloqueos.get("zombis_historicos") or []),
        },
        "reenvios": {
            "total": total,
            "ok": _int(reenvios.get("ok")),
            "revision_manual": revision,
            "pct_revision": porcentaje(revision, total),
            "seg_prom": _int_or_none(reenvios.get("seg_prom")),
        },
    }


# --- SUNAT ------------------------------------------------------------------
def _es_sondeo(ruta: str) -> bool:
    return "estado.php" in ruta.lower()


def _es_validacion(ruta: str) -> bool:
    texto = ruta.lower()
    return "validar.php" in texto or "validar-lote.php" in texto


def uso_sunat(
    reader: MetricReader, desde: date, hasta: date
) -> dict[str, Any]:
    filas = reader.uso_sunat(_iso_date(desde), _iso_date(hasta))
    total = sum(_int(f.get("llamadas")) for f in filas)
    total_429 = sum(
        _int(f.get("llamadas")) for f in filas if _int(f.get("codigo")) == 429
    )
    sondeos = sum(
        _int(f.get("llamadas")) for f in filas if _es_sondeo(_text(f.get("ruta")))
    )
    validaciones = sum(
        _int(f.get("llamadas"))
        for f in filas
        if _es_validacion(_text(f.get("ruta")))
    )
    pct_429 = porcentaje(total_429, total)
    pct_sondeo = porcentaje(sondeos, total)
    razon = round(sondeos / validaciones, 1) if validaciones > 0 else None

    items = [
        {
            "ruta": fila.get("ruta"),
            "metodo": fila.get("metodo"),
            "codigo": _int(fila.get("codigo")),
            "llamadas": _int(fila.get("llamadas")),
            "pct": porcentaje(_int(fila.get("llamadas")), total),
            "ms_prom": _int_or_none(fila.get("ms_prom")),
        }
        for fila in filas
    ]
    return {
        "total": total,
        "pct_sondeo": pct_sondeo,
        "pct_429": pct_429,
        "razon_sondeo_validacion": razon,
        "recomendacion": recomendacion_sunat(pct_429, pct_sondeo),
        "items": items,
    }


def trabajos_sunat(
    reader: MetricReader, desde: date, hasta: date, *, limit: int
) -> dict[str, Any]:
    data = reader.trabajos_sunat(
        _iso_date(desde), _iso_date(hasta), limit=limit
    )
    resumen = []
    for fila in data.get("resumen_estados") or []:
        documentos = _int(fila.get("documentos"))
        errores = _int(fila.get("errores"))
        resumen.append(
            {
                "estado": fila.get("estado"),
                "trabajos": _int(fila.get("trabajos")),
                "documentos": documentos,
                "errores": errores,
                "pct_error": porcentaje(errores, documentos),
                "ultimo": fila.get("ultimo"),
            }
        )

    tipos = list(data.get("errores_por_tipo") or [])
    total_error = sum(_int(f.get("casos")) for f in tipos)
    errores_por_tipo = [
        {
            "error_tipo": fila.get("error_tipo"),
            "casos": _int(fila.get("casos")),
            "pct": porcentaje(_int(fila.get("casos")), total_error),
        }
        for fila in tipos
    ]

    recientes = [
        {
            "trabajo_id": _int(fila.get("trabajo_id")),
            "correlation_id": fila.get("correlation_id"),
            "aplicacion_origen": fila.get("aplicacion_origen"),
            "total": _int_or_none(fila.get("total")),
            "errores": _int(fila.get("errores")),
            "duracion_s": _int_or_none(fila.get("duracion_s")),
            "solicitado": fila.get("solicitado"),
        }
        for fila in data.get("trabajos_recientes_error") or []
    ]
    return {
        "resumen_estados": resumen,
        "errores_por_tipo": errores_por_tipo,
        "trabajos_recientes_error": recientes,
    }


# --- POS / Integración -------------------------------------------------------
def backlog_pos(
    reader: MetricReader, desde: date, hasta: date
) -> dict[str, Any]:
    data = reader.backlog_pos(_iso_date(desde), _iso_date(hasta))
    actual = [
        {
            "tipo": fila.get("tipo"),
            "pendientes": _int(fila.get("pendientes")),
            "mas_antiguo": fila.get("mas_antiguo"),
            "dias_max": _int_or_none(fila.get("dias_max")),
        }
        for fila in data.get("actual") or []
    ]
    tendencia = [
        {"dia": fila.get("dia"), "pendientes": _int(fila.get("pendientes"))}
        for fila in data.get("tendencia") or []
    ]
    delta_periodo = (
        tendencia[-1]["pendientes"] - tendencia[0]["pendientes"]
        if len(tendencia) >= 2
        else 0
    )
    return {
        "actual": actual,
        "tendencia_diaria": tendencia,
        "delta_periodo": delta_periodo,
        "no_enviados_docs": _int(data.get("no_enviados_docs")),
        "no_enviados_importe": _money(data.get("no_enviados_importe")),
    }


def detalle_backlog_pos(
    reader: MetricReader, *, tipo: str, limit: int
) -> dict[str, Any]:
    """Detalle del snapshot actual de eventos EventoD pendientes."""
    data = reader.backlog_pos_detalle(tipo, limit=limit) or {}
    total = _int(data.get("total"))
    return {
        "tipo": tipo,
        "total": total,
        "truncado": total > limit,
        "por_parametro": [
            {
                "parametro": _text(fila.get("parametro")) or "(sin parámetro)",
                "eventos": _int(fila.get("eventos")),
                "articulos": _int(fila.get("articulos")),
                "primero": fila.get("primero"),
                "ultimo": fila.get("ultimo"),
            }
            for fila in data.get("por_parametro") or []
        ],
        "items": [
            {
                "id": _int(fila.get("id")),
                "sec": _int_or_none(fila.get("sec")),
                "tipo": _text(fila.get("tipo")),
                "fecha": fila.get("fecha"),
                "llave": _text(fila.get("llave")),
                "parametro": _text(fila.get("parametro")),
                "valor": fila.get("valor"),
            }
            for fila in data.get("items") or []
        ],
    }


def envios_pos(
    reader: MetricReader, desde: date, hasta: date
) -> dict[str, Any]:
    data = reader.envios_pos(_iso_date(desde), _iso_date(hasta))
    por_sucursal = data.get("por_sucursal") or []
    total_lineas = sum(_int(f.get("no_enviados")) for f in por_sucursal)
    total_documentos = sum(_int(f.get("documentos")) for f in por_sucursal)
    total_importe = _money(sum(_float(f.get("importe")) for f in por_sucursal))
    return {
        "total_lineas": total_lineas,
        "total_documentos": total_documentos,
        "total_importe": total_importe,
        "por_sucursal": [
            {
                "sucursal": _text(fila.get("sucursal"), "ND"),
                "no_enviados": _int(fila.get("no_enviados")),
                "documentos": _int(fila.get("documentos")),
                "importe": _money(fila.get("importe")),
                "pct_docs": porcentaje(
                    _int(fila.get("documentos")), total_documentos
                ),
            }
            for fila in por_sucursal
        ],
        "serie_diaria": [
            {
                "dia": fila.get("dia"),
                "sucursal": _text(fila.get("sucursal"), "ND"),
                "no_enviados": _int(fila.get("no_enviados")),
                "documentos": _int(fila.get("documentos")),
                "importe": _money(fila.get("importe")),
            }
            for fila in data.get("serie_diaria") or []
        ],
    }


def envios_pos_detalle(
    reader: MetricReader,
    desde: date,
    hasta: date,
    sucursal: str,
    *,
    limit: int,
) -> dict[str, Any]:
    """Detalle de comprobantes pendientes por sucursal y rango."""
    raw = list(
        reader.envios_pos_detalle(
            _iso_date(desde), _iso_date(hasta), sucursal, limit=limit + 1
        )
    )
    truncado = len(raw) > limit
    raw = raw[:limit]
    return {
        "items": [
            {
                "dia": fila.get("dia"),
                "sucursal": _text(fila.get("sucursal"), "ND"),
                "serie_numero": _text(fila.get("SerieNumero"), ""),
                "importe": _money(fila.get("importe")),
            }
            for fila in raw
        ],
        "truncado": truncado,
    }


def firmas_pos(
    reader: MetricReader, desde: date, hasta: date, *, limit: int
) -> dict[str, Any]:
    data = reader.firmas_pos(
        _iso_date(desde), _iso_date(hasta), limit=limit + 1
    )
    filas = list(data.get("items") or [])
    truncado = len(filas) > limit
    filas = filas[:limit]
    total = _int(data.get("total_eventos"))
    return {
        "total_eventos": total,
        "items": [
            {
                "firma_hash": fila.get("firma_hash"),
                "firma": fila.get("firma"),
                "tipo": fila.get("tipo"),
                "eventos": _int(fila.get("eventos")),
                "pct": porcentaje(_int(fila.get("eventos")), total),
                "ruido_conocido": es_ruido_conocido(fila.get("firma")),
                "primera": fila.get("primera"),
                "ultima": fila.get("ultima"),
            }
            for fila in filas
        ],
        "truncado": truncado,
    }


def detalle_firma_pos(
    reader: MetricReader,
    desde: date,
    hasta: date,
    *,
    firma_hash: str,
) -> dict[str, Any]:
    """Serie diaria y artículos afectados para una firma POS concreta."""
    data = (
        reader.firma_pos_detalle(
            _iso_date(desde), _iso_date(hasta), firma_hash
        )
        or {}
    )
    por_dia = [
        {
            "dia": fila.get("dia"),
            "eventos": _int(fila.get("eventos")),
            "primera": fila.get("primera"),
            "ultima": fila.get("ultima"),
        }
        for fila in data.get("por_dia") or []
    ]
    total = sum(fila["eventos"] for fila in por_dia)
    dias_activos = len(por_dia)
    firma = next(
        (fila.get("firma") for fila in data.get("por_dia") or [] if fila.get("firma")),
        None,
    )
    tipo = next(
        (fila.get("tipo") for fila in data.get("por_dia") or [] if fila.get("tipo")),
        None,
    )
    primera = next((fila["primera"] for fila in por_dia if fila["primera"]), None)
    ultima = next(
        (fila["ultima"] for fila in reversed(por_dia) if fila["ultima"]), None
    )
    return {
        "firma_hash": firma_hash,
        "firma": firma,
        "tipo": tipo,
        "eventos": total,
        "dias_activos": dias_activos,
        "promedio_diario": (
            round(total / dias_activos, 1) if dias_activos > 0 else None
        ),
        "primera": primera,
        "ultima": ultima,
        "por_dia": por_dia,
        "articulos": [
            {
                "pu_articulo": _text(fila.get("pu_articulo")),
                "eventos": _int(fila.get("eventos")),
                "primera": fila.get("primera"),
                "ultima": fila.get("ultima"),
            }
            for fila in data.get("articulos") or []
        ],
    }


# --- Libros / SIRE (fase 1.1) -----------------------------------------------
def libros(
    reader: MetricReader,
    desde: date,
    hasta: date,
    *,
    ahora: datetime | None = None,
) -> dict[str, Any]:
    data = (
        reader.libros(_iso_date(desde), _iso_date(hasta))
        if hasattr(reader, "libros")
        else {}
    ) or {}
    referencia = ahora or datetime.now(LIMA_TZ)
    ple = [
        {
            "tipo": fila.get("tipo"),
            "estado": fila.get("estado"),
            "ejecuciones": _int(fila.get("ejecuciones")),
            "seg_prom": _int_or_none(fila.get("seg_prom")),
            "ultimo": fila.get("ultimo"),
        }
        for fila in data.get("ple") or []
    ]
    sire = []
    for fila in data.get("sire") or []:
        estado = _text(fila.get("estado"))
        sire.append(
            {
                "id_carga": _int(fila.get("id_carga")),
                "tipo": fila.get("tipo"),
                "periodo": fila.get("periodo"),
                "estado": estado or None,
                "procesados": _int_or_none(fila.get("procesados")),
                "con_errores": _int_or_none(fila.get("con_errores")),
                "fecha_carga": fila.get("fecha_carga"),
                "mensaje": fila.get("mensaje"),
                "dias_estancada": dias_desde(fila.get("fecha_carga"), referencia),
                "estancada": estado.strip().lower() == "procesando",
            }
        )
    return {"ple": ple, "sire": sire}


# --- Almacén (fase 1.1) ------------------------------------------------------
def almacen(
    reader: MetricReader, desde: date, hasta: date
) -> dict[str, Any]:
    data = (
        reader.almacen(_iso_date(desde), _iso_date(hasta))
        if hasattr(reader, "almacen")
        else {}
    ) or {}
    lotes = [
        {
            "estado": fila.get("estado"),
            "lotes": _int(fila.get("lotes")),
            "venc_pre2000": _int(fila.get("venc_pre2000")),
            "venc_lejanos": _int(fila.get("venc_lejanos")),
            "venc_nulos": _int(fila.get("venc_nulos")),
        }
        for fila in data.get("lotes") or []
    ]
    logins = [
        {
            "dia": fila.get("dia"),
            "intentos": _int(fila.get("intentos")),
            "fallos": _int(fila.get("fallos")),
            "pico": es_pico_login_fallido(_int(fila.get("fallos"))),
        }
        for fila in data.get("logins") or []
    ]
    return {
        "lotes": lotes,
        "lotes_dia": data.get("lotes_dia"),
        "logins": logins,
        "nota": (
            "La tabla de lotes no registra fecha de creación; la antigüedad "
            "exacta de un lote no está disponible."
        ),
    }


# --- Alertas ----------------------------------------------------------------
_PESO_SEVERIDAD = {
    "critica": 0,
    "alta": 1,
    "media": 2,
    "baja": 3,
}


def _normalizar_ruta_alerta(clave: Any, ruta_ui: Any) -> Any:
    """Corrige rutas genéricas heredadas de seeds previos al despliegue P1."""
    if str(clave or "").strip().lower() == "sire_estancada" and str(
        ruta_ui or ""
    ).strip() in ("", "#/observabilidad"):
        return "#/observabilidad/libros"
    return ruta_ui


def listar_alertas(
    reader: MetricReader, *, estado: str, limit: int
) -> dict[str, Any]:
    data = reader.alertas(estado, limit=limit)
    mttr = data.get("resumen_mttr") or {}
    items = [
        {
            "id": _int(fila.get("id")),
            "clave": fila.get("clave"),
            "proceso": fila.get("proceso"),
            "severidad": fila.get("severidad"),
            "valor_actual": fila.get("valor_actual"),
            "umbral": fila.get("umbral_texto"),
            "mensaje": fila.get("mensaje"),
            "accion_sugerida": fila.get("accion_sugerida"),
            "ruta_ui": _normalizar_ruta_alerta(
                fila.get("clave"), fila.get("ruta_ui")
            ),
            "primera": fila.get("primera"),
            "ultima": fila.get("ultima"),
            "resuelta_en": fila.get("resuelta_en"),
            "mttr_min": _int_or_none(fila.get("mttr_min")),
            "veces": _int(fila.get("veces")),
            "estado": fila.get("estado"),
        }
        for fila in data.get("items") or []
    ]
    if estado == "abierta":
        items.sort(
            key=lambda item: _PESO_SEVERIDAD.get(
                str(item.get("severidad") or "").lower(), 9
            )
        )
    return {
        "resumen_mttr": {
            "episodios_resueltos": _int(mttr.get("episodios_resueltos")),
            "mttr_prom_min": _int_or_none(mttr.get("mttr_prom_min")),
        },
        "items": items,
    }
