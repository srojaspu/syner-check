"""Contrato HTTP de Observabilidad (lector y caché reemplazados)."""

from __future__ import annotations

from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app
from src.application.pos_logs_cache import TTLCache
from src.domain.errors import UpstreamError
from src.domain.pos_logs import LIMA_TZ
from src.interfaces import observabilidad_wiring as wiring
from tests.test_observabilidad_use_cases import FakeReader

client = TestClient(app)


def _patch(monkeypatch, reader) -> TTLCache:
    cache = TTLCache(max_entries=64, max_bytes=16 * 1024 * 1024)
    monkeypatch.setattr(wiring, "_deps", lambda: (reader, cache))
    return cache


@pytest.fixture()
def sesion():
    response = client.get("/auth/login", follow_redirects=False)
    assert response.status_code == 303
    return client


def test_endpoints_exigen_sesion() -> None:
    anonimo = TestClient(app)
    for path in (
        "/api/observabilidad/resumen",
        "/api/observabilidad/frescura",
        "/api/observabilidad/fe/serie",
        "/api/observabilidad/fe/embudo",
        "/api/observabilidad/fe/incidencias",
        "/api/observabilidad/fe/diagnostico",
        "/api/observabilidad/sunat/uso",
        "/api/observabilidad/sunat/trabajos",
        "/api/observabilidad/pos/backlog",
        "/api/observabilidad/pos/envios",
        "/api/observabilidad/pos/firmas",
        "/api/observabilidad/alertas",
        "/api/observabilidad/libros",
        "/api/observabilidad/almacen",
    ):
        response = anonimo.get(path)
        assert response.status_code == 401, path


def test_resumen_envuelve_contrato_y_avisos(sesion, monkeypatch) -> None:
    _patch(monkeypatch, FakeReader())
    response = sesion.get("/api/observabilidad/resumen")
    assert response.status_code == 200
    body = response.json()

    assert set(body) == {
        "request_id",
        "etl_version",
        "generado_en",
        "ventana",
        "datos",
        "avisos",
    }
    assert body["etl_version"] == 1842
    assert body["generado_en"].endswith("-05:00")
    assert body["ventana"] is None
    assert body["datos"]["estado_global"] == "atencion"
    assert body["datos"]["fe"]["importe_riesgo"] == 354861.72
    assert body["datos"]["pos"]["delta_pendientes_7d"] == 13
    assert len(body["avisos"]) == 1
    assert body["avisos"][0].startswith(
        "POS_Eventos: sin registros nuevos desde hace 16 h"
    )
    assert "el ETL funciona correctamente" in body["avisos"][0]


def test_frescura_recalcula_estado_y_no_duplica_avisos(sesion, monkeypatch) -> None:
    _patch(monkeypatch, FakeReader())
    response = sesion.get("/api/observabilidad/frescura")
    assert response.status_code == 200
    body = response.json()
    fuente = body["datos"]["fuentes"][0]
    assert fuente["estado"] == "atrasado"
    assert fuente["motivo"] == "origen_sin_actividad"
    assert body["avisos"] == []


def test_resumen_avisa_cuando_el_mart_dejo_de_refrescarse(sesion, monkeypatch) -> None:
    reader = FakeReader()
    reader.frescura_data[0]["actualizado"] = (
        datetime.now(LIMA_TZ) - timedelta(minutes=60)
    ).isoformat(timespec="seconds")
    _patch(monkeypatch, reader)

    response = sesion.get("/api/observabilidad/resumen")
    assert response.status_code == 200
    avisos = response.json()["avisos"]
    # Todas las fuentes comparten el mismo mart detenido: un aviso global,
    # no una línea repetida por fuente.
    assert len(avisos) == 1
    assert avisos[0].startswith(
        "Los datos de observabilidad no se actualizan desde hace 1 h"
    )
    assert "ETL" in avisos[0]


