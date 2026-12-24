# Catálogo de KPIs — MVP

Cada KPI define **qué pregunta responde, de dónde sale, cómo se calcula (SQL validado contra producción el 14/12/2026), qué diagnóstico aporta y cuándo alerta**. El SQL de origen alimenta el mart; la API consulta únicamente el mart.

Convenciones:

- `@desde` / `@hasta` son `DATE` en hora **America/Lima** (inclusive/exclusiva: `@hasta` = día siguiente).
- Todo es read-only. Ningún KPI escribe ni ejecuta procedimientos de negocio.
- Los umbrales, severidades y acciones sugeridas viven en `obs.regla_alerta`, no hardcodeados en el frontend.
- Las fuentes en UTC (`SunatApiUsoHttp.FechaSolicitudUtc`) se convierten a `America/Lima` en el ETL y se evalúan con `SYSUTCDATETIME()` en alertas en tiempo real.

---

## K01 · Salud y diagnóstico de ejecución FE (Generador)

**Pregunta:** ¿cuántos comprobantes procesó el generador, cuántos fallaron y qué error o bloqueo lo causó?
**Fuente:** `PUnidas.dbo.SPPUFE_EjecucionLog` → `obs.fe_ejecucion_dia`, `obs.fe_error_dia`, `obs.fe_bloqueo_activo`.
**Alerta:** cualquier `ERROR` en 15 min; `PROCESANDO` iniciado hace > 30 min (dentro de últimas 24 h y sin `OK` posterior para ese `IDVenta`).

```sql
-- 1) Hecho diario por estado y etapa (guarda ms_suma y con_duracion para promedio ponderado real;
--    excluye DuracionMs NULL para no sesgar la latencia con ceros artificiales).
SELECT CAST(FechaInicio AS date)                                AS dia,
       Estado                                                   AS estado,
       ISNULL(Etapa, '')                                        AS etapa,
       COUNT_BIG(*)                                             AS ejecuciones,
       SUM(CASE WHEN DuracionMs IS NOT NULL THEN CAST(DuracionMs AS bigint) ELSE 0 END) AS ms_suma,
       SUM(CASE WHEN DuracionMs IS NOT NULL THEN 1 ELSE 0 END)  AS con_duracion,
       CAST(AVG(CAST(DuracionMs AS bigint)) AS int)             AS ms_prom,
       MAX(DuracionMs)                                          AS ms_max,
       MAX(FechaInicio)                                         AS ultimo
FROM PUnidas.dbo.SPPUFE_EjecucionLog
WHERE FechaInicio >= @desde
  AND FechaInicio <  @hasta
GROUP BY CAST(FechaInicio AS date), Estado, ISNULL(Etapa, '');

-- 2) Causa raíz de errores del generador (para diagnóstico por procedimiento y sucursal, sin PII).
SELECT CAST(FechaInicio AS date)                       AS dia,
       ISNULL(ErrorNumero, 0)                          AS error_numero,
       ISNULL(ErrorProcedimiento, N'(sin proc)')       AS error_procedimiento,
       ISNULL(Etapa, '')                               AS etapa,
       ISNULL(Sucursal, -1)                            AS sucursal,
       COUNT_BIG(*)                                    AS casos,
       MAX(FechaInicio)                                AS ultimo
FROM PUnidas.dbo.SPPUFE_EjecucionLog
WHERE Estado = 'ERROR'
  AND FechaInicio >= @desde
  AND FechaInicio <  @hasta
GROUP BY CAST(FechaInicio AS date), ISNULL(ErrorNumero, 0),
         ISNULL(ErrorProcedimiento, N'(sin proc)'), ISNULL(Etapa, ''), ISNULL(Sucursal, -1);

-- 3) Snapshot de bloqueos en PROCESANDO (distingue atascado reciente <= 24 h vs zombi histórico > 24 h,
--    excluyendo ventas que ya obtuvieron OK en un intento posterior). Sin PII.
SELECT TOP (50)
       p.LogID                                          AS log_id,
       p.IDVenta                                        AS id_venta,
       ISNULL(p.Documento, '')                          AS documento,
       p.Sucursal                                       AS sucursal,
       ISNULL(p.Etapa, '')                              AS etapa,
       p.FechaInicio                                    AS fecha_inicio,
       DATEDIFF(MINUTE, p.FechaInicio, SYSDATETIME())   AS min_en_proceso,
       CASE WHEN p.FechaInicio < DATEADD(HOUR, -24, SYSDATETIME()) THEN 1 ELSE 0 END AS es_zombi
FROM PUnidas.dbo.SPPUFE_EjecucionLog p
WHERE p.Estado = 'PROCESANDO'
  AND p.FechaInicio < DATEADD(MINUTE, -30, SYSDATETIME())
  AND NOT EXISTS (
      SELECT 1
      FROM PUnidas.dbo.SPPUFE_EjecucionLog ok
      WHERE ok.IDVenta = p.IDVenta
        AND ok.Estado = 'OK'
        AND ok.LogID > p.LogID
  )
ORDER BY es_zombi ASC, p.FechaInicio ASC;
```

