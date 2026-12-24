"""Adaptador SQL del mart de Observabilidad (``PU_Observabilidad.obs``).

Único lugar del módulo con SQL. Todas las consultas son ``SELECT``
parametrizadas (``?``): el login web del mart solo tiene ``SELECT`` sobre el
esquema ``obs`` y ``DENY EXECUTE``. El orden por columna se resuelve con un
mapa cerrado; nunca se interpola entrada del usuario.

Normaliza los tipos de pyodbc a JSON: ``Decimal -> float``, ``date ->
YYYY-MM-DD`` y ``datetime`` (guardado en hora de Perú) -> ISO 8601 con offset
``-05:00``.
"""

from __future__ import annotations

from contextlib import AbstractContextManager
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Callable

from src.domain.errors import UpstreamError
from src.domain.pos_logs import LIMA_TZ

# El orden se selecciona por mapa cerrado; NUNCA se interpola input del usuario.
_ORDEN_INCIDENCIA_SQL = {
    "importe": "SUM(importe) DESC, SUM(casos) DESC",
    "casos": "SUM(casos) DESC, SUM(importe) DESC",
}

ConnectionFactory = Callable[[], AbstractContextManager[Any]]

_RESUMEN_COLUMNS = (
    "fe_ejecuciones",
    "fe_errores",
    "fe_omitidos",
    "fe_en_proceso",
    "fe_ms_prom",
    "fe_ms_max",
    "fe_ultimo",
    "fe_bloqueos_activos",
    "fe_zombis_historicos",
    "fe_incidencias_activas",
    "fe_importe_riesgo",
    "sunat_llamadas",
    "sunat_pct_429",
    "sunat_trabajos_error",
    "sunat_pct_error_docs",
    "pos_pendientes",
    "pos_mas_antiguo_dias",
    "pos_no_enviados",
    "pos_no_enviados_docs",
    "pos_no_enviados_importe",
    "pos_sucursales_afectadas",
    "libros_ple_error",
    "libros_sire_estancadas",
    "worker_estado",
    "worker_min_sin_latido",
    "worker_diario_activo",
    "alertas_abiertas",
    "alertas_criticas",
    "alertas_altas",
    "alertas_medias",
    "fuentes_degradadas",
    "etl_version",
)


def _default_connection_factory() -> AbstractContextManager[Any]:
    """Conexión real al mart, resuelta por llamada (env puede cambiar)."""
    from syner_check.config import get_obs_db_config, get_obs_password
    from syner_check.db_pool import pooled_connection

    return pooled_connection(get_obs_db_config(), get_obs_password())


def _normalize(value: Any) -> Any:
    if isinstance(value, datetime):
        moment = value if value.tzinfo is not None else value.replace(tzinfo=LIMA_TZ)
        return moment.astimezone(LIMA_TZ).isoformat(timespec="seconds")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


