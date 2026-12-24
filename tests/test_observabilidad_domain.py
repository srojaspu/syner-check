"""Reglas puras de Observabilidad (sin mocks ni I/O)."""

from __future__ import annotations

from datetime import date, datetime

import pytest

from src.domain.observabilidad import (
    InvalidObservabilityFilterError,
    clasificar_frescura,
    delta_pct,
    delta_pp,
    es_incidencia,
    es_ruido_conocido,
    estado_global,
    evaluar_frescura,
    minutos_desde,
    motivo_frescura,
    parse_instante,
    porcentaje,
    promedio_ponderado,
    promedio_simple,
    rango_anterior,
    recomendacion_sunat,
    validar_estado_alerta,
    validar_firma_hash,
    validar_limit,
    validar_orden_incidencia,
    validar_rango,
    validar_tipo_evento_pos,
)
from src.domain.pos_logs import LIMA_TZ


def test_porcentaje_y_delta_evitan_division_por_cero():
    assert porcentaje(180, 5204) == 3.46
    assert porcentaje(1, 0) is None
    assert porcentaje(None, 10) is None
    assert delta_pct(164, 157.4) == 4.19
    assert delta_pct(10, 0) is None
    assert delta_pp(9.76, 7.61) == 2.15
    assert delta_pp(None, 7.6) is None


def test_promedio_ponderado_no_promedia_promedios():
    # 3 ejecuciones de 100 ms y 1 de 1000 ms: promedio real 325, no 550.
    assert promedio_ponderado(1300, 4) == 325
    assert promedio_ponderado(1300, 0) is None
    assert promedio_simple([10, None, 20]) == 15
    assert promedio_simple([None]) is None


@pytest.mark.parametrize(
    ("ultimo", "lag", "umbral", "etl", "esperado"),
    [
        ("2026-12-14T11:00:00-05:00", 5, 15, "OK", "ok"),
        ("2026-12-14T11:00:00-05:00", 20, 15, "OK", "atrasado"),
        ("2026-12-14T11:00:00-05:00", 5, 15, "ERROR", "atrasado"),
        (None, None, 15, "OK", "sin_dato"),
        ("2026-12-14T11:00:00-05:00", None, 15, "OK", "sin_dato"),
    ],
)
def test_clasificar_frescura(ultimo, lag, umbral, etl, esperado):
    assert clasificar_frescura(ultimo, lag, umbral, etl) == esperado


def test_minutos_desde_ignora_fechas_sin_hora_y_futuros():
    ahora = datetime(2026, 12, 14, 11, 0, tzinfo=LIMA_TZ)
    assert minutos_desde("2026-12-14T10:30:00-05:00", ahora) == 30
    assert minutos_desde("2026-12-14", ahora) is None
    assert minutos_desde(None, ahora) is None
    assert minutos_desde("2026-12-14T12:00:00-05:00", ahora) == 0
    assert parse_instante(datetime(2026, 12, 14, 11, 0)).isoformat() == ahora.isoformat()


def test_evaluar_frescura_detecta_mart_estancado_aunque_el_lag_sea_bajo():
    ahora = datetime(2026, 12, 14, 11, 0, tzinfo=LIMA_TZ)
    estado, motivo, mart_lag, estancado = evaluar_frescura(
        "2026-12-14T10:58:00-05:00",
        2,
        15,
        "OK",
        "2026-12-14T10:00:00-05:00",
        ahora,
    )
    assert (estado, motivo, mart_lag, estancado) == (
        "atrasado",
        "etl_error",
        60,
        True,
    )


def test_evaluar_frescura_con_mart_fresco_respeta_regla_de_origen():
    ahora = datetime(2026, 12, 14, 11, 0, tzinfo=LIMA_TZ)
    estado, motivo, mart_lag, estancado = evaluar_frescura(
        "2026-12-13T19:15:16-05:00",
        985,
        60,
        "OK",
        "2026-12-14T10:59:00-05:00",
        ahora,
    )
    assert (estado, motivo, mart_lag, estancado) == (
        "atrasado",
        "origen_sin_actividad",
        1,
        False,
    )


def test_evaluar_frescura_sin_marca_de_mart_no_cambia_el_estado():
    ahora = datetime(2026, 12, 14, 11, 0, tzinfo=LIMA_TZ)
    assert evaluar_frescura(None, None, 15, "OK", None, ahora) == (
        "sin_dato",
        None,
        None,
        False,
    )