**Lectura verificada (14/12/2026):** 77.231 `OK`, 123 `OMITIDO_VALIDACION`, 44 `ERROR` (39 en `ErrorNumero 50000` de `SPPUFE_UBL21`, 2 en `dbo.SPPUFE_UBL21`, 2 en `SPPUFE_UBL21_NCND`, 1 sin número) y **7 registros zombis en `PROCESANDO`** de septiembre–noviembre 2026 atrapados en `ESPERANDO_HASH`. Separar bloqueos recientes (≤ 24 h) de zombis históricos evita que la alerta `fe_procesando` quede encendida permanentemente.

---

## K02 · Latencia real (p50 / p95) del generador

**Pregunta:** ¿el generador se está degradando de forma sostenida?
**Fuente:** `PUnidas.dbo.SPPUFE_EjecucionLog` → `obs.fe_latencia_dia` (calculado **en el mart compat 140**, grano diario sobre `Estado = 'OK' AND DuracionMs IS NOT NULL`).
**Alerta:** p95 > 30 s durante 3 días consecutivos (revisión de tendencia en P2; fase 1.1 como alerta automática).

```sql
-- ETL (mart compat 140). Grano diario exacto (nunca MAX(ms_p95) entre subgrupos).
WITH base AS (
    SELECT CAST(FechaInicio AS date) AS dia,
           CAST(DuracionMs AS float) AS ms
    FROM PUnidas.dbo.SPPUFE_EjecucionLog
    WHERE FechaInicio >= @desde
      AND FechaInicio <  @hasta
      AND Estado = 'OK'
      AND DuracionMs IS NOT NULL
)
SELECT DISTINCT dia,
       COUNT_BIG(*) OVER (PARTITION BY dia) AS ejecuciones_ok,
       CAST(AVG(ms) OVER (PARTITION BY dia) AS int) AS ms_prom,
       CAST(PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY ms) OVER (PARTITION BY dia) AS int) AS ms_p50,
       CAST(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY ms) OVER (PARTITION BY dia) AS int) AS ms_p95,
       CAST(MAX(ms) OVER (PARTITION BY dia) AS int) AS ms_max
FROM base;
```

> Si el DBA no autoriza base nueva (compat < 110): sustituir `PERCENTILE_CONT` por `ROW_NUMBER()` (documentado en `mart.sql` como plan B).

---

## K03 · Embudo de comprobantes (Portal Carvajal — solo cargas activas)

**Pregunta:** ¿en qué estado oficial terminan los comprobantes emitidos y cuánto dinero está en riesgo?
**Fuente:** `PUnidas.dbo.FE_Portal` **`JOIN PUnidas.dbo.FE_Carga ON Activa = 1`** → `obs.fe_portal_dia`.
**Alerta:** `Incidencia` o `Excepción` > 5% del total diario (o seguimiento por monto en riesgo en P2).

> **Regla crítica verificada en BD:** `FE_Portal` conserva recargas históricas inactivas (`200.769` filas totales vs `55.952` documentos únicos). Al filtrar por `FE_Carga.Activa = 1`, la relación es **exacta 1 a 1** (`55.952` filas = `55.952` comprobantes). Consultar `FE_Portal` sin este `JOIN` multiplica los volúmenes y muestra incidencias antiguas ya corregidas.

```sql
SELECT CAST(p.Emision AS date)                                            AS dia,
       ISNULL(NULLIF(LTRIM(RTRIM(p.Estado)), N''), N'(sin estado)')       AS estado,
       ISNULL(NULLIF(LTRIM(RTRIM(p.Procesamiento)), N''), N'(sin proc)')  AS procesamiento,
       COUNT_BIG(*)                                                       AS casos,
       CAST(SUM(p.Total) AS decimal(18, 2))                               AS importe,
       MAX(p.Emision)                                                     AS ultimo
FROM PUnidas.dbo.FE_Portal p
JOIN PUnidas.dbo.FE_Carga c ON c.ID = p.CargaID
WHERE c.Activa = 1
  AND p.Emision >= @desde
  AND p.Emision <  @hasta
GROUP BY CAST(p.Emision AS date),
         ISNULL(NULLIF(LTRIM(RTRIM(p.Estado)), N''), N'(sin estado)'),
         ISNULL(NULLIF(LTRIM(RTRIM(p.Procesamiento)), N''), N'(sin proc)');
```

