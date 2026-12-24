"""Adaptador SQL de Observabilidad contra una conexión falsa."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from src.domain.errors import UpstreamError
from src.domain.pos_logs import LIMA_TZ
from src.infrastructure.observabilidad_sql import (
    _ORDEN_INCIDENCIA_SQL,
    ObservabilidadSqlAdapter,
    _normalize,
)


class FakeCursor:
    def __init__(self, owner: "FakeConnection") -> None:
        self.owner = owner
        self.description: list[tuple[str]] = []
        self._rows: list[tuple] = []

    def execute(self, sql, *params):
        self.owner.executed.append((sql, params))
        if self.owner.error is not None:
            raise self.owner.error
        self.description, self._rows = self.owner.responses.pop(0)

    def fetchall(self):
        return list(self._rows)


class FakeConnection:
    def __init__(self, responses=None, error=None) -> None:
        self.responses = list(responses or [])
        self.error = error
        self.executed: list[tuple] = []

    def cursor(self):
        return FakeCursor(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@contextmanager
def factory_for(connection: FakeConnection):
    yield connection


def _adapter(connection: FakeConnection) -> ObservabilidadSqlAdapter:
    return ObservabilidadSqlAdapter(connection_factory=lambda: factory_for(connection))


def test_normaliza_decimal_fechas_y_datetime_a_lima():
    assert _normalize(Decimal("354861.72")) == 354861.72
    assert _normalize(date(2026, 12, 12)) == "2026-12-12"
    assert _normalize(datetime(2026, 12, 14, 11, 31, 11)) == "2026-12-14T11:31:11-05:00"
    aware = datetime(2026, 12, 14, 16, 31, tzinfo=LIMA_TZ)
    assert _normalize(aware) == "2026-12-14T16:31:00-05:00"


def test_etl_version_lee_ultimo_ok():
    cn = FakeConnection(responses=[([("v",)], [(1842,)])])
    assert _adapter(cn).etl_version() == 1842
    sql, params = cn.executed[0]
    assert "obs.etl_ejecucion" in sql and "estado = 'OK'" in sql
    assert params == ()


def test_comparativa_pos_usa_ultimo_snapshot_y_el_anterior_al_corte():
    hoy = datetime.now(LIMA_TZ).date()
    corte_previo = (hoy - timedelta(days=7)).isoformat()
    cn = FakeConnection(
        responses=[
            ([("v",)], [(164,)]),
            ([("v",)], [(157,)]),
            ([("llamadas",), ("limitadas",)], [(6000, 500)]),
            ([("llamadas",), ("limitadas",)], [(5000, 300)]),
            ([("actual",), ("previo",)], [(4433, 4420)]),
        ]
    )
    data = _adapter(cn).comparativa(7)

    assert data["pos_pendientes_actual"] == 4433
    assert data["pos_pendientes_previo"] == 4420
    sql, params = cn.executed[4]
    assert "AS actual" in sql and "AS previo" in sql
    assert "WHERE dia <= ?" in sql
    # Regresión: la rama previa no debe compararse contra el MAX(dia) global,
    # que dejaba el delta de POS siempre en NULL.
    assert "obs.pos_evento_backlog) AND dia <= " not in sql
    assert params == (corte_previo,)


def test_comparativa_pos_sin_dato_conserva_none():
    cn = FakeConnection(
        responses=[
            ([("v",)], [(0,)]),
            ([("v",)], [(0,)]),
            ([("llamadas",), ("limitadas",)], [(0, 0)]),
            ([("llamadas",), ("limitadas",)], [(0, 0)]),
            ([("actual",), ("previo",)], [(None, None)]),
        ]
    )
    data = _adapter(cn).comparativa(7)

    assert data["pos_pendientes_actual"] is None
    assert data["pos_pendientes_previo"] is None


def test_serie_fe_usa_promedio_ponderado_y_parametros():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("dia",),
                    ("ejecuciones",),
                    ("errores",),
                    ("omitidos",),
                    ("ms_prom",),
                    ("ms_p50",),
                    ("ms_p95",),
                    ("ms_max",),
                ],
                [
                    (
                        date(2026, 12, 13),
                        979,
                        0,
                        0,
                        Decimal("2003"),
                        1740,
                        5120,
                        16490,
                    )
                ],
            )
        ]
    )
    rows = _adapter(cn).serie_fe("2026-12-08", "2026-12-14")
    assert rows[0]["dia"] == "2026-12-13"
    assert rows[0]["ms_prom"] == 2003.0
    sql, params = cn.executed[0]
    assert "SUM(f.ms_suma) / NULLIF(SUM(f.con_duracion), 0)" in sql
    assert "fe_latencia_dia" in sql
    assert params == ("2026-12-08", "2026-12-14")
    assert "?" in sql


def test_backlog_pos_detalle_lee_snapshot_agrupado_y_eventos():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("parametro",),
                    ("eventos",),
                    ("articulos",),
                    ("primero",),
                    ("ultimo",),
                ],
                [
                    (
                        "Categoria",
                        434,
                        420,
                        datetime(2026, 6, 11, 12, 47),
                        datetime(2026, 12, 14, 9, 47),
                    )
                ],
            ),
            ([("v",)], [(4347,)]),
            (
                [
                    ("id",),
                    ("sec",),
                    ("tipo",),
                    ("fecha",),
                    ("llave",),
                    ("parametro",),
                    ("valor",),
                ],
                [
                    (
                        557403,
                        557403,
                        "U",
                        datetime(2026, 6, 11, 12, 47),
                        "LG083001",
                        "Codigo_SKU",
                        "LG083001",
                    )
                ],
            ),
        ]
    )
    data = _adapter(cn).backlog_pos_detalle("U", limit=100)
    assert data["total"] == 4347
    assert data["por_parametro"][0]["parametro"] == "Categoria"
    assert data["items"][0]["llave"] == "LG083001"
    assert data["items"][0]["fecha"] == "2026-06-11T12:47:00-05:00"
    sql_param, params_param = cn.executed[0]
    assert "obs.pos_evento_pendiente" in sql_param
    assert "WHERE tipo = ?" in sql_param
    assert params_param == ("U",)
    sql_items, params_items = cn.executed[2]
    assert "TOP (?)" in sql_items
    assert "WHERE tipo = ?" in sql_items
    assert params_items == (100, "U")


def test_envios_pos_detalle_lee_mart_con_limite_y_sin_linked_server():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("dia",),
                    ("sucursal",),
                    ("SerieNumero",),
                    ("importe",),
                ],
                [
                    (date(2026, 12, 15), "104", "BS12-00000293", Decimal("1707.00")),
                    (date(2026, 12, 11), "104", "BS27-00000054", Decimal("99.00")),
                ],
            )
        ]
    )
    rows = _adapter(cn).envios_pos_detalle(
        "2026-12-10", "2026-12-16", "104", limit=5
    )
    assert rows == [
        {
            "dia": "2026-12-15",
            "sucursal": "104",
            "SerieNumero": "BS12-00000293",
            "importe": 1707.0,
        },
        {
            "dia": "2026-12-11",
            "sucursal": "104",
            "SerieNumero": "BS27-00000054",
            "importe": 99.0,
        },
    ]
    sql, params = cn.executed[0]
    assert "obs.pos_envio_doc" in sql
    assert "TOP (?)" in sql
    assert "PU_SynerPOS" not in sql
    assert "WHERE sucursal = ? AND dia BETWEEN ? AND ?" in sql
    assert params == (5, "104", "2026-12-10", "2026-12-16")


def test_firma_pos_detalle_consulta_serie_diaria_y_articulos():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("dia",),
                    ("firma",),
                    ("tipo",),
                    ("eventos",),
                    ("primera",),
                    ("ultima",),
                ],
                [
                    (
                        date(2026, 12, 15),
                        "A product with '##' already exists",
                        "QR",
                        53,
                        datetime(2026, 12, 15, 8, 0),
                        datetime(2026, 12, 15, 18, 0),
                    )
                ],
            ),
            (
                [
                    ("pu_articulo",),
                    ("eventos",),
                    ("primera",),
                    ("ultima",),
                ],
                [
                    (
                        "ART-001",
                        53,
                        datetime(2026, 12, 15, 8, 0),
                        datetime(2026, 12, 15, 18, 0),
                    )
                ],
            ),
        ]
    )
    data = _adapter(cn).firma_pos_detalle("2026-12-10", "2026-12-16", "B" * 64)
    assert data["por_dia"][0]["dia"] == "2026-12-15"
    assert data["por_dia"][0]["eventos"] == 53
    assert data["articulos"][0]["pu_articulo"] == "ART-001"
    sql_dia, params_dia = cn.executed[0]
    assert "obs.pos_firma" in sql_dia
    assert "firma_hash = ? AND dia BETWEEN ? AND ?" in sql_dia
    assert params_dia == ("B" * 64, "2026-12-10", "2026-12-16")
    sql_art, params_art = cn.executed[1]
    assert "obs.pos_firma_articulo" in sql_art
    assert "TOP (10)" in sql_art
    assert params_art == ("B" * 64, "2026-12-10", "2026-12-16")


def test_incidencias_fe_usa_mapa_cerrado_para_orden():
    assert _ORDEN_INCIDENCIA_SQL["importe"].startswith("SUM(importe) DESC")
    assert _ORDEN_INCIDENCIA_SQL["casos"].startswith("SUM(casos) DESC")
    cn = FakeConnection(
        responses=[
            (
                [
                    ("firma_hash",),
                    ("firma",),
                    ("estado",),
                    ("procesamiento",),
                    ("casos",),
                    ("importe",),
                    ("primera",),
                    ("ultima",),
                ],
                [
                    (
                        "A" * 64,
                        "Firma X",
                        "Incidencia",
                        "Incidencia",
                        6,
                        Decimal("346493.73"),
                        date(2026, 11, 18),
                        date(2026, 12, 12),
                    )
                ],
            ),
            ([("total_casos",), ("total_importe",)], [(21, Decimal("354861.72"))]),
        ]
    )
    data = _adapter(cn).incidencias_fe(
        "2026-11-15", "2026-12-14", limit=21, orden="importe"
    )
    assert data["total_importe"] == 354861.72
    assert data["items"][0]["firma_hash"] == "A" * 64
    assert data["items"][0]["importe"] == 346493.73
    assert data["items"][0]["primera"] == "2026-11-18"
    sql, params = cn.executed[0]
    assert "GROUP BY firma_hash" in sql
    assert "SUM(importe) DESC" in sql
    assert "TOP (?)" in sql
    assert params == (21, "2026-11-15", "2026-12-14")


def test_incidencia_fe_documentos_consulta_por_firma_y_ventana():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("comprobante",),
                    ("tipo",),
                    ("codigo",),
                    ("dia",),
                    ("importe",),
                ],
                [
                    (
                        "B970-00026239",
                        "03",
                        "2017",
                        date(2026, 12, 14),
                        Decimal("153.50"),
                    )
                ],
            )
        ]
    )
    rows = _adapter(cn).incidencia_fe_documentos(
        "2026-12-08",
        "2026-12-14",
        firma_hash="A" * 64,
        limit=101,
    )
    assert rows[0]["comprobante"] == "B970-00026239"
    assert rows[0]["importe"] == 153.5
    sql, params = cn.executed[0]
    assert "obs.fe_incidencia_doc" in sql
    assert "WHERE firma_hash = ? AND dia BETWEEN ? AND ?" in sql
    assert params == (101, "A" * 64, "2026-12-08", "2026-12-14")


def test_diagnostico_fe_separa_recientes_de_zombis():
    bloqueo_cols = [
        ("log_id",),
        ("id_venta",),
        ("documento",),
        ("sucursal",),
        ("etapa",),
        ("fecha_inicio",),
        ("min_en_proceso",),
        ("es_zombi",),
    ]
    cn = FakeConnection(
        responses=[
            (
                [
                    ("error_numero",),
                    ("error_procedimiento",),
                    ("etapa",),
                    ("sucursal",),
                    ("casos",),
                    ("ultimo",),
                ],
                [(50000, "SPPUFE_UBL21", "GENERACION_FE", 105, 12, None)],
            ),
            (
                bloqueo_cols,
                [
                    (1, 10, "110-1", 110, "ESPERANDO_HASH", None, 42, 0),
                    (2, 20, "110-2", 110, "ESPERANDO_HASH", None, 5000, 1),
                ],
            ),
            (
                [
                    ("total",),
                    ("ok",),
                    ("revision_manual",),
                    ("seg_prom",),
                ],
                [(48, 47, 1, 4)],
            ),
        ]
    )
    data = _adapter(cn).diagnostico_fe("2026-12-08", "2026-12-14")
    assert len(data["bloqueos"]["recientes"]) == 1
    assert len(data["bloqueos"]["zombis_historicos"]) == 1
    assert "es_zombi" not in data["bloqueos"]["recientes"][0]
    assert data["reenvios"]["revision_manual"] == 1


def test_alertas_resuelta_filtra_por_estado_y_limita():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("id",),
                    ("clave",),
                    ("proceso",),
                    ("severidad",),
                    ("valor_actual",),
                    ("umbral_texto",),
                    ("mensaje",),
                    ("accion_sugerida",),
                    ("ruta_ui",),
                    ("primera",),
                    ("ultima",),
                    ("resuelta_en",),
                    ("mttr_min",),
                    ("veces",),
                    ("estado",),
                ],
                [],
            ),
            ([("episodios_resueltos",), ("mttr_prom_min",)], [(14, 27)]),
        ]
    )
    data = _adapter(cn).alertas("resuelta", limit=50)
    assert data["resumen_mttr"] == {
        "episodios_resueltos": 14,
        "mttr_prom_min": 27,
    }
    sql, params = cn.executed[0]
    assert "obs.vw_alertas_historial" in sql
    assert "WHERE estado = 'resuelta'" in sql
    assert params == (50,)


def test_errores_de_base_se_traducen_a_upstream():
    cn = FakeConnection(error=RuntimeError("login failed for x"))
    with pytest.raises(UpstreamError) as info:
        _adapter(cn).frescura()
    assert info.value.public_message == "Mart no disponible."
    assert info.value.code == "obs_mart"
    assert "login failed" not in str(info.value.public_message)


def test_frescura_lee_actualizado_para_vigilar_el_mart():
    cn = FakeConnection(responses=[([("fuente",)], [])])
    assert _adapter(cn).frescura() == []
    sql, params = cn.executed[0]
    assert "obs.vw_frescura" in sql and "actualizado" in sql
    assert params == ()


def test_libros_consulta_ple_en_ventana_y_sire_no_exitosas():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("tipo",),
                    ("estado",),
                    ("ejecuciones",),
                    ("seg_prom",),
                    ("ultimo",),
                ],
                [("VENTAS", "OK", 250, 12, "2026-12-14T06:00:00-05:00")],
            ),
            (
                [
                    ("id_carga",),
                    ("tipo",),
                    ("periodo",),
                    ("estado",),
                    ("procesados",),
                    ("con_errores",),
                    ("fecha_carga",),
                    ("mensaje",),
                ],
                [(77, "RVIE", "202507", "Procesando", 100, 2, None, "En proceso")],
            ),
        ]
    )
    data = _adapter(cn).libros("2026-12-08", "2026-12-14")
    assert data["ple"][0]["tipo"] == "VENTAS"
    assert data["sire"][0]["id_carga"] == 77
    sql_ple, params_ple = cn.executed[0]
    assert "obs.libro_ple" in sql_ple and "CAST(? AS date)" in sql_ple
    assert params_ple == ("2026-12-08", "2026-12-14")
    sql_sire, params_sire = cn.executed[1]
    assert "obs.sire_carga" in sql_sire and "Éxito" in sql_sire
    assert params_sire == ()


def test_almacen_lee_ultimo_snapshot_de_lotes_y_logins_en_ventana():
    cn = FakeConnection(
        responses=[
            (
                [
                    ("dia",),
                    ("estado",),
                    ("lotes",),
                    ("venc_pre2000",),
                    ("venc_lejanos",),
                    ("venc_nulos",),
                ],
                [(date(2026, 12, 14), "REGISTRADO", 120, 3, 1, 2)],
            ),
            (
                [("dia",), ("intentos",), ("fallos",)],
                [(date(2026, 12, 14), 80, 20)],
            ),
        ]
    )
    data = _adapter(cn).almacen("2026-12-08", "2026-12-14")
    assert data["lotes_dia"] == "2026-12-14"
    assert data["lotes"][0]["lotes"] == 120
    assert data["logins"][0]["fallos"] == 20
    sql_lotes, params_lotes = cn.executed[0]
    assert "MAX(dia)" in sql_lotes and "obs.almacen_lote_dia" in sql_lotes
    assert params_lotes == ()
    sql_logins, params_logins = cn.executed[1]
    assert "obs.acceso_login_dia" in sql_logins
    assert params_logins == ("2026-12-08", "2026-12-14")
