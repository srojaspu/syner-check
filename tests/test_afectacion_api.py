"""Contrato HTTP del diagnostico de afectacion de una venta."""

from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.routers import intelisis_venta

client = TestClient(app)


@pytest.fixture()
def autenticado():
    login = client.get("/auth/login", follow_redirects=False)
    assert login.status_code == 303
    return client


@pytest.fixture()
def anonimo():
    return TestClient(app)


def test_afectacion_exige_sesion(anonimo) -> None:
    assert anonimo.get("/api/intelisis/ventas/7548475/afectacion").status_code == 401


def test_id_invalido_es_400(autenticado) -> None:
    assert autenticado.get("/api/intelisis/ventas/0/afectacion").status_code == 400


def test_devuelve_el_diagnostico(autenticado, monkeypatch) -> None:
    esperado = {
        "disponible": True,
        "id_venta": 7548475,
        "estado": "pendiente",
        "diagnostico": "El lote 6F03A3 no existe en el almacen A120.",
        "intentos": 1,
        "lineas": [],
    }
    monkeypatch.setattr(
        intelisis_venta,
        "clean_intelisis_afectacion_detail",
        lambda _id, _corr="": esperado,
    )

    response = autenticado.get("/api/intelisis/ventas/7548475/afectacion")

    assert response.status_code == 200
    assert response.json() == esperado


def test_venta_inexistente_es_404(autenticado, monkeypatch) -> None:
    def _no_existe(_id, _corr=""):
        raise HTTPException(404, "Venta no encontrada en Intelisis.")

    monkeypatch.setattr(
        intelisis_venta, "clean_intelisis_afectacion_detail", _no_existe
    )

    response = autenticado.get("/api/intelisis/ventas/999/afectacion")

    assert response.status_code == 404


def test_intelisis_no_configurado_es_503(autenticado, monkeypatch) -> None:
    def _sin_config(_id, _corr=""):
        raise HTTPException(503, "Intelisis no disponible.")

    monkeypatch.setattr(
        intelisis_venta, "clean_intelisis_afectacion_detail", _sin_config
    )

    response = autenticado.get("/api/intelisis/ventas/7548475/afectacion")

    assert response.status_code == 503