**Lectura verificada (histórico activo al 14/12/2026 — 55.952 comprobantes):**
- `Aceptado` (`Publicado al Receptor` + `Aprobado por OSE`): **54.208 (96,88%)** · S/ 73.589.571,24
- `Aceptado con observaciones`: **1.720 (3,07%)** · S/ 828.170,17
- `Incidencia`: **21 (0,04%)** · **S/ 354.861,72 en riesgo**
- `(sin estado)`: **3 (0,01%)** · S/ 1.326,50
- En los últimos 7 días (07–13/12): **5.204 comprobantes activos** y **3 incidencias (0,06%)**.

---

## K04 · Incidencias activas por firma e impacto económico

**Pregunta:** ¿qué error activo concentra más casos o mayor monto en riesgo, y desde cuándo ocurre?
**Fuente:** `FE_Portal` (`JOIN FE_Carga` con `Activa = 1`) → `obs.fe_incidencia`.
**Alerta:** una firma nueva con > 20 casos/día (o seguimiento en P2 ordenado por **S/ en riesgo** o **casos**).

```sql
-- Normalización determinista en el mart (compat 140), sin PII.
CREATE OR ALTER FUNCTION obs.fn_firma (@texto nvarchar(400))
RETURNS nvarchar(200)
AS
BEGIN
    DECLARE @t nvarchar(400) = ISNULL(LTRIM(RTRIM(@texto)), N'');
    SET @t = TRANSLATE(@t, N'0123456789', N'##########');
    WHILE CHARINDEX(N'  ', @t) > 0
        SET @t = REPLACE(@t, N'  ', N' ');
    RETURN LEFT(@t, 200);
END;
```

```sql
WITH origen AS (
    SELECT CAST(p.Emision AS date) AS dia,
           COALESCE(
               CASE WHEN ISJSON(p.Respuesta) = 1
                    THEN JSON_VALUE(p.Respuesta, '$[0].message') END,
               NULLIF(LTRIM(RTRIM(p.Respuesta)), N''),
               NULLIF(LTRIM(RTRIM(p.Observacion)), N''),
               N'(sin respuesta)') AS texto,
           ISNULL(NULLIF(LTRIM(RTRIM(p.Estado)), N''), N'(sin estado)')       AS estado,
           ISNULL(NULLIF(LTRIM(RTRIM(p.Procesamiento)), N''), N'(sin proc)')  AS procesamiento,
           p.Total AS importe
    FROM PUnidas.dbo.FE_Portal p
    JOIN PUnidas.dbo.FE_Carga c ON c.ID = p.CargaID
    WHERE c.Activa = 1
      AND p.Emision >= @desde
      AND p.Emision <  @hasta
      AND (p.Estado IN (N'Incidencia', N'Excepción')
           OR p.Procesamiento LIKE N'%Incidencia%'
           OR p.Procesamiento LIKE N'%Excepci%')
), normalizado AS (
    SELECT dia,
           obs.fn_firma(texto) AS firma,
           estado,
           procesamiento,
           importe
    FROM origen
)
SELECT dia,
       CONVERT(char(64), HASHBYTES('SHA2_256', firma), 2) AS firma_hash,
       firma,
       MIN(estado)                                        AS estado,
       MIN(procesamiento)                                 AS procesamiento,
       COUNT_BIG(*)                                       AS casos,
       CAST(SUM(importe) AS decimal(18, 2))               AS importe
FROM normalizado
GROUP BY dia, firma;
```

**Lectura verificada (cargas activas al 14/12/2026):** de las 21 incidencias activas, **6 casos** de *"El valor de venta por ítem difiere de los importes consignados"* concentran **S/ 346.493,73 (97,6% del total en riesgo)**; le siguen tipo de documento no permitido (4 casos, S/ 2.914,76), receptor debe ser RUC (3 casos, S/ 1.529,77) y NC sobre documento rechazado (3 casos, S/ 2.737,01). Ordenar por **importe en riesgo** cambia por completo la prioridad de acción frente a ordenar solo por volumen.

---