def test_motivo_frescura_distingue_etl_de_origen():
    assert motivo_frescura("atrasado", "ERROR") == "etl_error"
    assert motivo_frescura("atrasado", "OK") == "origen_sin_actividad"
    assert motivo_frescura("ok", "OK") is None
    assert motivo_frescura("sin_dato", None) is None


@pytest.mark.parametrize(
    ("criticas", "altas", "lag", "fuentes", "esperado"),
    [
        (0, 0, 0, 0, "normal"),
        (0, 1, 0, 0, "atencion"),
        (0, 0, 0, 1, "atencion"),
        (1, 0, 0, 0, "critico"),
        (0, 0, 16, 0, "critico"),
        (0, 0, None, 0, "normal"),
    ],
)
def test_estado_global(criticas, altas, lag, fuentes, esperado):
    assert estado_global(criticas, altas, lag, fuentes) == esperado


def test_recomendacion_sunat_es_determinista():
    assert recomendacion_sunat(9.76, 98.27) is not None
    assert "98,3%" in recomendacion_sunat(9.76, 98.27)
    assert recomendacion_sunat(4.99, 98.27) is None
    assert recomendacion_sunat(9.76, 50.0) is None
    assert recomendacion_sunat(None, 98.27) is None


def test_validar_rango_aplica_tope_de_dias():
    inicio, fin = validar_rango("2026-12-01", "2026-12-07")
    assert (inicio, fin) == (date(2026, 12, 1), date(2026, 12, 7))
    with pytest.raises(InvalidObservabilityFilterError):
        validar_rango("2026-12-07", "2026-12-01")
    with pytest.raises(InvalidObservabilityFilterError):
        validar_rango("2026-01-01", "2026-12-31")
    with pytest.raises(InvalidObservabilityFilterError):
        validar_rango("2026-13-01", "2026-12-31")


def test_whitelists_de_parametros():
    assert validar_limit(None) == 20
    assert validar_limit("50") == 50
    with pytest.raises(InvalidObservabilityFilterError):
        validar_limit(0)
    with pytest.raises(InvalidObservabilityFilterError):
        validar_limit(201)
    assert validar_orden_incidencia(None) == "importe"
    assert validar_orden_incidencia("casos") == "casos"
    with pytest.raises(InvalidObservabilityFilterError):
        validar_orden_incidencia("fecha")
    assert validar_estado_alerta(None) == "abierta"
    assert validar_estado_alerta("todas") == "todas"
    with pytest.raises(InvalidObservabilityFilterError):
        validar_estado_alerta("silenciada")
    assert validar_tipo_evento_pos("u") == "U"
    assert validar_tipo_evento_pos(" I ") == "I"
    with pytest.raises(InvalidObservabilityFilterError):
        validar_tipo_evento_pos("X")
    with pytest.raises(InvalidObservabilityFilterError):
        validar_tipo_evento_pos(None)
    assert validar_firma_hash("a" * 64) == "A" * 64
    assert validar_firma_hash(" 906BD4D14FCD6619A7DE2C4D8AA2999409A970CF15E4A3030587BC89014C326C ")
    with pytest.raises(InvalidObservabilityFilterError):
        validar_firma_hash("Z" * 64)
    with pytest.raises(InvalidObservabilityFilterError):
        validar_firma_hash("a" * 63)
    with pytest.raises(InvalidObservabilityFilterError):
        validar_firma_hash(None)


def test_es_incidencia_cubre_estado_y_procesamiento():
    assert es_incidencia("Incidencia", "Incidencia")
    assert es_incidencia("Excepción", "Publicado")
    assert es_incidencia("Aceptado", "Incidencia de validación")
    assert not es_incidencia("Aceptado", "Publicado al Receptor")
    assert not es_incidencia(None, None)


def test_ruido_conocido_y_rango_anterior():
    assert es_ruido_conocido("No valid instance could be evaluated")
    assert not es_ruido_conocido("Timeout contra SUNAT")
    assert rango_anterior(date(2026, 12, 8), date(2026, 12, 14)) == (
        date(2026, 12, 1),
        date(2026, 12, 7),
    )