def test_fe_serie_mete_ventana_y_comparativa(sesion, monkeypatch) -> None:
    _patch(monkeypatch, FakeReader())
    response = sesion.get(
        "/api/observabilidad/fe/serie",
        params={"desde": "2026-12-08", "hasta": "2026-12-14"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["ventana"] == {
        "desde": "2026-12-08",
        "hasta": "2026-12-14",
        "tz": "America/Lima",
    }
    assert body["datos"]["puntos"][0]["ms_p95"] == 5120
    assert body["datos"]["comparativa"]["errores_delta"] == -2


def test_fe_incidencias_valida_orden_y_limit(sesion, monkeypatch) -> None:
    _patch(monkeypatch, FakeReader())
    ok = sesion.get(
        "/api/observabilidad/fe/incidencias",
        params={
            "desde": "2026-11-15",
            "hasta": "2026-12-14",
            "orden": "importe",
            "limit": 20,
        },
    )
    assert ok.status_code == 200
    datos = ok.json()["datos"]
    assert datos["orden"] == "importe"
    assert datos["items"][0]["pct_importe"] == 97.64

    bad_orden = sesion.get(
        "/api/observabilidad/fe/incidencias",
        params={"orden": "fecha"},
    )
    assert bad_orden.status_code == 400

    bad_limit = sesion.get(
        "/api/observabilidad/fe/incidencias",
        params={"limit": 500},
    )
    assert bad_limit.status_code == 422


def test_rango_invalido_400(sesion, monkeypatch) -> None:
    _patch(monkeypatch, FakeReader())
    response = sesion.get(
        "/api/observabilidad/fe/embudo",
        params={"desde": "2026-12-07", "hasta": "2026-12-01"},
    )
    assert response.status_code == 400


def test_cache_reutiliza_misma_etl_version(sesion, monkeypatch) -> None:
    reader = FakeReader()
    _patch(monkeypatch, reader)
    params = {"desde": "2026-12-08", "hasta": "2026-12-14"}
    first = sesion.get("/api/observabilidad/fe/incidencias", params=params)
    calls_after_first = len(reader.calls)
    second = sesion.get("/api/observabilidad/fe/incidencias", params=params)
    assert first.status_code == second.status_code == 200
    # La segunda llamada solo consulta etl_version (no el caso de uso).
    assert len(
        [c for c in reader.calls if c and c[0] == "incidencias_fe"]
    ) == 1
    assert calls_after_first >= 1


def test_alertas_valida_estado(sesion, monkeypatch) -> None:
    _patch(monkeypatch, FakeReader())
    ok = sesion.get(
        "/api/observabilidad/alertas",
        params={"estado": "todas", "limit": 50},
    )
    assert ok.status_code == 200
    assert ok.json()["datos"]["resumen_mttr"]["mttr_prom_min"] == 27

    bad = sesion.get(
        "/api/observabilidad/alertas",
        params={"estado": "silenciada"},
    )
    assert bad.status_code == 400


def test_libros_y_almacen_envuelven_contrato(sesion, monkeypatch) -> None:
    _patch(monkeypatch, FakeReader())

    libros = sesion.get(
        "/api/observabilidad/libros",
        params={"desde": "2026-12-08", "hasta": "2026-12-14"},
    )
    assert libros.status_code == 200
    assert libros.json()["datos"]["ple"][0]["tipo"] == "VENTAS"
    assert libros.json()["datos"]["sire"][0]["estancada"] is True
    assert libros.json()["ventana"]["desde"] == "2026-12-08"

    almacen = sesion.get(
        "/api/observabilidad/almacen",
        params={"desde": "2026-12-08", "hasta": "2026-12-14"},
    )
    assert almacen.status_code == 200
    assert almacen.json()["datos"]["lotes"][0]["lotes"] == 120
    assert almacen.json()["datos"]["logins"][1]["pico"] is True

    bad = sesion.get(
        "/api/observabilidad/libros",
        params={"desde": "2026-12-14", "hasta": "2026-12-08"},
    )
    assert bad.status_code == 400


def test_sin_configurar_devuelve_503(sesion, monkeypatch) -> None:
    _patch(monkeypatch, None)
    response = sesion.get("/api/observabilidad/resumen")
    assert response.status_code == 503


def test_upstream_error_devuelve_503_sin_filtrar_detalle(
    sesion, monkeypatch
) -> None:
    class _Falla(FakeReader):
        def resumen(self):
            raise UpstreamError(
                "login failed for usuario secreto",
                code="obs_mart",
                public_message="Mart no disponible.",
            )

    _patch(monkeypatch, _Falla())
    response = sesion.get("/api/observabilidad/resumen")
    assert response.status_code == 503
    assert response.json()["detail"] == "Mart no disponible."
    assert "secreta" not in response.text