## K05 · Reenvíos y revisiones manuales

**Pregunta:** ¿cuántos reenvíos se ejecutaron, cuánto tardan y qué porcentaje termina requiriendo intervención manual?
**Fuente:** `PUnidas.dbo.FE_Reenvio` → `obs.fe_reenvio_dia`.
**Expuesto en:** `GET /api/observabilidad/fe/diagnostico` y vista **P2 FE / Carvajal**.
**Alerta:** tasa de `REVISADO_MANUAL` + `FINALIZADO_REVISAR` > 2% semanal (seguimiento en P2).

```sql
SELECT CAST(Creado AS date)                                                       AS dia,
       Estado                                                                     AS estado,
       COUNT_BIG(*)                                                               AS casos,
       CAST(AVG(CASE WHEN Inicio IS NOT NULL
                     THEN DATEDIFF(SECOND, Inicio, ISNULL(Fin, SYSDATETIME())) END) AS int) AS seg_prom
FROM PUnidas.dbo.FE_Reenvio
WHERE Creado >= @desde
  AND Creado <  @hasta
GROUP BY CAST(Creado AS date), Estado;
```

**Lectura verificada:** 665 reenvíos históricos, 659 `FINALIZADO_OK`, 4 `REVISADO_MANUAL`, 2 `FINALIZADO_REVISAR` (tasa de revisión 0,90%).

---

## K06 · Uso, sondeo y límites de SUNAT

**Pregunta:** ¿estamos saturando el validador con sondeos y necesitamos ajustar el backoff?
**Fuente:** `PUnidas.dbo.SunatApiUsoHttp` → `obs.sunat_uso_dia`.
**Alerta:** tasa 429 > 5% en los últimos 15 min (evaluada en UTC con `SYSUTCDATETIME()`).

> **Regla de zona horaria verificada:** `FechaSolicitudUtc` se almacena en UTC. El ETL convierte cada timestamp a `America/Lima` (`AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time'`) para que las ventas nocturnas (19:00–23:59 Lima) queden en el día calendario correcto y alineado con FE/POS.

```sql
-- ETL (mart compat 140). Rango @desde/@hasta en Lima convertido a límites UTC para usar índice IX_SunatApiUsoHttp_Fecha.
DECLARE @desde_utc datetime2(3) = CAST(
    (CAST(@desde AS datetime2(3)) AT TIME ZONE 'SA Pacific Standard Time' AT TIME ZONE 'UTC') AS datetime2(3));
DECLARE @hasta_utc datetime2(3) = CAST(
    (CAST(@hasta AS datetime2(3)) AT TIME ZONE 'SA Pacific Standard Time' AT TIME ZONE 'UTC') AS datetime2(3));

SELECT CAST(
           (FechaSolicitudUtc AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time')
           AS date)                                        AS dia,
       Ruta                                                AS ruta,
       MetodoHTTP                                          AS metodo,
       CodigoHTTP                                          AS codigo,
       COUNT_BIG(*)                                        AS llamadas,
       SUM(CASE WHEN FueLimitada = 1 THEN 1 ELSE 0 END)    AS limitadas,
       SUM(CASE WHEN DuracionMs IS NOT NULL THEN CAST(DuracionMs AS bigint) ELSE 0 END) AS ms_suma,
       SUM(CASE WHEN DuracionMs IS NOT NULL THEN 1 ELSE 0 END) AS con_duracion,
       CAST(AVG(CAST(DuracionMs AS bigint)) AS int)        AS ms_prom
FROM PUnidas.dbo.SunatApiUsoHttp
WHERE FechaSolicitudUtc >= @desde_utc
  AND FechaSolicitudUtc <  @hasta_utc
GROUP BY CAST((FechaSolicitudUtc AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time') AS date),
         Ruta, MetodoHTTP, CodigoHTTP;
```

**Lectura actual (07–13/12):** 88,5% de las llamadas son `GET /trabajos/estado.php` con 200; **9,76% son 429** (645 de 6.606). Mostrar **razón sondeo/validación** y una recomendación determinista basada en umbral da evidencia directa para subir el intervalo de sondeo.

---

## K07 · Trabajos SUNAT y causa raíz de errores

**Pregunta:** ¿cuántos trabajos/documentos fallaron, desde qué aplicación y por qué tipo de error?
**Fuente:** `PUnidas.dbo.SunatApiTrabajo` + `PUnidas.dbo.SunatApiTrabajoDetalle` → `obs.sunat_trabajo`, `obs.sunat_error_dia`.
**Alerta:** un `COMPLETADO_ERROR` en la última hora; tasa de error de documentos > 10%.

