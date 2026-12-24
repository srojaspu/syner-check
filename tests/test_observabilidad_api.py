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
    endpoints = [
        ("/api/observabilidad/resumen", None),
        ("/api/observabilidad/frescura", None),
        ("/api/observabilidad/fe/serie", None),
        ("/api/observabilidad/fe/embudo", None),
        ("/api/observabilidad/fe/incidencias", None),
        (
            "/api/observabilidad/fe/incidencias/documentos",
            {"firma_hash": "A" * 64},
        ),
        ("/api/observabilidad/fe/diagnostico", None),
        ("/api/observabilidad/sunat/uso", None),
        ("/api/observabilidad/sunat/trabajos", None),
        ("/api/observabilidad/pos/backlog", None),
        ("/api/observabilidad/pos/backlog/detalle", {"tipo": "U"}),
        ("/api/observabilidad/pos/envios", None),
        ("/api/observabilidad/pos/envios/104/detalle", None),
        ("/api/observabilidad/pos/firmas", None),
        (
            "/api/observabilidad/pos/firmas/" + "A" * 64 + "/detalle",
            None,
        ),
        ("/api/observabilidad/alertas", None),
        ("/api/observabilidad/libros", None),
        ("/api/observabilidad/almacen", None),
    ]
    for path, params in endpoints:
        response = anonimo.get(path, params=params)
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
    assert datos["items"][0]["firma_hash"] == "A" * 64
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


def test_fe_incidencia_documentos_valida_hash_y_devuelve_comprobantes(
    sesion, monkeypatch
) -> None:
    reader = FakeReader()
    _patch(monkeypatch, reader)
    ok = sesion.get(
        "/api/observabilidad/fe/incidencias/documentos",
        params={
            "firma_hash": "a" * 64,
            "desde": "2026-12-08",
            "hasta": "2026-12-14",
        },
    )
    assert ok.status_code == 200
    datos = ok.json()["datos"]
    assert datos["firma_hash"] == "A" * 64
    assert datos["items"][0]["comprobante"] == "B970-00026239"
    assert datos["items"][0]["tipo"] == "03"
    assert datos["truncado"] is False
    assert (
        "incidencia_fe_documentos",
        "2026-12-08",
        "2026-12-14",
        "A" * 64,
        101,
    ) in reader.calls

    bad_hash = sesion.get(
        "/api/observabilidad/fe/incidencias/documentos",
        params={"firma_hash": "Z" * 64},
    )
    assert bad_hash.status_code == 400

    missing_hash = sesion.get("/api/observabilidad/fe/incidencias/documentos")
    assert missing_hash.status_code == 422


def test_pos_backlog_detalle_valida_tipo_y_devuelve_eventos(
    sesion, monkeypatch
) -> None:
    reader = FakeReader()
    _patch(monkeypatch, reader)
    ok = sesion.get(
        "/api/observabilidad/pos/backlog/detalle",
        params={"tipo": "u", "limit": 1},
    )
    assert ok.status_code == 200
    datos = ok.json()["datos"]
    assert datos["tipo"] == "U"
    assert datos["total"] == 4347
    assert datos["truncado"] is True
    assert datos["por_parametro"][0]["parametro"] == "Categoria"
    assert datos["items"][0]["llave"] == "LG083001"
    assert ("backlog_pos_detalle", "U", 1) in reader.calls

    bad_tipo = sesion.get(
        "/api/observabilidad/pos/backlog/detalle",
        params={"tipo": "X"},
    )
    assert bad_tipo.status_code == 400

    bad_limit = sesion.get(
        "/api/observabilidad/pos/backlog/detalle",
        params={"tipo": "U", "limit": 500},
    )
    assert bad_limit.status_code == 422


def test_pos_envios_detalle_limita_y_marca_truncado(sesion, monkeypatch) -> None:
    reader = FakeReader()
    _patch(monkeypatch, reader)
    ok = sesion.get(
        "/api/observabilidad/pos/envios/104/detalle",
        params={"desde": "2026-12-10", "hasta": "2026-12-16", "limit": 1},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["sucursal"] == "104"
    assert body["truncado"] is True
    assert len(body["datos"]) == 1
    assert body["datos"][0]["serie_numero"] == "BS12-00000293"
    assert (
        "envios_pos_detalle",
        "2026-12-10",
        "2026-12-16",
        "104",
        2,
    ) in reader.calls

    bad_limit = sesion.get(
        "/api/observabilidad/pos/envios/104/detalle",
        params={"limit": 500},
    )
    assert bad_limit.status_code == 422


def test_pos_firma_detalle_valida_hash_y_devuelve_series(sesion, monkeypatch) -> None:
    reader = FakeReader()
    _patch(monkeypatch, reader)
    ok = sesion.get(
        f"/api/observabilidad/pos/firmas/{'B' * 64}/detalle",
        params={"desde": "2026-12-08", "hasta": "2026-12-14"},
    )
    assert ok.status_code == 200
    datos = ok.json()["datos"]
    assert datos["firma_hash"] == "B" * 64
    assert datos["eventos"] == 80
    assert datos["articulos"][0]["pu_articulo"] == "ART-001"
    assert (
        "firma_pos_detalle",
        "2026-12-08",
        "2026-12-14",
        "B" * 64,
    ) in reader.calls

    bad_hash = sesion.get(
        f"/api/observabilidad/pos/firmas/{'Z' * 64}/detalle"
    )
    assert bad_hash.status_code == 400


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
