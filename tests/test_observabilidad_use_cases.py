"""Casos de uso de Observabilidad con un MetricReader falso."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from src.application import observabilidad as casos
from src.domain.pos_logs import LIMA_TZ


class FakeReader:
    def __init__(self) -> None:
        self.calls: list[tuple] = []
        self.resumen_data: dict[str, Any] = {
            "fe_ejecuciones": 164,
            "fe_errores": 0,
            "fe_omitidos": 1,
            "fe_en_proceso": 1,
            "fe_bloqueos_activos": 0,
            "fe_zombis_historicos": 7,
            "fe_ms_prom": 2180,
            "fe_ms_max": 16490,
            "fe_incidencias_activas": 21,
            "fe_importe_riesgo": 354861.72,
            "fe_ultimo": "2026-12-14T11:31:11-05:00",
            "sunat_llamadas": 6606,
            "sunat_pct_429": 9.76,
            "sunat_trabajos_error": 13,
            "sunat_pct_error_docs": 3.45,
            "pos_pendientes": 4433,
            "pos_mas_antiguo_dias": 186,
            "pos_no_enviados": 1257,
            "pos_no_enviados_docs": 730,
            "pos_no_enviados_importe": 1072457.85,
            "pos_sucursales_afectadas": 1,
            "libros_ple_error": 20,
            "libros_sire_estancadas": 6,
            "worker_estado": "EN_ESPERA",
            "worker_min_sin_latido": 0,
            "worker_diario_activo": False,
            "alertas_abiertas": 2,
            "alertas_criticas": 0,
            "alertas_altas": 1,
            "alertas_medias": 1,
            "fuentes_degradadas": 1,
        }
        self.comparativa_data = {
            "fe_ejecuciones_actual": 164,
            "fe_ejecuciones_previo": 157,
            "sunat_llamadas_previo": 1000,
            "sunat_429_previo": 76,
            "pos_pendientes_actual": 4433,
            "pos_pendientes_previo": 4420,
        }
        self.frescura_data = [
            {
                "fuente": "POS_Eventos",
                "ultimo": "2026-12-13T19:15:16-05:00",
                "lag_min": 985,
                "umbral_min": 60,
                "estado": "ok",  # el dominio debe recalcularlo a 'atrasado'
                "etl_estado": "OK",
                "etl_ultimo_ok": "2026-12-14T11:35:04-05:00",
            }
        ]
        self.serie_actual = [
            {
                "dia": "2026-12-13",
                "ejecuciones": 979,
                "errores": 0,
                "omitidos": 0,
                "ms_prom": 2003,
                "ms_p50": 1740,
                "ms_p95": 5120,
                "ms_max": 16490,
            }
        ]
        self.serie_previo = [
            {
                "dia": "2026-12-06",
                "ejecuciones": 900,
                "errores": 2,
                "omitidos": 0,
                "ms_prom": 2100,
                "ms_p50": 1700,
                "ms_p95": 5200,
                "ms_max": 15000,
            }
        ]
        self.embudo_data = [
            {
                "estado": "Aceptado",
                "procesamiento": "Publicado al Receptor",
                "casos": 5021,
                "importe": 6980112.10,
            },
            {
                "estado": "Aceptado con observaciones",
                "procesamiento": "Publicado al Receptor",
                "casos": 180,
                "importe": 116368.20,
            },
            {
                "estado": "Incidencia",
                "procesamiento": "Incidencia",
                "casos": 3,
                "importe": 28410.20,
            },
        ]
        self.incidencias_data = {
            "items": [
                {
                    "firma_hash": "A" * 64,
                    "firma": "El valor de venta por ítem difiere de los importes consignados.",
                    "estado": "Incidencia",
                    "procesamiento": "Incidencia",
                    "casos": 6,
                    "importe": 346493.73,
                    "primera": "2026-11-18",
                    "ultima": "2026-12-12",
                },
                {
                    "firma_hash": "B" * 64,
                    "firma": "Otra firma",
                    "estado": "Incidencia",
                    "procesamiento": "Incidencia",
                    "casos": 15,
                    "importe": 8367.99,
                    "primera": "2026-11-19",
                    "ultima": "2026-12-10",
                },
            ],
            "total_casos": 21,
            "total_importe": 354861.72,
        }
        self.incidencia_documentos_data = [
            {
                "comprobante": "B970-00026239",
                "tipo": "03",
                "codigo": "2017",
                "dia": "2026-12-14",
                "importe": 153.50,
            },
            {
                "comprobante": "B970-00025965",
                "tipo": "03",
                "codigo": "2017",
                "dia": "2026-12-10",
                "importe": 732.65,
            },
        ]
        self.diagnostico_data = {
            "errores_generador": [
                {
                    "error_numero": 50000,
                    "error_procedimiento": "SPPUFE_UBL21",
                    "etapa": "GENERACION_FE",
                    "sucursal": 105,
                    "casos": 12,
                    "ultimo": "2026-12-05T12:03:31-05:00",
                }
            ],
            "bloqueos": {
                "recientes": [],
                "zombis_historicos": [
                    {
                        "log_id": 60371,
                        "id_venta": 7541909,
                        "documento": "110-00063776",
                        "sucursal": 110,
                        "etapa": "ESPERANDO_HASH",
                        "fecha_inicio": "2026-11-29T17:36:46-05:00",
                        "min_en_proceso": 21260,
                    }
                ],
            },
            "reenvios": {
                "total": 48,
                "ok": 47,
                "revision_manual": 1,
                "seg_prom": 4,
            },
        }
        self.uso_data = [
            {
                "ruta": "/api/v1/trabajos/estado.php",
                "metodo": "GET",
                "codigo": 200,
                "llamadas": 5847,
                "ms_prom": 12,
            },
            {
                "ruta": "/api/v1/trabajos/estado.php",
                "metodo": "GET",
                "codigo": 429,
                "llamadas": 645,
                "ms_prom": 9,
            },
            {
                "ruta": "/api/v1/comprobantes/validar.php",
                "metodo": "POST",
                "codigo": 202,
                "llamadas": 114,
                "ms_prom": 62,
            },
        ]
        self.trabajos_data = {
            "resumen_estados": [
                {
                    "estado": "COMPLETADO_ERROR",
                    "trabajos": 13,
                    "documentos": 637,
                    "errores": 22,
                    "ultimo": "2026-12-14T09:14:23-05:00",
                }
            ],
            "errores_por_tipo": [
                {"error_tipo": "RESPUESTA_INCOMPLETA", "casos": 20},
                {"error_tipo": "ERROR_TECNICO", "casos": 2},
            ],
            "trabajos_recientes_error": [
                {
                    "trabajo_id": 681,
                    "correlation_id": "sc-9a3f21",
                    "aplicacion_origen": "syner-check",
                    "total": 50,
                    "errores": 4,
                    "duracion_s": 38,
                    "solicitado": "2026-12-14T09:14:23-05:00",
                }
            ],
        }
        self.backlog_data = {
            "actual": [
                {
                    "tipo": "U",
                    "pendientes": 4326,
                    "mas_antiguo": "2026-06-11T12:47:46-05:00",
                    "dias_max": 186,
                }
            ],
            "tendencia": [
                {"dia": "2026-12-08", "pendientes": 4410},
                {"dia": "2026-12-14", "pendientes": 4433},
            ],
            "no_enviados_docs": 730,
            "no_enviados_importe": 1072457.85,
        }
        self.envios_data = {
            "por_sucursal": [
                {
                    "sucursal": "104",
                    "no_enviados": 1257,
                    "documentos": 730,
                    "importe": 1072457.85,
                }
            ],
            "serie_diaria": [
                {
                    "dia": "2026-12-09",
                    "sucursal": "104",
                    "no_enviados": 5,
                    "documentos": 3,
                    "importe": 4120.50,
                }
            ],
        }
        self.firmas_data = {
            "total_eventos": 547120,
            "items": [
                {
                    "firma_hash": "A" * 64,
                    "firma": "No valid instance could be evaluated",
                    "tipo": "GraphQL",
                    "eventos": 427423,
                    "primera": "2026-12-07T00:01:12-05:00",
                    "ultima": "2026-12-14T04:10:00-05:00",
                },
                {
                    "firma_hash": "B" * 64,
                    "firma": "Timeout",
                    "tipo": "HTTP",
                    "eventos": 10,
                    "primera": "2026-12-07T00:01:12-05:00",
                    "ultima": "2026-12-14T04:10:00-05:00",
                },
            ],
        }
        self.envios_detalle_data = [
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
        self.firma_detalle_data = {
            "por_dia": [
                {
                    "dia": "2026-12-13",
                    "firma": "A product with '##' already exists",
                    "tipo": "QR",
                    "eventos": 50,
                    "primera": "2026-12-13T10:00:00-05:00",
                    "ultima": "2026-12-13T18:00:00-05:00",
                },
                {
                    "dia": "2026-12-14",
                    "firma": "A product with '##' already exists",
                    "tipo": "QR",
                    "eventos": 30,
                    "primera": "2026-12-14T09:00:00-05:00",
                    "ultima": "2026-12-14T12:00:00-05:00",
                },
            ],
            "articulos": [
                {
                    "pu_articulo": "ART-001",
                    "eventos": 60,
                    "primera": "2026-12-13T10:00:00-05:00",
                    "ultima": "2026-12-14T11:00:00-05:00",
                }
            ],
        }
        self.backlog_detalle_data = {
            "total": 4347,
            "por_parametro": [
                {
                    "parametro": "Categoria",
                    "eventos": 434,
                    "articulos": 420,
                    "primero": "2026-06-11T12:47:46-05:00",
                    "ultimo": "2026-12-14T09:47:27-05:00",
                }
            ],
            "items": [
                {
                    "id": 557403,
                    "sec": 557403,
                    "tipo": "U",
                    "fecha": "2026-06-11T12:47:46-05:00",
                    "llave": "LG083001",
                    "parametro": "Codigo_SKU",
                    "valor": "LG083001",
                }
            ],
        }
        self.alertas_data = {
            "resumen_mttr": {"episodios_resueltos": 14, "mttr_prom_min": 27},
            "items": [
                {
                    "id": 41,
                    "clave": "pos_backlog",
                    "proceso": "POS",
                    "severidad": "media",
                    "valor_actual": "4.433 pend. · 186 días",
                    "umbral_texto": "> 200 pendientes o > 7 días",
                    "mensaje": "POS: 4.433 eventos pendientes en EventoD.",
                    "accion_sugerida": "Verificar tendencia diaria.",
                    "ruta_ui": "#/observabilidad/pos",
                    "primera": "2026-12-14T11:30:00-05:00",
                    "ultima": "2026-12-14T11:35:00-05:00",
                    "resuelta_en": None,
                    "mttr_min": None,
                    "veces": 2,
                    "estado": "abierta",
                }
            ],
        }
        self.libros_data = {
            "ple": [
                {
                    "tipo": "VENTAS",
                    "estado": "OK",
                    "ejecuciones": 250,
                    "seg_prom": 12,
                    "ultimo": "2026-12-14T06:00:00-05:00",
                },
                {
                    "tipo": "COMPRAS",
                    "estado": "ERROR",
                    "ejecuciones": 20,
                    "seg_prom": None,
                    "ultimo": "2026-12-13T06:00:00-05:00",
                },
            ],
            "sire": [
                {
                    "id_carga": 77,
                    "tipo": "RVIE",
                    "periodo": "202507",
                    "estado": "Procesando",
                    "procesados": 100,
                    "con_errores": 2,
                    "fecha_carga": "2026-12-01T08:00:00-05:00",
                    "mensaje": "En proceso",
                }
            ],
        }
        self.almacen_data = {
            "lotes": [
                {
                    "estado": "REGISTRADO",
                    "lotes": 120,
                    "venc_pre2000": 3,
                    "venc_lejanos": 1,
                    "venc_nulos": 2,
                }
            ],
            "lotes_dia": "2026-12-14",
            "logins": [
                {"dia": "2026-12-13", "intentos": 40, "fallos": 3},
                {"dia": "2026-12-14", "intentos": 80, "fallos": 20},
            ],
        }

    def etl_version(self) -> int:
        return 1842

    def resumen(self):
        return self.resumen_data

    def comparativa(self, dias=7):
        self.calls.append(("comparativa", dias))
        return self.comparativa_data

    def frescura(self):
        return self.frescura_data

    def serie_fe(self, desde, hasta):
        self.calls.append(("serie_fe", desde, hasta))
        return self.serie_actual if desde == "2026-12-08" else self.serie_previo

    def embudo_fe(self, desde, hasta):
        return self.embudo_data

    def incidencias_fe(self, desde, hasta, *, limit, orden):
        self.calls.append(("incidencias_fe", limit, orden))
        return self.incidencias_data

    def incidencia_fe_documentos(self, desde, hasta, *, firma_hash, limit):
        self.calls.append(
            ("incidencia_fe_documentos", desde, hasta, firma_hash, limit)
        )
        return self.incidencia_documentos_data

    def diagnostico_fe(self, desde, hasta):
        return self.diagnostico_data

    def uso_sunat(self, desde, hasta):
        return self.uso_data

    def trabajos_sunat(self, desde, hasta, *, limit):
        return self.trabajos_data

    def backlog_pos(self, desde, hasta):
        return self.backlog_data

    def backlog_pos_detalle(self, tipo, *, limit):
        self.calls.append(("backlog_pos_detalle", tipo, limit))
        return self.backlog_detalle_data

    def envios_pos(self, desde, hasta):
        return self.envios_data

    def envios_pos_detalle(self, desde, hasta, sucursal, *, limit):
        self.calls.append(
            ("envios_pos_detalle", desde, hasta, sucursal, limit)
        )
        return self.envios_detalle_data[:limit]

    def firmas_pos(self, desde, hasta, *, limit):
        return self.firmas_data

    def firma_pos_detalle(self, desde, hasta, firma_hash):
        self.calls.append(
            ("firma_pos_detalle", desde, hasta, firma_hash)
        )
        return self.firma_detalle_data

    def alertas(self, estado, *, limit):
        self.calls.append(("alertas", estado, limit))
        return self.alertas_data

    def libros(self, desde, hasta):
        self.calls.append(("libros", desde, hasta))
        return self.libros_data

    def almacen(self, desde, hasta):
        self.calls.append(("almacen", desde, hasta))
        return self.almacen_data


def test_resumen_arma_semaforo_y_deltas():
    reader = FakeReader()
    datos = casos.obtener_resumen(reader)
    assert datos["estado_global"] == "atencion"
    assert datos["fe"]["delta_ejecuciones_pct"] == 4.46
    assert datos["sunat"]["delta_pct_429_pp"] == 2.16
    assert datos["pos"]["delta_pendientes_7d"] == 13
    assert datos["fe"]["importe_riesgo"] == 354861.72
    assert datos["alertas"] == {"abiertas": 2, "critica": 0, "alta": 1, "media": 1}
    assert datos["fuentes_degradadas"] == 1


def test_frescura_recalcula_estado_y_motivo_en_dominio():
    datos = casos.obtener_frescura(FakeReader())
    fuente = datos["fuentes"][0]
    assert fuente["estado"] == "atrasado"
    assert fuente["motivo"] == "origen_sin_actividad"
    assert fuente["etl_estado"] == "OK"


def test_frescura_marca_mart_estancado_como_etl_error():
    reader = FakeReader()
    reader.frescura_data[0]["actualizado"] = "2026-12-14T10:00:00-05:00"
    datos = casos.obtener_frescura(
        reader,
        ahora=datetime(2026, 12, 14, 11, 0, tzinfo=LIMA_TZ),
        stale_min=15,
    )
    fuente = datos["fuentes"][0]
    assert fuente["estado"] == "atrasado"
    assert fuente["motivo"] == "etl_error"
    assert fuente["mart_estancado"] is True
    assert fuente["mart_lag_min"] == 60


def test_frescura_con_mart_fresco_conserva_el_motivo_de_origen():
    reader = FakeReader()
    reader.frescura_data[0]["actualizado"] = "2026-12-14T10:59:00-05:00"
    datos = casos.obtener_frescura(
        reader,
        ahora=datetime(2026, 12, 14, 11, 0, tzinfo=LIMA_TZ),
        stale_min=15,
    )
    fuente = datos["fuentes"][0]
    assert fuente["mart_estancado"] is False
    assert fuente["motivo"] == "origen_sin_actividad"


def test_serie_fe_incluye_percentiles_y_comparativa():
    datos = casos.serie_fe(FakeReader(), date(2026, 12, 8), date(2026, 12, 14))
    punto = datos["puntos"][0]
    assert punto["ms_p50"] == 1740
    assert punto["ms_p95"] == 5120
    assert datos["comparativa"]["errores_delta"] == -2
    assert datos["comparativa"]["ejecuciones_delta_pct"] == 8.78
    assert datos["comparativa"]["ms_p95_delta_pct"] == -1.54


def test_embudo_fe_calcula_tasa_e_importe_en_riesgo():
    datos = casos.embudo_fe(FakeReader(), date(2026, 12, 8), date(2026, 12, 14))
    assert datos["total"] == 5204
    assert datos["importe_riesgo"] == 28410.20
    assert datos["tasa_aceptacion_pct"] == 99.94
    assert datos["segmentos"][0]["pct"] == 96.48


def test_incidencias_fe_ordena_por_importe_y_calcula_pct_sobre_total():
    reader = FakeReader()
    datos = casos.incidencias_fe(
        reader, date(2026, 12, 8), date(2026, 12, 14), limit=1, orden="importe"
    )
    assert datos["truncado"] is True
    assert len(datos["items"]) == 1
    assert datos["orden"] == "importe"
    assert datos["importe_total_riesgo"] == 354861.72
    assert datos["items"][0]["firma_hash"] == "A" * 64
    assert datos["items"][0]["pct_importe"] == 97.64
    assert ("incidencias_fe", 2, "importe") in reader.calls


def test_documentos_incidencia_fe_expone_comprobantes_y_trunca():
    reader = FakeReader()
    datos = casos.documentos_incidencia_fe(
        reader,
        date(2026, 12, 8),
        date(2026, 12, 14),
        firma_hash="A" * 64,
        limit=1,
    )
    assert datos["firma_hash"] == "A" * 64
    assert datos["truncado"] is True
    assert len(datos["items"]) == 1
    assert datos["items"][0] == {
        "comprobante": "B970-00026239",
        "tipo": "03",
        "codigo": "2017",
        "dia": "2026-12-14",
        "importe": 153.5,
    }
    assert (
        "incidencia_fe_documentos",
        "2026-12-08",
        "2026-12-14",
        "A" * 64,
        2,
    ) in reader.calls

    completos = casos.documentos_incidencia_fe(
        reader,
        date(2026, 12, 8),
        date(2026, 12, 14),
        firma_hash="A" * 64,
        limit=2,
    )
    assert completos["truncado"] is False
    assert len(completos["items"]) == 2


def test_diagnostico_fe_expone_errrores_bloqueos_y_reenvios():
    datos = casos.diagnostico_fe(
        FakeReader(), date(2026, 12, 8), date(2026, 12, 14)
    )
    assert datos["errores_generador"][0]["error_procedimiento"] == "SPPUFE_UBL21"
    assert datos["bloqueos"]["zombis_historicos"][0]["documento"] == "110-00063776"
    assert datos["reenvios"]["pct_revision"] == 2.08


def test_uso_sunat_calcula_sondeos_429_y_recomendacion():
    datos = casos.uso_sunat(FakeReader(), date(2026, 12, 8), date(2026, 12, 14))
    assert datos["total"] == 6606
    assert datos["pct_429"] == 9.76
    assert datos["pct_sondeo"] == 98.27
    assert datos["razon_sondeo_validacion"] == 56.9
    assert datos["recomendacion"] is not None


def test_trabajos_sunat_porcentajes_por_estado_y_error_tipo():
    datos = casos.trabajos_sunat(
        FakeReader(), date(2026, 12, 8), date(2026, 12, 14), limit=5
    )
    assert datos["resumen_estados"][0]["pct_error"] == 3.45
    assert datos["errores_por_tipo"][0]["pct"] == 90.91


def test_backlog_pos_calcula_delta_y_tendencia():
    datos = casos.backlog_pos(
        FakeReader(), date(2026, 12, 8), date(2026, 12, 14)
    )
    assert datos["delta_periodo"] == 23
    assert datos["actual"][0]["dias_max"] == 186
    assert datos["no_enviados_importe"] == 1072457.85


def test_detalle_backlog_pos_expone_campos_y_eventos():
    reader = FakeReader()
    datos = casos.detalle_backlog_pos(reader, tipo="U", limit=1)
    assert datos["tipo"] == "U"
    assert datos["total"] == 4347
    assert datos["truncado"] is True
    assert datos["por_parametro"][0]["parametro"] == "Categoria"
    assert datos["por_parametro"][0]["articulos"] == 420
    assert datos["items"][0]["llave"] == "LG083001"
    assert datos["items"][0]["parametro"] == "Codigo_SKU"
    assert ("backlog_pos_detalle", "U", 1) in reader.calls

    reader.backlog_detalle_data = {**reader.backlog_detalle_data, "total": 1}
    completo = casos.detalle_backlog_pos(reader, tipo="U", limit=1)
    assert completo["truncado"] is False


def test_envios_pos_agrega_por_sucursal():
    datos = casos.envios_pos(
        FakeReader(), date(2026, 12, 8), date(2026, 12, 14)
    )
    assert datos["total_lineas"] == 1257
    assert datos["total_documentos"] == 730
    assert datos["por_sucursal"][0]["pct_docs"] == 100.0


def test_envios_pos_detalle_expone_items_y_truncado():
    reader = FakeReader()
    datos = casos.envios_pos_detalle(
        reader, date(2026, 12, 10), date(2026, 12, 16), "104", limit=1
    )
    assert datos["truncado"] is True
    assert len(datos["items"]) == 1
    assert datos["items"][0] == {
        "dia": "2026-12-15",
        "sucursal": "104",
        "serie_numero": "BS12-00000293",
        "importe": 1707.0,
    }
    assert (
        "envios_pos_detalle",
        "2026-12-10",
        "2026-12-16",
        "104",
        2,
    ) in reader.calls

    completos = casos.envios_pos_detalle(
        reader, date(2026, 12, 10), date(2026, 12, 16), "104", limit=2
    )
    assert completos["truncado"] is False
    assert len(completos["items"]) == 2


def test_firmas_pos_marca_ruido_conocido_y_truncamiento():
    datos = casos.firmas_pos(
        FakeReader(), date(2026, 12, 8), date(2026, 12, 14), limit=1
    )
    assert datos["truncado"] is True
    assert len(datos["items"]) == 1
    assert datos["items"][0]["ruido_conocido"] is True
    assert datos["items"][0]["firma_hash"] == "A" * 64
    assert datos["items"][0]["pct"] == 78.12


def test_detalle_firma_pos_resume_dias_y_articulos():
    reader = FakeReader()
    datos = casos.detalle_firma_pos(
        reader,
        date(2026, 12, 8),
        date(2026, 12, 14),
        firma_hash="B" * 64,
    )
    assert datos["eventos"] == 80
    assert datos["dias_activos"] == 2
    assert datos["promedio_diario"] == 40.0
    assert datos["firma"] == "A product with '##' already exists"
    assert datos["tipo"] == "QR"
    assert datos["primera"] == "2026-12-13T10:00:00-05:00"
    assert datos["ultima"] == "2026-12-14T12:00:00-05:00"
    assert datos["por_dia"][0]["eventos"] == 50
    assert datos["articulos"][0]["pu_articulo"] == "ART-001"
    assert ("firma_pos_detalle", "2026-12-08", "2026-12-14", "B" * 64) in reader.calls


def test_alertas_mapea_runbook_y_mttr():
    datos = casos.listar_alertas(FakeReader(), estado="abierta", limit=50)
    assert datos["resumen_mttr"] == {
        "episodios_resueltos": 14,
        "mttr_prom_min": 27,
    }
    item = datos["items"][0]
    assert item["umbral"] == "> 200 pendientes o > 7 días"
    assert item["accion_sugerida"] == "Verificar tendencia diaria."
    assert item["mttr_min"] is None


def test_libros_mapea_ple_sire_y_antiguedad():
    datos = casos.libros(
        FakeReader(),
        date(2026, 12, 8),
        date(2026, 12, 14),
        ahora=datetime(2026, 12, 14, 12, 0, tzinfo=LIMA_TZ),
    )
    assert datos["ple"][0]["ejecuciones"] == 250
    assert datos["ple"][1]["estado"] == "ERROR"
    carga = datos["sire"][0]
    assert carga["id_carga"] == 77
    assert carga["estancada"] is True
    assert carga["dias_estancada"] == 13


def test_almacen_marca_pico_de_logins_fallidos():
    datos = casos.almacen(
        FakeReader(), date(2026, 12, 8), date(2026, 12, 14)
    )
    assert datos["lotes"][0]["venc_pre2000"] == 3
    assert datos["lotes_dia"] == "2026-12-14"
    assert [fila["pico"] for fila in datos["logins"]] == [False, True]
    assert "antigüedad exacta" in datos["nota"]


def test_uso_sunat_reconoce_validar_lote_en_razon_sondeo():
    reader = FakeReader()
    reader.uso_data = [
        {
            "ruta": "/api/v1/trabajos/estado.php",
            "metodo": "GET",
            "codigo": 200,
            "llamadas": 1698,
            "ms_suma": 20376,
            "con_ms": 1698,
        },
        {
            "ruta": "/api/v1/trabajos/estado.php",
            "metodo": "GET",
            "codigo": 429,
            "llamadas": 259,
            "ms_suma": 2331,
            "con_ms": 259,
        },
        {
            "ruta": "/api/v1/comprobantes/validar-lote.php",
            "metodo": "POST",
            "codigo": 202,
            "llamadas": 41,
            "ms_suma": 2542,
            "con_ms": 41,
        },
    ]
    datos = casos.uso_sunat(reader, date(2026, 12, 9), date(2026, 12, 15))
    assert datos["razon_sondeo_validacion"] == 47.7


def test_alertas_abiertas_ordena_por_severidad_y_normaliza_ruta_sire():
    reader = FakeReader()
    reader.alertas_data["items"] = [
        {
            "id": 1,
            "clave": "pos_backlog",
            "proceso": "POS",
            "severidad": "media",
            "valor_actual": "4455",
            "umbral_texto": "> 200",
            "mensaje": "POS",
            "accion_sugerida": "Revisar POS.",
            "ruta_ui": "#/observabilidad/pos",
            "primera": "2026-12-14T17:16:00-05:00",
            "ultima": "2026-12-15T10:35:00-05:00",
            "resuelta_en": None,
            "mttr_min": None,
            "veces": 6,
            "estado": "abierta",
        },
        {
            "id": 2,
            "clave": "sire_estancada",
            "proceso": "Libros",
            "severidad": "alta",
            "valor_actual": "6 cargas",
            "umbral_texto": "> 24 h",
            "mensaje": "SIRE",
            "accion_sugerida": "Validar con contabilidad.",
            "ruta_ui": "#/observabilidad",
            "primera": "2026-12-14T17:16:00-05:00",
            "ultima": "2026-12-15T10:35:00-05:00",
            "resuelta_en": None,
            "mttr_min": None,
            "veces": 6,
            "estado": "abierta",
        },
    ]
    datos = casos.listar_alertas(reader, estado="abierta", limit=20)
    assert [i["clave"] for i in datos["items"]] == [
        "sire_estancada",
        "pos_backlog",
    ]
    assert datos["items"][0]["ruta_ui"] == "#/observabilidad/libros"