```sql
-- 1) Resumen por estado (leído desde obs.sunat_trabajo en la API)
SELECT Estado,
       COUNT_BIG(*)                                                  AS trabajos,
       SUM(CAST(Total AS bigint))                                    AS documentos,
       SUM(CAST(Errores AS bigint))                                  AS errores,
       CAST(100.0 * SUM(CAST(Errores AS bigint))
            / NULLIF(SUM(CAST(Total AS bigint)), 0) AS decimal(5,2)) AS pct_error,
       MAX(FechaSolicitud)                                           AS ultimo
FROM PUnidas.dbo.SunatApiTrabajo
WHERE FechaSolicitud >= @desde
  AND FechaSolicitud <  @hasta
GROUP BY Estado;

-- 2) Causa raíz diaria por ErrorTipo (desde SunatApiTrabajoDetalle, sin PII)
SELECT CAST(t.FechaSolicitud AS date)                  AS dia,
       ISNULL(d.ErrorTipo, 'SIN_CLASIFICAR')           AS error_tipo,
       COUNT_BIG(*)                                    AS casos
FROM PUnidas.dbo.SunatApiTrabajoDetalle d
JOIN PUnidas.dbo.SunatApiTrabajo t ON t.TrabajoID = d.TrabajoID
WHERE (d.Estado <> 'OK' OR d.ErrorTipo IS NOT NULL)
  AND t.FechaSolicitud >= @desde
  AND t.FechaSolicitud <  @hasta
GROUP BY CAST(t.FechaSolicitud AS date), ISNULL(d.ErrorTipo, 'SIN_CLASIFICAR');
```

**Lectura verificada (histórico al 14/12/2026):** 576 trabajos `COMPLETADO` y 95 `COMPLETADO_ERROR` (todos de `syner-check`; 2 pruebas de `prueba-api`). Los 1.607 documentos fallidos se explican por **4 causas raíz limpias**: `RESPUESTA_INCOMPLETA` (**1.553 = 96,6%**), `ERROR_TECNICO` (51), `RESPUESTA_NO_JSON` (2) y `HTTP_SUNAT` (1). Esto permite saber de inmediato si el problema es respuesta parcial de SUNAT o falla interna del validador.

---

## K08 · Libros electrónicos y SIRE (Fase 1.1; conteo en Torre P0)

**Pregunta:** ¿se generaron los libros del período y hay cargas atascadas?
**Fuente:** `LogGeneracionPLE`, `SIRE_ControlCargas` → `obs.libro_ple`, `obs.sire_carga`.
**Alerta:** carga SIRE `Procesando` > 24 h.

```sql
SELECT Tipo, Estado,
       COUNT_BIG(*)                                                  AS ejecuciones,
       CAST(AVG(DATEDIFF(SECOND, FechaInicio, FechaTermino)) AS int) AS seg_prom,
       MAX(FechaInicio)                                              AS ultimo
FROM PUnidas.dbo.LogGeneracionPLE
WHERE FechaInicio >= @desde AND FechaInicio < @hasta
GROUP BY Tipo, Estado;

SELECT IdCarga, TipoCarga, MesPeriodo, AnioPeriodo, EstadoCarga,
       FechaCarga, RegistrosProcesados, RegistrosConErrores, MensajeEstado
FROM PUnidas.dbo.SIRE_ControlCargas
WHERE EstadoCarga <> N'Éxito';
```

**Lectura actual:** 250 PLE terminados y 20 con error; **6 cargas SIRE `Procesando` desde julio 2025** (`IdCarga` 77–83).

---

## K09 · Backlog POS, tendencia y no enviados por sucursal

**Pregunta:** ¿la deuda POS está bajando o creciendo, qué sucursal concentra lo no enviado y cuánto dinero representa?
**Fuente:** `EventoD`, `MovSynerPos`, `SynerLogPU` → `obs.pos_evento_backlog` (snapshot diario), `obs.pos_envio_dia`, `obs.pos_firma`.
**Alerta:** pendientes > 200 o antigüedad > 7 días; > 10 líneas de comprobantes sin reflejo en Intelisis (`Venta`) en últimas 24 h.