class ObservabilidadSqlAdapter:
    """Implementación de ``MetricReader`` sobre las vistas del mart."""

    def __init__(self, connection_factory: ConnectionFactory | None = None) -> None:
        self._connection_factory = connection_factory or _default_connection_factory

    # --- infraestructura ----------------------------------------------------
    def _fetch(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        try:
            with self._connection_factory() as connection:
                cursor = connection.cursor()
                cursor.execute(sql, *params)
                columns = [col[0] for col in cursor.description]
                return [
                    {name: _normalize(value) for name, value in zip(columns, row)}
                    for row in cursor.fetchall()
                ]
        except Exception as exc:  # noqa: BLE001 - se traduce a error de dominio
            # Se conserva la causa raíz en el mensaje interno (solo va a logs):
            # sin ella, en producción no se distingue timeout de permisos o SQL
            # inválido. ``public_message`` sigue oculto al cliente.
            detalle = f"{type(exc).__name__}: {str(exc)[:200]}".strip()
            raise UpstreamError(
                f"Mart query failed: {detalle}",
                code="obs_mart",
                public_message="Mart no disponible.",
            ) from exc

    def _fetch_one(
        self, sql: str, params: tuple[Any, ...] = ()
    ) -> dict[str, Any]:
        rows = self._fetch(sql, params)
        return rows[0] if rows else {}

    def _scalar(self, sql: str, params: tuple[Any, ...] = ()) -> Any:
        row = self._fetch_one(sql, params)
        return next(iter(row.values()), None) if row else None

    # --- metadatos ----------------------------------------------------------
    def etl_version(self) -> int:
        value = self._scalar(
            "SELECT ISNULL(MAX(id), 0) AS v FROM obs.etl_ejecucion WHERE estado = 'OK'"
        )
        return int(value or 0)

    def resumen(self) -> dict[str, Any]:
        columns = ", ".join(_RESUMEN_COLUMNS)
        return self._fetch_one(f"SELECT {columns} FROM obs.vw_resumen")

    def comparativa(self, dias: int = 7) -> dict[str, Any]:
        hoy = datetime.now(LIMA_TZ).date()
        actual_desde = hoy - timedelta(days=dias - 1)
        prev_hasta = actual_desde - timedelta(days=1)
        prev_desde = prev_hasta - timedelta(days=dias - 1)

        fe_sql = (
            "SELECT ISNULL(SUM(ejecuciones), 0) AS v "
            "FROM obs.fe_ejecucion_dia WHERE dia BETWEEN ? AND ?"
        )
        sunat_sql = (
            "SELECT ISNULL(SUM(llamadas), 0) AS llamadas, "
            "ISNULL(SUM(CASE WHEN codigo = 429 THEN llamadas ELSE 0 END), 0) AS limitadas "
            "FROM obs.sunat_uso_dia WHERE dia BETWEEN ? AND ?"
        )
        # Último snapshot vs. el último anterior al corte. Sin `ISNULL(...)`
        # para que "sin dato" siga siendo NULL (y no 0) y sin el `MAX(dia)`
        # global en la rama previa, que anulaba la comparación.
        pos_sql = (
            "SELECT "
            "(SELECT SUM(pendientes) FROM obs.pos_evento_backlog "
            " WHERE dia = (SELECT MAX(dia) FROM obs.pos_evento_backlog)) AS actual, "
            "(SELECT SUM(pendientes) FROM obs.pos_evento_backlog "
            " WHERE dia = (SELECT MAX(dia) FROM obs.pos_evento_backlog "
            " WHERE dia <= ?)) AS previo"
        )

        fe_actual = self._scalar(
            fe_sql, (actual_desde.isoformat(), hoy.isoformat())
        )
        fe_previo = self._scalar(
            fe_sql, (prev_desde.isoformat(), prev_hasta.isoformat())
        )
        sunat_actual = self._fetch_one(
            sunat_sql, (actual_desde.isoformat(), hoy.isoformat())
        )
        sunat_previo = self._fetch_one(
            sunat_sql, (prev_desde.isoformat(), prev_hasta.isoformat())
        )
        pos = self._fetch_one(pos_sql, (prev_hasta.isoformat(),))
        pos_actual = pos.get("actual")
        pos_previo = pos.get("previo")

        return {
            "fe_ejecuciones_actual": int(fe_actual or 0),
            "fe_ejecuciones_previo": int(fe_previo or 0),
            "sunat_llamadas_actual": int(sunat_actual.get("llamadas") or 0),
            "sunat_429_actual": int(sunat_actual.get("limitadas") or 0),
            "sunat_llamadas_previo": int(sunat_previo.get("llamadas") or 0),
            "sunat_429_previo": int(sunat_previo.get("limitadas") or 0),
            "pos_pendientes_actual": None if pos_actual is None else int(pos_actual),
            "pos_pendientes_previo": None if pos_previo is None else int(pos_previo),
        }

    def frescura(self) -> list[dict[str, Any]]:
        return self._fetch(
            "SELECT fuente, proceso_etl, ultimo, lag_min, umbral_min, estado, "
            "etl_estado, etl_ultimo_ok, actualizado, motivo FROM obs.vw_frescura "
            "ORDER BY fuente"
        )

    # --- FE / Carvajal -------------------------------------------------------
    def serie_fe(self, desde: str, hasta: str) -> list[dict[str, Any]]:
        return self._fetch(
            """
            SELECT f.dia,
                   SUM(f.ejecuciones) AS ejecuciones,
                   SUM(CASE WHEN f.estado = 'ERROR' THEN f.ejecuciones ELSE 0 END) AS errores,
                   SUM(CASE WHEN f.estado = 'OMITIDO_VALIDACION'
                            THEN f.ejecuciones ELSE 0 END) AS omitidos,
                   CAST(SUM(f.ms_suma) / NULLIF(SUM(f.con_duracion), 0) AS int) AS ms_prom,
                   MAX(l.ms_p50) AS ms_p50,
                   MAX(l.ms_p95) AS ms_p95,
                   MAX(f.ms_max) AS ms_max
            FROM obs.fe_ejecucion_dia f
            LEFT JOIN obs.fe_latencia_dia l ON l.dia = f.dia
            WHERE f.dia BETWEEN ? AND ?
            GROUP BY f.dia
            ORDER BY f.dia
            """,
            (desde, hasta),
        )

    def embudo_fe(self, desde: str, hasta: str) -> list[dict[str, Any]]:
        return self._fetch(
            "SELECT estado, procesamiento, SUM(casos) AS casos, "
            "CAST(SUM(importe) AS decimal(18,2)) AS importe "
            "FROM obs.fe_portal_dia WHERE dia BETWEEN ? AND ? "
            "GROUP BY estado, procesamiento ORDER BY SUM(casos) DESC",
            (desde, hasta),
        )

    def incidencias_fe(
        self, desde: str, hasta: str, *, limit: int, orden: str
    ) -> dict[str, Any]:
        order_sql = _ORDEN_INCIDENCIA_SQL[orden]
        items = self._fetch(
            f"""
            SELECT TOP (?)
                   firma_hash,
                   MAX(firma) AS firma,
                   MAX(estado) AS estado,
                   MAX(procesamiento) AS procesamiento,
                   SUM(casos) AS casos,
                   CAST(SUM(importe) AS decimal(18,2)) AS importe,
                   MIN(dia) AS primera,
                   MAX(dia) AS ultima
            FROM obs.fe_incidencia
            WHERE dia BETWEEN ? AND ?
            GROUP BY firma_hash
            ORDER BY {order_sql}
            """,
            (limit, desde, hasta),
        )
        totales = self._fetch_one(
            "SELECT ISNULL(SUM(casos), 0) AS total_casos, "
            "ISNULL(CAST(SUM(importe) AS decimal(18,2)), 0) AS total_importe "
            "FROM obs.fe_incidencia WHERE dia BETWEEN ? AND ?",
            (desde, hasta),
        )
        return {
            "items": items,
            "total_casos": int(totales.get("total_casos") or 0),
            "total_importe": float(totales.get("total_importe") or 0),
        }

    def incidencia_fe_documentos(
        self, desde: str, hasta: str, *, firma_hash: str, limit: int
    ) -> list[dict[str, Any]]:
        """Comprobantes individuales de una firma de incidencia en la ventana."""
        return self._fetch(
            """
            SELECT TOP (?)
                   comprobante,
                   tipo,
                   codigo,
                   dia,
                   CAST(importe AS decimal(18,2)) AS importe
            FROM obs.fe_incidencia_doc
            WHERE firma_hash = ? AND dia BETWEEN ? AND ?
            ORDER BY dia DESC, importe DESC, comprobante
            """,
            (limit, firma_hash, desde, hasta),
        )

    def diagnostico_fe(self, desde: str, hasta: str) -> dict[str, Any]:
        errores = self._fetch(
            """
            SELECT TOP (20) error_numero, error_procedimiento, etapa, sucursal,
                   SUM(casos) AS casos, MAX(ultimo) AS ultimo
            FROM obs.fe_error_dia
            WHERE dia BETWEEN ? AND ?
            GROUP BY error_numero, error_procedimiento, etapa, sucursal
            ORDER BY SUM(casos) DESC
            """,
            (desde, hasta),
        )
        bloqueos = self._fetch(
            """
            SELECT TOP (50) log_id, id_venta, documento, sucursal, etapa,
                   fecha_inicio, min_en_proceso, es_zombi
            FROM obs.fe_bloqueo_activo
            ORDER BY es_zombi ASC, fecha_inicio ASC
            """
        )
        recientes = [
            {k: v for k, v in fila.items() if k != "es_zombi"}
            for fila in bloqueos
            if not int(fila.get("es_zombi") or 0)
        ]
        zombis = [
            {k: v for k, v in fila.items() if k != "es_zombi"}
            for fila in bloqueos
            if int(fila.get("es_zombi") or 0)
        ]
        reenvios = self._fetch_one(
            """
            SELECT ISNULL(SUM(casos), 0) AS total,
                   ISNULL(SUM(CASE WHEN estado IN ('FINALIZADO_OK', 'OK')
                                   THEN casos ELSE 0 END), 0) AS ok,
                   ISNULL(SUM(CASE WHEN estado NOT IN ('FINALIZADO_OK', 'OK')
                                   THEN casos ELSE 0 END), 0) AS revision_manual,
                   CAST(SUM(CAST(seg_prom AS bigint) * casos)
                        / NULLIF(SUM(CASE WHEN seg_prom IS NOT NULL
                                          THEN casos ELSE 0 END), 0)
                        AS int) AS seg_prom
            FROM obs.fe_reenvio_dia
            WHERE dia BETWEEN ? AND ?
            """,
            (desde, hasta),
        )
        return {
            "errores_generador": errores,
            "bloqueos": {"recientes": recientes, "zombis_historicos": zombis},
            "reenvios": reenvios,
        }

    # --- SUNAT ---------------------------------------------------------------
    def uso_sunat(self, desde: str, hasta: str) -> list[dict[str, Any]]:
        return self._fetch(
            """
            SELECT ruta, metodo, codigo, SUM(llamadas) AS llamadas,
                   CAST(SUM(ms_suma) / NULLIF(SUM(con_duracion), 0) AS int) AS ms_prom
            FROM obs.sunat_uso_dia
            WHERE dia BETWEEN ? AND ?
            GROUP BY ruta, metodo, codigo
            ORDER BY SUM(llamadas) DESC
            """,
            (desde, hasta),
        )

    def trabajos_sunat(
        self, desde: str, hasta: str, *, limit: int
    ) -> dict[str, Any]:
        resumen = self._fetch(
            """
            SELECT estado, COUNT(*) AS trabajos,
                   ISNULL(SUM(CAST(ISNULL(total, 0) AS bigint)), 0) AS documentos,
                   ISNULL(SUM(CAST(ISNULL(errores, 0) AS bigint)), 0) AS errores,
                   MAX(ISNULL(fin, solicitado)) AS ultimo
            FROM obs.sunat_trabajo
            WHERE solicitado >= ? AND solicitado < DATEADD(DAY, 1, ?)
            GROUP BY estado
            ORDER BY COUNT(*) DESC
            """,
            (desde, hasta),
        )
        errores_por_tipo = self._fetch(
            "SELECT error_tipo, SUM(casos) AS casos FROM obs.sunat_error_dia "
            "WHERE dia BETWEEN ? AND ? GROUP BY error_tipo "
            "ORDER BY SUM(casos) DESC",
            (desde, hasta),
        )
        recientes = self._fetch(
            """
            SELECT TOP (?) trabajo_id, correlation_id, aplicacion_origen, total,
                   errores,
                   CASE WHEN inicio IS NOT NULL AND fin IS NOT NULL
                        THEN DATEDIFF(SECOND, inicio, fin) END AS duracion_s,
                   solicitado
            FROM obs.sunat_trabajo
            WHERE estado = 'COMPLETADO_ERROR'
              AND solicitado >= ? AND solicitado < DATEADD(DAY, 1, ?)
            ORDER BY solicitado DESC
            """,
            (limit, desde, hasta),
        )
        return {
            "resumen_estados": resumen,
            "errores_por_tipo": errores_por_tipo,
            "trabajos_recientes_error": recientes,
        }

    # --- POS / Integración ---------------------------------------------------
    def backlog_pos(self, desde: str, hasta: str) -> dict[str, Any]:
        actual = self._fetch(
            """
            SELECT tipo, pendientes, mas_antiguo, dias_max
            FROM obs.pos_evento_backlog
            WHERE dia = (SELECT MAX(dia) FROM obs.pos_evento_backlog)
            ORDER BY ISNULL(dias_max, 0) DESC, pendientes DESC
            """
        )
        tendencia = self._fetch(
            "SELECT dia, SUM(pendientes) AS pendientes "
            "FROM obs.pos_evento_backlog WHERE dia BETWEEN ? AND ? "
            "GROUP BY dia ORDER BY dia",
            (desde, hasta),
        )
        no_enviados = self._fetch_one(
            "SELECT ISNULL(SUM(documentos), 0) AS no_enviados_docs, "
            "ISNULL(CAST(SUM(importe) AS decimal(18,2)), 0) AS no_enviados_importe "
            "FROM obs.pos_envio_dia WHERE dia BETWEEN ? AND ?",
            (desde, hasta),
        )
        return {
            "actual": actual,
            "tendencia": tendencia,
            "no_enviados_docs": int(no_enviados.get("no_enviados_docs") or 0),
            "no_enviados_importe": float(
                no_enviados.get("no_enviados_importe") or 0
            ),
        }

    def backlog_pos_detalle(
        self, tipo: str, *, limit: int
    ) -> dict[str, Any]:
        por_parametro = self._fetch(
            """
            SELECT parametro,
                   COUNT(*) AS eventos,
                   COUNT(DISTINCT llave) AS articulos,
                   MIN(fecha_hora_s) AS primero,
                   MAX(fecha_hora_s) AS ultimo
            FROM obs.pos_evento_pendiente
            WHERE tipo = ?
            GROUP BY parametro
            ORDER BY COUNT(*) DESC, parametro
            """,
            (tipo,),
        )
        total = self._scalar(
            "SELECT COUNT(*) AS v FROM obs.pos_evento_pendiente WHERE tipo = ?",
            (tipo,),
        )
        items = self._fetch(
            """
            SELECT TOP (?)
                   id,
                   sec,
                   tipo,
                   fecha_hora_s AS fecha,
                   llave,
                   parametro,
                   valor
            FROM obs.pos_evento_pendiente
            WHERE tipo = ?
            ORDER BY CASE WHEN fecha_hora_s IS NULL THEN 1 ELSE 0 END,
                     fecha_hora_s ASC, sec ASC
            """,
            (limit, tipo),
        )
        return {
            "por_parametro": por_parametro,
            "items": items,
            "total": int(total or 0),
        }

    def envios_pos(self, desde: str, hasta: str) -> dict[str, Any]:
        por_sucursal = self._fetch(
            """
            SELECT sucursal, SUM(no_enviados) AS no_enviados,
                   SUM(documentos) AS documentos,
                   CAST(SUM(importe) AS decimal(18,2)) AS importe
            FROM obs.pos_envio_dia
            WHERE dia BETWEEN ? AND ?
            GROUP BY sucursal
            ORDER BY SUM(importe) DESC, SUM(no_enviados) DESC
            """,
            (desde, hasta),
        )
        serie = self._fetch(
            """
            SELECT dia, sucursal, no_enviados, documentos,
                   CAST(importe AS decimal(18,2)) AS importe
            FROM obs.pos_envio_dia
            WHERE dia BETWEEN ? AND ?
            ORDER BY dia, sucursal
            """,
            (desde, hasta),
        )
        return {"por_sucursal": por_sucursal, "serie_diaria": serie}

    def envios_pos_detalle(
        self, desde: str, hasta: str, sucursal: str, *, limit: int
    ) -> list[dict[str, Any]]:
        """Detalle de comprobantes pendientes por sucursal y rango.

        Lee ``obs.pos_envio_doc`` (mart), nunca el linked server en el request.
        """
        return self._fetch(
            """
            SELECT TOP (?)
                   dia,
                   sucursal,
                   serie_numero AS SerieNumero,
                   CAST(importe AS decimal(18,2)) AS importe
            FROM obs.pos_envio_doc
            WHERE sucursal = ? AND dia BETWEEN ? AND ?
            ORDER BY dia DESC, serie_numero
            """,
            (limit, sucursal, desde, hasta),
        )

    def firmas_pos(
        self, desde: str, hasta: str, *, limit: int
    ) -> dict[str, Any]:
        items = self._fetch(
            """
            SELECT TOP (?)
                   firma_hash,
                   MAX(firma) AS firma,
                   MAX(tipo) AS tipo,
                   SUM(eventos) AS eventos,
                   MIN(primera) AS primera,
                   MAX(ultima) AS ultima
            FROM obs.pos_firma
            WHERE dia BETWEEN ? AND ?
            GROUP BY firma_hash
            ORDER BY SUM(eventos) DESC
            """,
            (limit, desde, hasta),
        )
        total = self._scalar(
            "SELECT ISNULL(SUM(eventos), 0) AS v FROM obs.pos_firma "
            "WHERE dia BETWEEN ? AND ?",
            (desde, hasta),
        )
        return {"items": items, "total_eventos": int(total or 0)}

    def firma_pos_detalle(
        self, desde: str, hasta: str, firma_hash: str
    ) -> dict[str, Any]:
        por_dia = self._fetch(
            """
            SELECT dia, firma, tipo, eventos, primera, ultima
            FROM obs.pos_firma
            WHERE firma_hash = ? AND dia BETWEEN ? AND ?
            ORDER BY dia
            """,
            (firma_hash, desde, hasta),
        )
        articulos = self._fetch(
            """
            SELECT TOP (10)
                   pu_articulo,
                   SUM(eventos) AS eventos,
                   MIN(primera) AS primera,
                   MAX(ultima) AS ultima
            FROM obs.pos_firma_articulo
            WHERE firma_hash = ? AND dia BETWEEN ? AND ?
            GROUP BY pu_articulo
            ORDER BY SUM(eventos) DESC, pu_articulo
            """,
            (firma_hash, desde, hasta),
        )
        return {"por_dia": por_dia, "articulos": articulos}

    # --- Libros / SIRE (fase 1.1) --------------------------------------------
    def libros(self, desde: str, hasta: str) -> dict[str, Any]:
        ple = self._fetch(
            """
            SELECT tipo,
                   estado,
                   COUNT_BIG(*) AS ejecuciones,
                   CAST(AVG(CAST(duracion_s AS float)) AS int) AS seg_prom,
                   MAX(inicio) AS ultimo
            FROM obs.libro_ple
            WHERE inicio >= CAST(? AS date)
              AND inicio < DATEADD(DAY, 1, CAST(? AS date))
            GROUP BY tipo, estado
            ORDER BY tipo, estado
            """,
            (desde, hasta),
        )
        sire = self._fetch(
            """
            SELECT id_carga, tipo, periodo, estado, procesados, con_errores,
                   fecha_carga, mensaje
            FROM obs.sire_carga
            WHERE estado <> N'Éxito'
            ORDER BY CASE WHEN fecha_carga IS NULL THEN 1 ELSE 0 END,
                     fecha_carga ASC, id_carga ASC
            """
        )
        return {"ple": ple, "sire": sire}

    # --- Almacén (fase 1.1) ---------------------------------------------------
    def almacen(self, desde: str, hasta: str) -> dict[str, Any]:
        lotes = self._fetch(
            """
            SELECT dia, estado, lotes, venc_pre2000, venc_lejanos, venc_nulos
            FROM obs.almacen_lote_dia
            WHERE dia = (SELECT MAX(dia) FROM obs.almacen_lote_dia)
            ORDER BY estado
            """
        )
        logins = self._fetch(
            """
            SELECT dia, intentos, fallos
            FROM obs.acceso_login_dia
            WHERE dia BETWEEN ? AND ?
            ORDER BY dia
            """,
            (desde, hasta),
        )
        lotes_dia = lotes[0].get("dia") if lotes else None
        return {"lotes": lotes, "lotes_dia": lotes_dia, "logins": logins}

    # --- Alertas -------------------------------------------------------------
    def alertas(self, estado: str, *, limit: int) -> dict[str, Any]:
        if estado == "abierta":
            items = self._fetch(
                """
                SELECT TOP (?) id, clave, proceso, severidad, valor_actual,
                       umbral_texto, mensaje, accion_sugerida, ruta_ui,
                       primera, ultima, veces, estado
                FROM obs.vw_alertas_abiertas
                ORDER BY primera DESC
                """,
                (limit,),
            )
        else:
            filtro = "WHERE estado = 'resuelta'" if estado == "resuelta" else ""
            items = self._fetch(
                f"""
                SELECT TOP (?) id, clave, proceso, severidad, valor_actual,
                       umbral_texto, mensaje, accion_sugerida, ruta_ui,
                       primera, ultima, resuelta_en, mttr_min, veces, estado
                FROM obs.vw_alertas_historial
                {filtro}
                ORDER BY primera DESC
                """,
                (limit,),
            )
        mttr = self._fetch_one(
            "SELECT COUNT(*) AS episodios_resueltos, "
            "CAST(AVG(CAST(DATEDIFF(MINUTE, primera, resuelta_en) AS float)) AS int) "
            "AS mttr_prom_min "
            "FROM obs.alerta_evento "
            "WHERE estado = 'resuelta' AND resuelta_en IS NOT NULL"
        )
        return {"items": items, "resumen_mttr": mttr}