```sql
-- 1) Snapshot diario de backlog (al acumular un punto por día muestra si el backlog crece o drena)
SELECT CAST(SYSDATETIME() AS date)                    AS dia,
       Tipo                                           AS tipo,
       COUNT_BIG(*)                                   AS pendientes,
       MIN(FechaHoraS)                                AS mas_antiguo,
       DATEDIFF(DAY, MIN(FechaHoraS), SYSDATETIME())  AS dias_max
FROM [172.0.2.162].[PU_SynerPOS].[dbo].[EventoD]
WHERE Estatus = 'P'
GROUP BY Tipo;

-- 2) No enviados a Intelisis por día y sucursal (con líneas, comprobantes únicos e importe en riesgo; sin PII)
--    Pendiente = documento de MovSynerPos que NO existe en PUnidas.dbo.Venta con la
--    misma llave ReceiptNumber + fecha que usa la pestaña SynerPos.
--    EnviadoIntelisis NO sirve (el POS no la mantiene: 99,7% NULL, nunca '1').
--    MovSynerPos tiene una fila por línea y repite CrossTotal en cada una:
--    se deduplica por documento y se toma MAX(CrossTotal) una sola vez.
--    La sucursal real sale del prefijo del SerieNumero (B/F + Sucursal.MapaUbicacion);
--    MovSynerPos.Sucursal viene fijo en '104' desde el POS.
WITH docs_mov AS (
    SELECT CAST(FechaDocumento AS date)                             AS dia,
           LEFT(LTRIM(RTRIM(SerieNumero)), 100)                     AS serie_numero,
           COUNT_BIG(*)                                             AS lineas,
           CAST(MAX(ISNULL(CrossTotal, 0)) AS decimal(18, 2))       AS importe
    FROM [172.0.2.162].[PU_SynerPOS].[dbo].[MovSynerPos]
    WHERE FechaDocumento >= @desde
      AND FechaDocumento <  @hasta
      AND NULLIF(LTRIM(RTRIM(SerieNumero)), '') IS NOT NULL
    GROUP BY CAST(FechaDocumento AS date), LEFT(LTRIM(RTRIM(SerieNumero)), 100)
),
vtas AS (
    SELECT DISTINCT
           CAST(V.FechaEmision AS date) AS dia,
           CASE WHEN V.Mov = 'SE-Factura' THEN 'F'
                WHEN V.Mov = 'SE-Nota Credito'
                     AND STUFF(V.MovID, 1, NULLIF(CHARINDEX('-', V.MovID), 0), '') LIKE 'F%' THEN 'F'
                ELSE 'B' END
           + COALESCE(S.MapaUbicacion, CAST(S.Sucursal AS VARCHAR(10)))
           + '-' + RIGHT('00000000' + STUFF(
               STUFF(V.MovID, 1, NULLIF(CHARINDEX('-', V.MovID), 0), ''),
               1,
               PATINDEX('%[0-9]%',
                 STUFF(V.MovID, 1, NULLIF(CHARINDEX('-', V.MovID), 0), '') + '0') - 1,
               ''
             ), 8) AS receipt
    FROM PUnidas.dbo.Venta V
    JOIN PUnidas.dbo.Sucursal S ON V.Sucursal = S.Sucursal
    WHERE V.Empresa = 'PU'
      AND V.Mov IN ('SE-Boleta', 'SE-Factura', 'SE-Nota Credito')
      AND V.FechaEmision >= @desde
      AND V.FechaEmision <  @hasta
)
SELECT dm.dia,
       COALESCE(CAST(s.Sucursal AS varchar(10)), 'ND')              AS sucursal,
       CAST(SUM(dm.lineas) AS int)                                  AS no_enviados,
       COUNT(*)                                                     AS documentos,
       CAST(SUM(dm.importe) AS decimal(18, 2))                      AS importe
FROM docs_mov dm
LEFT JOIN PUnidas.dbo.Sucursal s
       ON s.MapaUbicacion = CASE WHEN CHARINDEX('-', dm.serie_numero) > 1
            THEN SUBSTRING(LEFT(dm.serie_numero, CHARINDEX('-', dm.serie_numero) - 1), 2, 10) END
WHERE NOT EXISTS (SELECT 1 FROM vtas v WHERE v.dia = dm.dia AND v.receipt = dm.serie_numero)
GROUP BY dm.dia, COALESCE(CAST(s.Sucursal AS varchar(10)), 'ND');
```

**Lectura verificada (24/12/2026):**
- Backlog `EventoD`: 4.326 updates pendientes desde 11/06/2026 (186 días) y 107 inserts desde 10/07/2026 (157 días).
- La medición anterior (1.257 líneas / 730 comprobantes / S/ 1.072.457,85, "100% Sucursal 104") estaba inflada y no representaba pendientes reales: `EnviadoIntelisis='0'` no significa "no enviado" (392.772 filas NULL, 1.281 con `'0'`, ninguna `'1'`) y `SUM(CrossTotal)` multiplicaba el total del documento por cada línea.
- Con la llave correcta (documento ausente en `Venta` por `ReceiptNumber` + fecha), en los últimos 30 días hay 21.672 documentos en `MovSynerPos`: 21.465 `CONCLUIDO`, 193 `PENDIENTE`, 8 `SINAFECTAR` y solo 6 NC recientes sin reflejo en `Venta`. La sucursal real se reparte por prefijo de `SerieNumero` (p. ej. `BS05→105`, `BS13→122`, `BS15→136`), no toda en 104.
- **Despliegue:** al aplicar el ETL corregido, limpiar las tablas del criterio anterior y recomputar la ventana de 90 días:
  `TRUNCATE TABLE obs.pos_envio_dia; TRUNCATE TABLE obs.pos_envio_doc; DELETE FROM obs.watermark WHERE fuente = 'pos_envio'; EXEC obs.sp_refresh_pos;`

---

## K10 · Almacén (`Rmand2` — Fase 1.1)

**Pregunta:** ¿hay lotes sin almacenar, fechas imposibles o intentos de fuerza bruta?
**Fuente:** `Rmand2.dbo.entradaLote`, `Rmand2.dbo.LoginAttempt` → `obs.almacen_lote_dia`, `obs.acceso_login_dia`.
**Alerta (fase 1.1):** > 9 inicios de sesión fallidos por hora.

```sql
SELECT ISNULL(NULLIF(LTRIM(RTRIM(estado)), ''), '(sin estado)')                        AS estado,
       COUNT_BIG(*)                                                                    AS lotes,
       SUM(CASE WHEN fechaVencimiento < '2000-01-01' THEN 1 ELSE 0 END)                AS venc_pre2000,
       SUM(CASE WHEN fechaVencimiento > DATEADD(YEAR, 10, SYSDATETIME()) THEN 1 ELSE 0 END) AS venc_lejanos,
       SUM(CASE WHEN fechaVencimiento IS NULL THEN 1 ELSE 0 END)                       AS venc_nulos
FROM Rmand2.dbo.entradaLote
GROUP BY ISNULL(NULLIF(LTRIM(RTRIM(estado)), ''), '(sin estado)');

SELECT CAST(fecha AS date)                        AS dia,
       COUNT_BIG(*)                               AS intentos,
       SUM(CASE WHEN exito = 0 THEN 1 ELSE 0 END) AS fallos
FROM Rmand2.dbo.LoginAttempt
WHERE fecha >= DATEADD(DAY, -30, SYSDATETIME())
GROUP BY CAST(fecha AS date);
```

> `Rmand2.dbo.entradaLote` no tiene `created_at`: la antigüedad exacta de un `REGISTRADO` no existe y se declara como limitación, nunca se simula.

---

## S01 · Frescura por fuente (transversal)

**Pregunta:** ¿el dato que veo es reciente y confiable, o está atrasado?
**Fuente:** última marca de cada origen (con conversión UTC→Lima en `SUNAT_Http`) → `obs.frescura`.
**Alerta:** `lag_min > umbral_min` o `etl_estado = 'ERROR'`.

```sql
-- Todas las marcas normalizadas a America/Lima antes de calcular DATEDIFF contra SYSDATETIME().
SELECT 'FE_Ejecucion' AS fuente, MAX(FechaInicio) AS ultimo FROM PUnidas.dbo.SPPUFE_EjecucionLog
UNION ALL SELECT 'SUNAT_Http',
       CAST((MAX(FechaSolicitudUtc) AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time') AS datetime2(3))
       FROM PUnidas.dbo.SunatApiUsoHttp
UNION ALL SELECT 'FE_Portal',   MAX(CAST(c.Fecha AS datetime2(3)))
       FROM PUnidas.dbo.FE_Carga c WHERE c.Activa = 1
UNION ALL SELECT 'SIRE',        MAX(FechaCarga)        FROM PUnidas.dbo.SIRE_ControlCargas
UNION ALL SELECT 'PLE',         MAX(FechaInicio)       FROM PUnidas.dbo.LogGeneracionPLE
UNION ALL SELECT 'POS_Eventos', MAX(FechaHoraS)        FROM [172.0.2.162].[PU_SynerPOS].[dbo].[EventoD]
UNION ALL SELECT 'Syner_LogPU', MAX(fecha)             FROM [172.0.2.162].[PU_SynerPOS].[dbo].[SynerLogPU]
UNION ALL SELECT 'Almacen',     MAX(fechaAjuste)       FROM Rmand2.dbo.entradaLote
UNION ALL SELECT 'FE_Worker',   MAX(UltimoContacto)    FROM PUnidas.dbo.FE_Worker;
```

> Nota: para `FE_Portal`, usar `MAX(FE_Carga.Fecha)` (cuándo se subió la última carga activa) refleja mejor la frescura real de la ingesta que `MAX(Emision)` (que es solo `date` a medianoche y sumaba hasta 24 h falsas de atraso).

---

## S02 · Worker FE (transversal)

**Pregunta:** ¿el worker de FE está vivo y con el envío diario habilitado?
**Fuente:** `FE_Worker` + `FE_Automatizacion` → `obs.fe_worker_estado` + `obs.frescura` (`FE_Worker`).
**Alerta:** `min_sin_latido > 15`.

```sql
SELECT w.ID, w.UltimoContacto, w.Estado, w.TrabajoID, w.SPID,
       DATEDIFF(MINUTE, w.UltimoContacto, SYSDATETIME()) AS min_sin_latido,
       a.DiarioActivo, a.DiarioHora, a.WorkerMin, a.ColaMin, a.EjecucionMin
FROM PUnidas.dbo.FE_Worker w
CROSS JOIN PUnidas.dbo.FE_Automatizacion a;
```

**Lectura actual:** latido al día, `EN_ESPERA`, `DiarioActivo = false` (envío diario apagado).

---

## S03 · Salud del ETL (meta-observabilidad transversal)

**Pregunta:** si una fuente aparece atrasada, ¿es porque el sistema origen no tuvo actividad o porque falló nuestro ETL?
**Fuente:** `obs.etl_ejecucion` (última ejecución y última ejecución `OK` por `proceso`).
**Uso:** se une a `obs.frescura` para exponer `etl_estado` (`OK` / `ERROR` / `DEGRADADA`), `etl_ultimo_ok` y `motivo` (`origen_sin_actividad` vs `etl_error`). Así el equipo de TI nunca confunde un corte de red del linked server con una caída del negocio.

---

## Apéndice · Verificación mart vs origen (Reconciliación)

Job de QA diario. Si la diferencia supera 0,5%, inserta un registro `DEGRADADA` en `obs.etl_ejecucion` y la banda de frescura lo hace visible.

```sql
-- Debe devolver 0 filas.
-- 1) FE Ejecuciones
SELECT 'fe_ejecucion_dia' AS tabla, o.dia, o.n AS origen, m.n AS mart
FROM (SELECT CAST(FechaInicio AS date) dia, COUNT_BIG(*) n
      FROM PUnidas.dbo.SPPUFE_EjecucionLog
      WHERE FechaInicio >= CAST(DATEADD(DAY, -1, SYSDATETIME()) AS date)
      GROUP BY CAST(FechaInicio AS date)) o
FULL JOIN (SELECT dia, SUM(ejecuciones) n
           FROM obs.fe_ejecucion_dia
           WHERE dia >= CAST(DATEADD(DAY, -1, SYSDATETIME()) AS date)
           GROUP BY dia) m ON m.dia = o.dia
WHERE ABS(ISNULL(o.n, 0) - ISNULL(m.n, 0)) > 0.005 * NULLIF(o.n, 0)

UNION ALL

-- 2) FE Portal (solo cargas activas Activa = 1)
SELECT 'fe_portal_dia' AS tabla, o.dia, o.n AS origen, m.n AS mart
FROM (SELECT CAST(p.Emision AS date) dia, COUNT_BIG(*) n
      FROM PUnidas.dbo.FE_Portal p
      JOIN PUnidas.dbo.FE_Carga c ON c.ID = p.CargaID
      WHERE c.Activa = 1
        AND p.Emision >= CAST(DATEADD(DAY, -3, SYSDATETIME()) AS date)
      GROUP BY CAST(p.Emision AS date)) o
FULL JOIN (SELECT dia, SUM(casos) n
           FROM obs.fe_portal_dia
           WHERE dia >= CAST(DATEADD(DAY, -3, SYSDATETIME()) AS date)
           GROUP BY dia) m ON m.dia = o.dia
WHERE ABS(ISNULL(o.n, 0) - ISNULL(m.n, 0)) > 0.005 * NULLIF(o.n, 0);
```
