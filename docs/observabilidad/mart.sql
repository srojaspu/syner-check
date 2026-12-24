-- =============================================================================
-- Observabilidad PU — DDL y ETL de referencia (v2 verificada contra BD real)
-- Base destino: PU_Observabilidad (compatibilidad 140) en 172.0.1.156
--
-- Por qué una base nueva y no un esquema en PUnidas:
--   PUnidas está en compatibilidad < 110. PERCENTILE_CONT, TRY_CONVERT y
--   AT TIME ZONE fallan contra PUnidas (verificado 14/12/2026), y JSON/OPENJSON
--   requieren >= 130. El mart necesita percentiles, conversión UTC→Lima y JSON
--   sin tocar la base operativa.
--
-- Correcciones clave incorporadas tras validación contra producción:
--   1. FE_Portal SIEMPRE unido a FE_Carga WHERE Activa = 1 (evita 3,6× duplicados).
--   2. SunatApiUsoHttp.FechaSolicitudUtc en UTC → conversión a America/Lima en ETL
--      y SYSUTCDATETIME() en frescura/alertas (corrige lag negativo −208 min).
--   3. fe_ejecucion_dia almacena ms_suma + con_duracion (promedio ponderado real)
--      y borra filas resueltas en ventana (WHEN NOT MATCHED BY SOURCE).
--   4. fe_latencia_dia dedicada a p50/p95 diarios sobre Estado='OK' (sin NULL→0).
--   5. fe_procesando acotada a últimas 24 h sin OK posterior (evita falsos positivos
--      por zombis históricos); zombis visibles en obs.fe_bloqueo_activo.
--   6. Diagnóstico y toma de decisiones: fe_error_dia, fe_bloqueo_activo,
--      fe_worker_estado, sunat_error_dia, importe en fe_incidencia y pos_envio_dia,
--      salud ETL en frescura y runbooks + MTTR (resuelta_en) en alertas.
--   7. POS "no enviados" (24/12/2026): pendiente = documento ausente en
--      PUnidas.dbo.Venta por ReceiptNumber + fecha (EnviadoIntelisis no se
--      mantiene), importe una vez por documento (MAX(CrossTotal)) y sucursal
--      real derivada del prefijo del SerieNumero (Sucursal.MapaUbicacion).
--
-- Idempotencia: el script puede re-ejecutarse sin errores ni pérdida de datos.
--   Las tablas/índices se crean solo si no existen; las reglas solo se insertan si
--   faltan; función, procedimientos y vistas usan CREATE OR ALTER.
--
-- Prerrequisitos (DBA):
--   1. CREATE DATABASE PU_Observabilidad;
--      ALTER DATABASE PU_Observabilidad SET COMPATIBILITY_LEVEL = 140;
--   2. Acceso web (0 logins nuevos): mapear el login existente de syner-check-web
--      en 172.0.1.156 (INTELISIS_USER, ej. syner_fe) en PU_Observabilidad con
--      GRANT SELECT ON SCHEMA::obs y DENY EXECUTE.
--   3. Acceso ETL (NO dar escritura a pu_reader; se mantiene 100% read-only para MCP):
--      Opción A (0 logins nuevos): job de SQL Agent bajo owner/cuenta de servicio con
--      acceso a PUnidas, Rmand2 y linked server 172.0.2.162.
--      Opción B (1 login dedicado): crear obs_etl con SELECT en PUnidas, Rmand2 y
--      linked server 172.0.2.162, y db_datawriter + EXECUTE ON SCHEMA::obs solo aquí.
--   4. SQL Agent job cada 5 min: EXEC obs.sp_refresh_all;
--   5. SQL Agent job diario (madrugada): EXEC obs.sp_purgar;
--      (script idempotente listo en docs/observabilidad/sql_agent_jobs.sql)
-- =============================================================================
USE PU_Observabilidad;
GO

IF SCHEMA_ID(N'obs') IS NULL EXEC(N'CREATE SCHEMA obs');
GO

-- -----------------------------------------------------------------------------
-- Control de carga y configuración de reglas/runbooks
-- -----------------------------------------------------------------------------
IF OBJECT_ID(N'obs.etl_ejecucion', N'U') IS NULL
BEGIN
    CREATE TABLE obs.etl_ejecucion (
        id           int IDENTITY(1,1) NOT NULL CONSTRAINT pk_etl_ejecucion PRIMARY KEY,
        proceso      sysname           NOT NULL,
        inicio       datetime2(3)      NOT NULL CONSTRAINT df_etl_inicio DEFAULT SYSDATETIME(),
        fin          datetime2(3)      NULL,
        duracion_ms  int               NULL,
        filas        int               NULL,
        estado       varchar(12)       NOT NULL, -- OK | ERROR | DEGRADADA
        error        nvarchar(1000)    NULL
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_etl_ejecucion_proceso_id'
      AND object_id = OBJECT_ID(N'obs.etl_ejecucion')
)
BEGIN
    CREATE INDEX ix_etl_ejecucion_proceso_id ON obs.etl_ejecucion (proceso, id DESC);
END;

IF OBJECT_ID(N'obs.watermark', N'U') IS NULL
BEGIN
    CREATE TABLE obs.watermark (
        fuente         sysname       NOT NULL CONSTRAINT pk_watermark PRIMARY KEY,
        ultimo_id      bigint        NULL,
        ultima_fecha   datetime2(3)  NULL,
        actualizado    datetime2(3)  NOT NULL CONSTRAINT df_wm_act DEFAULT SYSDATETIME()
    );
END;

IF OBJECT_ID(N'obs.regla_alerta', N'U') IS NULL
BEGIN
    CREATE TABLE obs.regla_alerta (
        clave            varchar(60)   NOT NULL CONSTRAINT pk_regla_alerta PRIMARY KEY,
        proceso          varchar(30)   NOT NULL,
        severidad        varchar(10)   NOT NULL, -- critica | alta | media | baja
        silencio_min     int           NOT NULL,
        umbral_texto     nvarchar(120) NOT NULL,
        accion_sugerida  nvarchar(300) NOT NULL,
        ruta_ui          varchar(80)   NOT NULL,
        activa           bit           NOT NULL CONSTRAINT df_regla_act DEFAULT 1
    );
END;

-- Umbrales y runbooks embebidos aprobados por TI.
-- Idempotente: solo inserta reglas faltantes; no sobrescribe ajustes manuales existentes.
INSERT INTO obs.regla_alerta
    (clave, proceso, severidad, silencio_min, umbral_texto, accion_sugerida, ruta_ui)
SELECT v.clave, v.proceso, v.severidad, v.silencio_min, v.umbral_texto, v.accion_sugerida, v.ruta_ui
FROM (VALUES
    ('fe_worker',           'FE',         'critica', 30,   N'Sin latido > 15 min',
     N'Verificar servicio/job del worker FE y SPID activo; reiniciar worker y escalar a guardia.',
     '#/observabilidad/fe'),
    ('fe_error',            'FE',         'alta',    30,   N'>= 1 ERROR en 15 min',
     N'Revisar ErrorNumero, ErrorProcedimiento y sucursal en FE/Carvajal; abrir documento en Intelisis UFE.',
     '#/observabilidad/fe'),
    ('fe_procesando',       'FE',         'alta',    60,   N'PROCESANDO > 30 min (últimas 24 h)',
     N'Verificar etapa (ESPERANDO_HASH/GENERACION_FE) y locks con DBA; no relanzar en caliente.',
     '#/observabilidad/fe'),
    ('sunat_trabajo_error', 'SUNAT',      'alta',    120,  N'>= 1 COMPLETADO_ERROR en 60 min',
     N'Revisar ErrorTipo dominante (RESPUESTA_INCOMPLETA vs ERROR_TECNICO) y TrabajoID afectado.',
     '#/observabilidad/sunat'),
    ('sire_estancada',      'Libros',     'alta',    1440, N'Carga Procesando > 24 h',
     N'Validar IdCarga y MensajeEstado con contabilidad antes de cerrar o reprocesar.',
     '#/observabilidad/libros'),
    ('sunat_429',           'SUNAT',      'media',   60,   N'Tasa 429 > 5% en 15 min (>= 20 llam.)',
     N'Revisar razón sondeo/validación y aumentar backoff de estado.php si persiste.',
     '#/observabilidad/sunat'),
    ('pos_backlog',         'POS',        'media',   1440, N'> 200 pendientes o > 7 días',
     N'Verificar tendencia diaria del backlog y proceso sincronizador de EventoD.',
     '#/observabilidad/pos'),
    ('pos_no_enviados',     'POS',        'media',   1440, N'> 10 líneas sin enviar en 24 h',
     N'Identificar sucursal concentradora y verificar sincronización/afectación hacia Intelisis.',
     '#/observabilidad/pos'),
    ('frescura',            'Plataforma', 'media',   60,   N'Lag > umbral o ETL en ERROR',
     N'Confirmar si el motivo es fallo de ETL/linked server o ausencia de actividad en origen.',
     '#/observabilidad')
) AS v (clave, proceso, severidad, silencio_min, umbral_texto, accion_sugerida, ruta_ui)
WHERE NOT EXISTS (
    SELECT 1 FROM obs.regla_alerta r WHERE r.clave = v.clave
);

-- -----------------------------------------------------------------------------
-- Hechos FE / Carvajal
-- -----------------------------------------------------------------------------
IF OBJECT_ID(N'obs.fe_ejecucion_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_ejecucion_dia (
        dia           date          NOT NULL,
        estado        varchar(40)   NOT NULL,
        etapa         varchar(60)   NOT NULL CONSTRAINT df_fe_etapa DEFAULT '',
        ejecuciones   int           NOT NULL,
        ms_suma       bigint        NOT NULL CONSTRAINT df_fe_ms_suma DEFAULT 0,
        con_duracion  int           NOT NULL CONSTRAINT df_fe_con_dur DEFAULT 0,
        ms_prom       int           NULL,
        ms_max        int           NULL,
        ultimo        datetime2(3)  NULL,
        CONSTRAINT pk_fe_ejecucion_dia PRIMARY KEY (dia, estado, etapa)
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_fe_ejecucion_dia_estado'
      AND object_id = OBJECT_ID(N'obs.fe_ejecucion_dia')
)
BEGIN
    CREATE INDEX ix_fe_ejecucion_dia_estado ON obs.fe_ejecucion_dia (estado, dia);
END;

-- Grano diario exclusivo para percentiles reales (evita MAX(ms_p95) entre subgrupos).
IF OBJECT_ID(N'obs.fe_latencia_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_latencia_dia (
        dia             date NOT NULL CONSTRAINT pk_fe_latencia_dia PRIMARY KEY,
        ejecuciones_ok  int  NOT NULL,
        ms_prom         int  NULL,
        ms_p50          int  NULL,
        ms_p95          int  NULL,
        ms_max          int  NULL
    );
END;

-- Causa raíz de errores del generador (sin PII).
IF OBJECT_ID(N'obs.fe_error_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_error_dia (
        dia                  date          NOT NULL,
        error_numero         int           NOT NULL,
        error_procedimiento  nvarchar(128) NOT NULL,
        etapa                varchar(60)   NOT NULL CONSTRAINT df_fe_err_etapa DEFAULT '',
        sucursal             int           NOT NULL CONSTRAINT df_fe_err_suc DEFAULT -1,
        casos                int           NOT NULL,
        ultimo               datetime2(3)  NULL,
        CONSTRAINT pk_fe_error_dia PRIMARY KEY (dia, error_numero, error_procedimiento, etapa, sucursal)
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_fe_error_dia_dia'
      AND object_id = OBJECT_ID(N'obs.fe_error_dia')
)
BEGIN
    CREATE INDEX ix_fe_error_dia_dia ON obs.fe_error_dia (dia);
END;

-- Snapshot acotado (top 50) de ejecuciones en PROCESANDO > 30 min sin OK posterior (cero PII).
IF OBJECT_ID(N'obs.fe_bloqueo_activo', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_bloqueo_activo (
        log_id          bigint       NOT NULL CONSTRAINT pk_fe_bloqueo_activo PRIMARY KEY,
        id_venta        int          NOT NULL,
        documento       varchar(255) NOT NULL,
        sucursal        int          NULL,
        etapa           varchar(60)  NOT NULL,
        fecha_inicio    datetime2(3) NOT NULL,
        min_en_proceso  int          NOT NULL,
        es_zombi        bit          NOT NULL, -- 0 = reciente (<= 24 h), 1 = histórico (> 24 h)
        actualizado     datetime2(3) NOT NULL CONSTRAINT df_fe_bloq_act DEFAULT SYSDATETIME()
    );
END;

-- Snapshot del estado del worker FE + configuración de automatización.
IF OBJECT_ID(N'obs.fe_worker_estado', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_worker_estado (
        worker_id        int          NOT NULL CONSTRAINT pk_fe_worker_estado PRIMARY KEY,
        estado           varchar(30)  NOT NULL,
        ultimo_contacto  datetime2(3) NULL,
        min_sin_latido   int          NULL,
        trabajo_id       int          NULL,
        spid             int          NULL,
        diario_activo    bit          NOT NULL CONSTRAINT df_fe_wrk_diario DEFAULT 0,
        diario_hora      char(5)      NULL,
        actualizado      datetime2(3) NOT NULL CONSTRAINT df_fe_wrk_act DEFAULT SYSDATETIME()
    );
END;

-- Solo cargas activas (FE_Carga.Activa = 1). nvarchar(150) alineado a FE_Portal real.
IF OBJECT_ID(N'obs.fe_portal_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_portal_dia (
        dia            date           NOT NULL,
        estado         nvarchar(150)  NOT NULL,
        procesamiento  nvarchar(150)  NOT NULL,
        casos          int            NOT NULL,
        importe        decimal(18,2)  NOT NULL CONSTRAINT df_fe_portal_imp DEFAULT 0,
        ultimo         date           NULL,
        CONSTRAINT pk_fe_portal_dia PRIMARY KEY (dia, estado, procesamiento)
    );
END;

IF OBJECT_ID(N'obs.fe_incidencia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_incidencia (
        dia            date           NOT NULL,
        firma_hash     char(64)       NOT NULL,
        firma          nvarchar(200)  NOT NULL,
        estado         nvarchar(150)  NOT NULL,
        procesamiento  nvarchar(150)  NOT NULL,
        casos          int            NOT NULL,
        importe        decimal(18,2)  NOT NULL CONSTRAINT df_fe_inc_imp DEFAULT 0,
        CONSTRAINT pk_fe_incidencia PRIMARY KEY (dia, firma_hash)
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_fe_incidencia_firma'
      AND object_id = OBJECT_ID(N'obs.fe_incidencia')
)
BEGIN
    CREATE INDEX ix_fe_incidencia_firma ON obs.fe_incidencia (firma_hash, dia);
END;

-- Detalle documental de cada incidencia activa (mismo grano que el portal, un
-- comprobante por fila). Permite abrir el motivo y ver qué comprobantes
-- corregir; comparte firma_hash con obs.fe_incidencia. Solo cargas Activa = 1.
IF OBJECT_ID(N'obs.fe_incidencia_doc', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_incidencia_doc (
        dia            date           NOT NULL,
        firma_hash     char(64)       NOT NULL,
        comprobante    varchar(40)    NOT NULL,
        tipo           char(2)        NOT NULL,
        codigo         nvarchar(100)  NULL,
        importe        decimal(18,2)  NOT NULL CONSTRAINT df_fe_inc_doc_imp DEFAULT 0,
        estado         nvarchar(150)  NOT NULL,
        procesamiento  nvarchar(150)  NOT NULL,
        CONSTRAINT pk_fe_incidencia_doc PRIMARY KEY (dia, firma_hash, tipo, comprobante)
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_fe_incidencia_doc_firma'
      AND object_id = OBJECT_ID(N'obs.fe_incidencia_doc')
)
BEGIN
    CREATE INDEX ix_fe_incidencia_doc_firma
        ON obs.fe_incidencia_doc (firma_hash, dia);
END;

IF OBJECT_ID(N'obs.fe_reenvio_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.fe_reenvio_dia (
        dia       date        NOT NULL,
        estado    varchar(30) NOT NULL,
        casos     int         NOT NULL,
        seg_prom  int         NULL,
        CONSTRAINT pk_fe_reenvio_dia PRIMARY KEY (dia, estado)
    );
END;

-- -----------------------------------------------------------------------------
-- Hechos SUNAT
-- -----------------------------------------------------------------------------
IF OBJECT_ID(N'obs.sunat_uso_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.sunat_uso_dia (
        dia           date         NOT NULL, -- fecha en America/Lima (convertida desde UTC)
        ruta          varchar(200) NOT NULL,
        metodo        varchar(10)  NOT NULL,
        codigo        smallint     NOT NULL,
        llamadas      int          NOT NULL,
        limitadas     int          NOT NULL CONSTRAINT df_uso_lim DEFAULT 0,
        ms_suma       bigint       NOT NULL CONSTRAINT df_uso_ms_suma DEFAULT 0,
        con_duracion  int          NOT NULL CONSTRAINT df_uso_con_dur DEFAULT 0,
        ms_prom       int          NULL,
        CONSTRAINT pk_sunat_uso_dia PRIMARY KEY (dia, ruta, metodo, codigo)
    );
END;

IF OBJECT_ID(N'obs.sunat_trabajo', N'U') IS NULL
BEGIN
    CREATE TABLE obs.sunat_trabajo (
        trabajo_id         bigint        NOT NULL CONSTRAINT pk_sunat_trabajo PRIMARY KEY,
        correlation_id     varchar(64)   NULL,
        aplicacion_origen  varchar(100)  NULL,
        estado             varchar(30)   NOT NULL,
        total              int           NULL,
        procesados         int           NULL,
        exitosos           int           NULL,
        errores            int           NULL,
        solicitado         datetime2(3)  NULL,
        inicio             datetime2(3)  NULL,
        fin                datetime2(3)  NULL
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_sunat_trabajo_estado'
      AND object_id = OBJECT_ID(N'obs.sunat_trabajo')
)
BEGIN
    CREATE INDEX ix_sunat_trabajo_estado ON obs.sunat_trabajo (estado, solicitado DESC);
END;

-- Causa raíz diaria de documentos fallidos (SunatApiTrabajoDetalle.ErrorTipo).
IF OBJECT_ID(N'obs.sunat_error_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.sunat_error_dia (
        dia         date        NOT NULL,
        error_tipo  varchar(50) NOT NULL,
        casos       int         NOT NULL,
        CONSTRAINT pk_sunat_error_dia PRIMARY KEY (dia, error_tipo)
    );
END;

-- -----------------------------------------------------------------------------
-- Hechos Libros / SIRE (P1; resumen en Torre P0)
-- -----------------------------------------------------------------------------
IF OBJECT_ID(N'obs.libro_ple', N'U') IS NULL
BEGIN
    CREATE TABLE obs.libro_ple (
        id_log      int          NOT NULL CONSTRAINT pk_libro_ple PRIMARY KEY,
        tipo        varchar(20)  NOT NULL,
        estado      varchar(50)  NOT NULL, -- alineado a LogGeneracionPLE.Estado varchar(50)
        inicio      datetime2(3) NULL,
        termino     datetime2(3) NULL,
        duracion_s  int          NULL
    );
END;

IF OBJECT_ID(N'obs.sire_carga', N'U') IS NULL
BEGIN
    CREATE TABLE obs.sire_carga (
        id_carga     int           NOT NULL CONSTRAINT pk_sire_carga PRIMARY KEY,
        tipo         nvarchar(50)  NOT NULL, -- alineado a SIRE_ControlCargas.TipoCarga nvarchar(50)
        periodo      varchar(6)    NULL,     -- AAAAMM (nullable si MesPeriodo/AnioPeriodo es NULL)
        estado       nvarchar(50)  NOT NULL, -- alineado a EstadoCarga nvarchar(50) (soporta 'Éxito')
        procesados   int           NULL,
        con_errores  int           NULL,
        fecha_carga  datetime2(3)  NULL,
        mensaje      nvarchar(400) NULL
    );
END;

-- -----------------------------------------------------------------------------
-- Hechos POS / Integración (PU_SynerPOS)
-- -----------------------------------------------------------------------------
IF OBJECT_ID(N'obs.pos_evento_backlog', N'U') IS NULL
BEGIN
    CREATE TABLE obs.pos_evento_backlog (
        dia          date         NOT NULL, -- snapshot diario para ver tendencia (crece vs drena)
        tipo         char(1)      NOT NULL,
        pendientes   int          NOT NULL,
        mas_antiguo  datetime2(3) NULL,
        dias_max     int          NULL,
        CONSTRAINT pk_pos_evento_backlog PRIMARY KEY (dia, tipo)
    );
END;

-- Snapshot actual de eventos EventoD pendientes (Estatus='P'): permite ver
-- qué artículo, campo y valor están esperando sincronización sin consultar el
-- linked server en el request web. `EventoD.ID` se repite entre eventos, así
-- que la clave única es `Sec` (secuencia del evento).
IF OBJECT_ID(N'obs.pos_evento_pendiente', N'U') IS NULL
BEGIN
    CREATE TABLE obs.pos_evento_pendiente (
        id            int           NULL,
        tipo          char(1)       NOT NULL,
        sec           int           NOT NULL,
        fecha_hora_s  datetime2(3)  NULL,
        llave         nvarchar(100) NOT NULL,
        parametro     nvarchar(80)  NOT NULL,
        valor         nvarchar(200) NULL,
        CONSTRAINT pk_pos_evento_pendiente PRIMARY KEY (sec)
    );
END
ELSE IF EXISTS (
    SELECT 1
    FROM sys.index_columns ic
    JOIN sys.indexes i
      ON i.object_id = ic.object_id AND i.index_id = ic.index_id
    JOIN sys.columns c
      ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.name = N'pk_pos_evento_pendiente'
      AND i.object_id = OBJECT_ID(N'obs.pos_evento_pendiente')
      AND c.name = N'id'
)
BEGIN
    -- Migración idempotente desde la primera versión (PK por `id` duplicado).
    DELETE FROM obs.pos_evento_pendiente;
    ALTER TABLE obs.pos_evento_pendiente DROP CONSTRAINT pk_pos_evento_pendiente;
    ALTER TABLE obs.pos_evento_pendiente ALTER COLUMN sec int NOT NULL;
    ALTER TABLE obs.pos_evento_pendiente ADD CONSTRAINT pk_pos_evento_pendiente PRIMARY KEY (sec);
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_pos_evento_pendiente_tipo_fecha'
      AND object_id = OBJECT_ID(N'obs.pos_evento_pendiente')
)
BEGIN
    CREATE INDEX ix_pos_evento_pendiente_tipo_fecha
        ON obs.pos_evento_pendiente (tipo, fecha_hora_s);
END;

IF OBJECT_ID(N'obs.pos_envio_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.pos_envio_dia (
        dia          date           NOT NULL,
        sucursal     varchar(10)    NOT NULL CONSTRAINT df_pos_suc DEFAULT 'ND',
        no_enviados  int            NOT NULL, -- líneas de los documentos pendientes
        documentos   int            NOT NULL CONSTRAINT df_pos_docs DEFAULT 0, -- comprobantes pendientes
        importe      decimal(18,2)  NOT NULL CONSTRAINT df_pos_imp  DEFAULT 0, -- total del documento (MAX(CrossTotal)) una vez
        CONSTRAINT pk_pos_envio_dia PRIMARY KEY (dia, sucursal)
    );
END;

-- Detalle simple por comprobante pendiente de envío (una fila por día,
-- sucursal y SerieNumero). Lo lee el drill-down de la vista POS desde el mart;
-- el request web nunca consulta el linked server. Mismo predicado y ventana
-- que obs.pos_envio_dia. El importe se toma UNA vez por documento
-- (MAX(CrossTotal)): MovSynerPos repite el total en cada línea.
IF OBJECT_ID(N'obs.pos_envio_doc', N'U') IS NULL
BEGIN
    CREATE TABLE obs.pos_envio_doc (
        dia           date           NOT NULL,
        sucursal      varchar(10)    NOT NULL CONSTRAINT df_pos_doc_suc DEFAULT 'ND',
        serie_numero  varchar(100)   NOT NULL,
        importe       decimal(18,2)  NOT NULL CONSTRAINT df_pos_doc_imp DEFAULT 0,
        CONSTRAINT pk_pos_envio_doc PRIMARY KEY (dia, sucursal, serie_numero)
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_pos_envio_doc_suc_dia'
      AND object_id = OBJECT_ID(N'obs.pos_envio_doc')
)
BEGIN
    CREATE INDEX ix_pos_envio_doc_suc_dia
        ON obs.pos_envio_doc (sucursal, dia);
END;

IF OBJECT_ID(N'obs.pos_firma', N'U') IS NULL
BEGIN
    CREATE TABLE obs.pos_firma (
        dia         date          NOT NULL,
        firma_hash  char(64)      NOT NULL,
        firma       nvarchar(200) NOT NULL,
        tipo        varchar(40)   NULL,
        eventos     int           NOT NULL,
        primera     datetime2(3)  NULL,
        ultima      datetime2(3)  NULL,
        CONSTRAINT pk_pos_firma PRIMARY KEY (dia, firma_hash)
    );
END;

-- Top 5 artículos (puArticulo) por firma y día: permite al usuario identificar
-- qué productos corrigen una firma no ruidosa sin exponer mensajes crudos.
IF OBJECT_ID(N'obs.pos_firma_articulo', N'U') IS NULL
BEGIN
    CREATE TABLE obs.pos_firma_articulo (
        dia          date          NOT NULL,
        firma_hash   char(64)      NOT NULL,
        pu_articulo  nvarchar(100) NOT NULL,
        eventos      int           NOT NULL,
        primera      datetime2(3)  NULL,
        ultima       datetime2(3)  NULL,
        CONSTRAINT pk_pos_firma_articulo PRIMARY KEY (dia, firma_hash, pu_articulo)
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_pos_firma_articulo_firma_dia'
      AND object_id = OBJECT_ID(N'obs.pos_firma_articulo')
)
BEGIN
    CREATE INDEX ix_pos_firma_articulo_firma_dia
        ON obs.pos_firma_articulo (firma_hash, dia);
END;

-- -----------------------------------------------------------------------------
-- Hechos Almacén (Rmand2 — P1)
-- -----------------------------------------------------------------------------
IF OBJECT_ID(N'obs.almacen_lote_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.almacen_lote_dia (
        dia           date        NOT NULL,
        estado        varchar(50) NOT NULL, -- alineado a entradaLote.estado varchar(50)
        lotes         int         NOT NULL,
        venc_pre2000  int         NOT NULL,
        venc_lejanos  int         NOT NULL,
        venc_nulos    int         NOT NULL,
        CONSTRAINT pk_almacen_lote_dia PRIMARY KEY (dia, estado)
    );
END;

IF OBJECT_ID(N'obs.acceso_login_dia', N'U') IS NULL
BEGIN
    CREATE TABLE obs.acceso_login_dia (
        dia       date NOT NULL CONSTRAINT pk_acceso_login_dia PRIMARY KEY,
        intentos  int  NOT NULL,
        fallos    int  NOT NULL
    );
END;

-- -----------------------------------------------------------------------------
-- Frescura (con salud ETL integrada) y Alertas (con MTTR y valor actual)
-- -----------------------------------------------------------------------------
IF OBJECT_ID(N'obs.frescura', N'U') IS NULL
BEGIN
    CREATE TABLE obs.frescura (
        fuente         sysname      NOT NULL CONSTRAINT pk_frescura PRIMARY KEY,
        proceso_etl    sysname      NOT NULL,
        ultimo         datetime2(3) NULL, -- siempre en America/Lima
        lag_min        int          NULL,
        umbral_min     int          NOT NULL,
        estado         varchar(10)  NOT NULL, -- ok | atrasado | sin_dato
        etl_estado     varchar(12)  NULL,     -- OK | ERROR | DEGRADADA
        etl_ultimo_ok  datetime2(3) NULL,
        actualizado    datetime2(3) NOT NULL CONSTRAINT df_frescura_act DEFAULT SYSDATETIME()
    );
END;

IF OBJECT_ID(N'obs.alerta_evento', N'U') IS NULL
BEGIN
    CREATE TABLE obs.alerta_evento (
        id                bigint IDENTITY(1,1) NOT NULL CONSTRAINT pk_alerta_evento PRIMARY KEY,
        clave             varchar(60)   NOT NULL,
        severidad         varchar(10)   NOT NULL,
        valor_actual      nvarchar(120) NULL,
        mensaje           nvarchar(500) NOT NULL,
        primera           datetime2(3)  NOT NULL CONSTRAINT df_alerta_prim DEFAULT SYSDATETIME(),
        ultima            datetime2(3)  NOT NULL CONSTRAINT df_alerta_ult DEFAULT SYSDATETIME(),
        resuelta_en       datetime2(3)  NULL, -- separada de ultima para medir MTTR exacto
        veces             int           NOT NULL CONSTRAINT df_alerta_veces DEFAULT 1,
        estado            varchar(12)   NOT NULL CONSTRAINT df_alerta_estado DEFAULT 'abierta',
        notificada        datetime2(3)  NULL,
        silenciada_hasta  datetime2(3)  NULL
    );
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ux_alerta_abierta'
      AND object_id = OBJECT_ID(N'obs.alerta_evento')
)
BEGIN
    CREATE UNIQUE INDEX ux_alerta_abierta ON obs.alerta_evento (clave) WHERE estado = 'abierta';
END;
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'ix_alerta_evento_estado_primera'
      AND object_id = OBJECT_ID(N'obs.alerta_evento')
)
BEGIN
    CREATE INDEX ix_alerta_evento_estado_primera ON obs.alerta_evento (estado, primera DESC);
END;
GO

-- -----------------------------------------------------------------------------
-- Normalización determinista de firmas (sin regex, sin PII)
-- -----------------------------------------------------------------------------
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
GO

-- -----------------------------------------------------------------------------
-- ETL de referencia 1: FE Ejecución + Latencia p50/p95 + Errores + Bloqueos + Worker
-- Ventana móvil de 2 días; limpia filas resueltas (WHEN NOT MATCHED BY SOURCE).
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_fe_ejecucion
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @inicio datetime2(3) = SYSDATETIME();
    DECLARE @desde date = COALESCE(
        (SELECT CAST(DATEADD(DAY, -1, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'fe_ejecucion'),
        CAST(DATEADD(DAY, -90, SYSDATETIME()) AS date));

    BEGIN TRY
        -- 1) Hecho diario (sin convertir DuracionMs NULL a 0)
        ;WITH agregado AS (
            SELECT CAST(FechaInicio AS date) AS dia,
                   Estado                    AS estado,
                   ISNULL(Etapa, '')         AS etapa,
                   COUNT_BIG(*)              AS ejecuciones,
                   SUM(CASE WHEN DuracionMs IS NOT NULL THEN CAST(DuracionMs AS bigint) ELSE 0 END) AS ms_suma,
                   SUM(CASE WHEN DuracionMs IS NOT NULL THEN 1 ELSE 0 END) AS con_duracion,
                   CAST(AVG(CAST(DuracionMs AS bigint)) AS int) AS ms_prom,
                   MAX(DuracionMs)           AS ms_max,
                   MAX(FechaInicio)          AS ultimo
            FROM PUnidas.dbo.SPPUFE_EjecucionLog
            WHERE FechaInicio >= @desde
            GROUP BY CAST(FechaInicio AS date), Estado, ISNULL(Etapa, '')
        )
        MERGE obs.fe_ejecucion_dia AS dst
        USING agregado AS src
           ON dst.dia = src.dia AND dst.estado = src.estado AND dst.etapa = src.etapa
        WHEN MATCHED THEN UPDATE SET
             ejecuciones  = src.ejecuciones,
             ms_suma      = src.ms_suma,
             con_duracion = src.con_duracion,
             ms_prom      = src.ms_prom,
             ms_max       = src.ms_max,
             ultimo       = src.ultimo
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, estado, etapa, ejecuciones, ms_suma, con_duracion, ms_prom, ms_max, ultimo)
             VALUES (src.dia, src.estado, src.etapa, src.ejecuciones, src.ms_suma,
                     src.con_duracion, src.ms_prom, src.ms_max, src.ultimo)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde THEN DELETE;

        DECLARE @filas int = @@ROWCOUNT;

        -- 2) Latencia diaria real (p50 / p95 sobre Estado='OK' AND DuracionMs IS NOT NULL)
        ;WITH base AS (
            SELECT CAST(FechaInicio AS date) AS dia,
                   CAST(DuracionMs AS float) AS ms
            FROM PUnidas.dbo.SPPUFE_EjecucionLog
            WHERE FechaInicio >= @desde
              AND Estado = 'OK'
              AND DuracionMs IS NOT NULL
        ), lat AS (
            SELECT DISTINCT dia,
                   COUNT_BIG(*) OVER (PARTITION BY dia) AS ejecuciones_ok,
                   CAST(AVG(ms) OVER (PARTITION BY dia) AS int) AS ms_prom,
                   CAST(PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY ms) OVER (PARTITION BY dia) AS int) AS ms_p50,
                   CAST(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY ms) OVER (PARTITION BY dia) AS int) AS ms_p95,
                   CAST(MAX(ms) OVER (PARTITION BY dia) AS int) AS ms_max
            FROM base
        )
        MERGE obs.fe_latencia_dia AS dst
        USING lat AS src ON dst.dia = src.dia
        WHEN MATCHED THEN UPDATE SET
             ejecuciones_ok = src.ejecuciones_ok, ms_prom = src.ms_prom,
             ms_p50 = src.ms_p50, ms_p95 = src.ms_p95, ms_max = src.ms_max
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, ejecuciones_ok, ms_prom, ms_p50, ms_p95, ms_max)
             VALUES (src.dia, src.ejecuciones_ok, src.ms_prom, src.ms_p50, src.ms_p95, src.ms_max)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde THEN DELETE;

        -- 3) Causa raíz de errores del generador
        ;WITH errs AS (
            SELECT CAST(FechaInicio AS date)                 AS dia,
                   ISNULL(ErrorNumero, 0)                    AS error_numero,
                   ISNULL(ErrorProcedimiento, N'(sin proc)') AS error_procedimiento,
                   ISNULL(Etapa, '')                         AS etapa,
                   ISNULL(Sucursal, -1)                      AS sucursal,
                   COUNT_BIG(*)                              AS casos,
                   MAX(FechaInicio)                          AS ultimo
            FROM PUnidas.dbo.SPPUFE_EjecucionLog
            WHERE Estado = 'ERROR' AND FechaInicio >= @desde
            GROUP BY CAST(FechaInicio AS date), ISNULL(ErrorNumero, 0),
                     ISNULL(ErrorProcedimiento, N'(sin proc)'), ISNULL(Etapa, ''), ISNULL(Sucursal, -1)
        )
        MERGE obs.fe_error_dia AS dst
        USING errs AS src
           ON dst.dia = src.dia
          AND dst.error_numero = src.error_numero
          AND dst.error_procedimiento = src.error_procedimiento
          AND dst.etapa = src.etapa
          AND dst.sucursal = src.sucursal
        WHEN MATCHED THEN UPDATE SET casos = src.casos, ultimo = src.ultimo
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, error_numero, error_procedimiento, etapa, sucursal, casos, ultimo)
             VALUES (src.dia, src.error_numero, src.error_procedimiento, src.etapa,
                     src.sucursal, src.casos, src.ultimo)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde THEN DELETE;

        -- 4) Snapshot de bloqueos activos y zombis en PROCESANDO (> 30 min sin OK posterior)
        BEGIN TRAN;
            DELETE FROM obs.fe_bloqueo_activo;
            INSERT obs.fe_bloqueo_activo
                (log_id, id_venta, documento, sucursal, etapa, fecha_inicio, min_en_proceso, es_zombi)
            SELECT TOP (50)
                   p.LogID, p.IDVenta, ISNULL(p.Documento, ''), p.Sucursal, ISNULL(p.Etapa, ''),
                   p.FechaInicio, DATEDIFF(MINUTE, p.FechaInicio, SYSDATETIME()),
                   CASE WHEN p.FechaInicio < DATEADD(HOUR, -24, SYSDATETIME()) THEN 1 ELSE 0 END
            FROM PUnidas.dbo.SPPUFE_EjecucionLog p
            WHERE p.Estado = 'PROCESANDO'
              AND p.FechaInicio < DATEADD(MINUTE, -30, SYSDATETIME())
              AND NOT EXISTS (
                  SELECT 1 FROM PUnidas.dbo.SPPUFE_EjecucionLog ok
                  WHERE ok.IDVenta = p.IDVenta AND ok.Estado = 'OK' AND ok.LogID > p.LogID
              )
            ORDER BY CASE WHEN p.FechaInicio < DATEADD(HOUR, -24, SYSDATETIME()) THEN 1 ELSE 0 END ASC,
                     p.FechaInicio ASC;
        COMMIT TRAN;

        -- 5) Snapshot de FE_Worker + FE_Automatizacion
        ;WITH wrk AS (
            SELECT w.ID AS worker_id, w.Estado AS estado, w.UltimoContacto AS ultimo_contacto,
                   CASE WHEN w.UltimoContacto IS NULL THEN NULL
                        ELSE DATEDIFF(MINUTE, w.UltimoContacto, SYSDATETIME()) END AS min_sin_latido,
                   w.TrabajoID AS trabajo_id, w.SPID AS spid,
                   ISNULL(a.DiarioActivo, 0) AS diario_activo, a.DiarioHora AS diario_hora
            FROM PUnidas.dbo.FE_Worker w
            OUTER APPLY (SELECT TOP (1) DiarioActivo, DiarioHora FROM PUnidas.dbo.FE_Automatizacion ORDER BY ID DESC) a
        )
        MERGE obs.fe_worker_estado AS dst
        USING wrk AS src ON dst.worker_id = src.worker_id
        WHEN MATCHED THEN UPDATE SET
             estado = src.estado, ultimo_contacto = src.ultimo_contacto,
             min_sin_latido = src.min_sin_latido, trabajo_id = src.trabajo_id,
             spid = src.spid, diario_activo = src.diario_activo,
             diario_hora = src.diario_hora, actualizado = SYSDATETIME()
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (worker_id, estado, ultimo_contacto, min_sin_latido, trabajo_id, spid, diario_activo, diario_hora)
             VALUES (src.worker_id, src.estado, src.ultimo_contacto, src.min_sin_latido,
                     src.trabajo_id, src.spid, src.diario_activo, src.diario_hora);

        MERGE obs.watermark AS w
        USING (SELECT 'fe_ejecucion' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = CAST(SYSDATETIME() AS date), actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, CAST(SYSDATETIME() AS date));

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('fe_ejecucion', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRAN;
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('fe_ejecucion', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', ERROR_MESSAGE());
        THROW;
    END CATCH
END;
GO

-- -----------------------------------------------------------------------------
-- ETL de referencia 2: FE Portal + Incidencias (SIEMPRE filtrado por FE_Carga.Activa = 1)
-- Ventana móvil de 14 días para reflejar recargas de días previos; borra filas superseded.
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_fe_portal
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @inicio datetime2(3) = SYSDATETIME();
    DECLARE @desde date = COALESCE(
        (SELECT CAST(DATEADD(DAY, -14, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'fe_portal'),
        CAST(DATEADD(DAY, -120, SYSDATETIME()) AS date));

    BEGIN TRY
        ;WITH portal AS (
            SELECT CAST(p.Emision AS date)                                           AS dia,
                   ISNULL(NULLIF(LTRIM(RTRIM(p.Estado)), N''), N'(sin estado)')      AS estado,
                   ISNULL(NULLIF(LTRIM(RTRIM(p.Procesamiento)), N''), N'(sin proc)') AS procesamiento,
                   COUNT_BIG(*)                                                      AS casos,
                   CAST(SUM(ISNULL(p.Total, 0)) AS decimal(18,2))                    AS importe,
                   MAX(p.Emision)                                                    AS ultimo
            FROM PUnidas.dbo.FE_Portal p
            JOIN PUnidas.dbo.FE_Carga c ON c.ID = p.CargaID
            WHERE c.Activa = 1 AND p.Emision >= @desde
            GROUP BY CAST(p.Emision AS date),
                     ISNULL(NULLIF(LTRIM(RTRIM(p.Estado)), N''), N'(sin estado)'),
                     ISNULL(NULLIF(LTRIM(RTRIM(p.Procesamiento)), N''), N'(sin proc)')
        )
        MERGE obs.fe_portal_dia AS dst
        USING portal AS src
           ON dst.dia = src.dia AND dst.estado = src.estado AND dst.procesamiento = src.procesamiento
        WHEN MATCHED THEN UPDATE SET casos = src.casos, importe = src.importe, ultimo = src.ultimo
        WHEN NOT MATCHED BY TARGET THEN INSERT (dia, estado, procesamiento, casos, importe, ultimo)
             VALUES (src.dia, src.estado, src.procesamiento, src.casos, src.importe, src.ultimo)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde THEN DELETE;

        DECLARE @filas int = @@ROWCOUNT;

        ;WITH origen AS (
            SELECT CAST(p.Emision AS date) AS dia,
                   obs.fn_firma(COALESCE(
                       CASE WHEN ISJSON(p.Respuesta) = 1 THEN JSON_VALUE(p.Respuesta, '$[0].message') END,
                       NULLIF(LTRIM(RTRIM(p.Respuesta)), N''),
                       NULLIF(LTRIM(RTRIM(p.Observacion)), N''),
                       N'(sin respuesta)')) AS firma,
                   ISNULL(NULLIF(LTRIM(RTRIM(p.Estado)), N''), N'(sin estado)')      AS estado,
                   ISNULL(NULLIF(LTRIM(RTRIM(p.Procesamiento)), N''), N'(sin proc)') AS procesamiento,
                   ISNULL(p.Total, 0) AS importe
            FROM PUnidas.dbo.FE_Portal p
            JOIN PUnidas.dbo.FE_Carga c ON c.ID = p.CargaID
            WHERE c.Activa = 1 AND p.Emision >= @desde
              AND (p.Estado IN (N'Incidencia', N'Excepción')
                   OR p.Procesamiento LIKE N'%Incidencia%'
                   OR p.Procesamiento LIKE N'%Excepci%')
        ), inc AS (
            SELECT dia,
                   CONVERT(char(64), HASHBYTES('SHA2_256', firma), 2) AS firma_hash,
                   firma, MIN(estado) AS estado, MIN(procesamiento) AS procesamiento,
                   COUNT_BIG(*) AS casos, CAST(SUM(importe) AS decimal(18,2)) AS importe
            FROM origen
            GROUP BY dia, firma
        )
        MERGE obs.fe_incidencia AS dst
        USING inc AS src ON dst.dia = src.dia AND dst.firma_hash = src.firma_hash
        WHEN MATCHED THEN UPDATE SET
             firma = src.firma, estado = src.estado, procesamiento = src.procesamiento,
             casos = src.casos, importe = src.importe
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, firma_hash, firma, estado, procesamiento, casos, importe)
             VALUES (src.dia, src.firma_hash, src.firma, src.estado, src.procesamiento,
                     src.casos, src.importe)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde THEN DELETE;

        ;WITH origen_doc AS (
            SELECT CAST(p.Emision AS date) AS dia,
                   obs.fn_firma(COALESCE(
                       CASE WHEN ISJSON(p.Respuesta) = 1 THEN JSON_VALUE(p.Respuesta, '$[0].message') END,
                       NULLIF(LTRIM(RTRIM(p.Respuesta)), N''),
                       NULLIF(LTRIM(RTRIM(p.Observacion)), N''),
                       N'(sin respuesta)')) AS firma,
                   ISNULL(NULLIF(LTRIM(RTRIM(p.Estado)), N''), N'(sin estado)')      AS estado,
                   ISNULL(NULLIF(LTRIM(RTRIM(p.Procesamiento)), N''), N'(sin proc)') AS procesamiento,
                   ISNULL(p.Comprobante, '') AS comprobante,
                   ISNULL(p.Tipo, '')        AS tipo,
                   p.Codigo                  AS codigo,
                   ISNULL(p.Total, 0)        AS importe
            FROM PUnidas.dbo.FE_Portal p
            JOIN PUnidas.dbo.FE_Carga c ON c.ID = p.CargaID
            WHERE c.Activa = 1 AND p.Emision >= @desde
              AND (p.Estado IN (N'Incidencia', N'Excepción')
                   OR p.Procesamiento LIKE N'%Incidencia%'
                   OR p.Procesamiento LIKE N'%Excepci%')
        ), doc AS (
            SELECT dia,
                   CONVERT(char(64), HASHBYTES('SHA2_256', firma), 2) AS firma_hash,
                   comprobante,
                   tipo,
                   MAX(codigo) AS codigo,
                   CAST(SUM(importe) AS decimal(18,2)) AS importe,
                   MIN(estado) AS estado,
                   MIN(procesamiento) AS procesamiento
            FROM origen_doc
            GROUP BY dia, firma, comprobante, tipo
        )
        MERGE obs.fe_incidencia_doc AS dst
        USING doc AS src
           ON dst.dia = src.dia AND dst.firma_hash = src.firma_hash
          AND dst.tipo = src.tipo AND dst.comprobante = src.comprobante
        WHEN MATCHED THEN UPDATE SET
             codigo = src.codigo, importe = src.importe,
             estado = src.estado, procesamiento = src.procesamiento
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, firma_hash, comprobante, tipo, codigo, importe, estado, procesamiento)
             VALUES (src.dia, src.firma_hash, src.comprobante, src.tipo,
                     src.codigo, src.importe, src.estado, src.procesamiento)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde THEN DELETE;

        MERGE obs.watermark AS w
        USING (SELECT 'fe_portal' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = CAST(SYSDATETIME() AS date), actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, CAST(SYSDATETIME() AS date));

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('fe_portal', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('fe_portal', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', ERROR_MESSAGE());
        THROW;
    END CATCH
END;
GO

-- -----------------------------------------------------------------------------
-- ETL FE Reenvío (K05): reenvíos y revisiones manuales por día y estado (7 días)
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_fe_reenvio
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @inicio datetime2(3) = SYSDATETIME();
    DECLARE @desde date = COALESCE(
        (SELECT CAST(DATEADD(DAY, -7, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'fe_reenvio'),
        CAST(DATEADD(DAY, -120, SYSDATETIME()) AS date));

    BEGIN TRY
        ;WITH origen AS (
            SELECT CAST(r.Creado AS date) AS dia,
                   LEFT(ISNULL(NULLIF(LTRIM(RTRIM(r.Estado)), ''), 'SIN_ESTADO'), 30) AS estado,
                   CASE WHEN r.Inicio IS NOT NULL
                        THEN DATEDIFF(SECOND, r.Inicio, ISNULL(r.Fin, SYSDATETIME()))
                   END AS seg
            FROM PUnidas.dbo.FE_Reenvio r
            WHERE r.Creado >= @desde
        ), agr AS (
            SELECT dia,
                   estado,
                   CAST(COUNT_BIG(*) AS int) AS casos,
                   CAST(AVG(CAST(seg AS bigint)) AS int) AS seg_prom
            FROM origen
            GROUP BY dia, estado
        )
        MERGE obs.fe_reenvio_dia AS dst
        USING agr AS src
           ON dst.dia = src.dia AND dst.estado = src.estado
        WHEN MATCHED THEN UPDATE SET
             casos = src.casos,
             seg_prom = src.seg_prom
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, estado, casos, seg_prom)
             VALUES (src.dia, src.estado, src.casos, src.seg_prom)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde THEN DELETE;

        DECLARE @filas int = @@ROWCOUNT;

        MERGE obs.watermark AS w
        USING (SELECT 'fe_reenvio' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = CAST(SYSDATETIME() AS date), actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, CAST(SYSDATETIME() AS date));

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('fe_reenvio', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('fe_reenvio', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
        THROW;
    END CATCH
END;
GO

-- -----------------------------------------------------------------------------
-- ETL SUNAT (K06 + K07):
--   * sunat_uso_dia: ventana 2 días en Lima, convertida a límites UTC.
--   * sunat_trabajo + sunat_error_dia: ventana 2 días por FechaSolicitud.
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_sunat
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @inicio datetime2(3) = SYSDATETIME();
    DECLARE @hoy date = CAST(SYSDATETIME() AS date);
    DECLARE @hasta date = DATEADD(DAY, 1, @hoy);
    DECLARE @desde date = COALESCE(
        (SELECT CAST(DATEADD(DAY, -2, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'sunat_uso'),
        DATEADD(DAY, -2, @hoy));
    DECLARE @desde_trab date = COALESCE(
        (SELECT CAST(DATEADD(DAY, -2, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'sunat_trabajo'),
        DATEADD(DAY, -2, @hoy));
    DECLARE @desde_utc datetime2(3) = CAST(
        (CAST(@desde AS datetime2(3)) AT TIME ZONE 'SA Pacific Standard Time' AT TIME ZONE 'UTC') AS datetime2(3));
    DECLARE @hasta_utc datetime2(3) = CAST(
        (CAST(@hasta AS datetime2(3)) AT TIME ZONE 'SA Pacific Standard Time' AT TIME ZONE 'UTC') AS datetime2(3));
    DECLARE @filas_uso int = 0;
    DECLARE @filas_trabajo int = 0;

    BEGIN TRY
        -- 1) Uso HTTP por día Lima, ruta, método y código HTTP
        ;WITH uso AS (
            SELECT CAST(
                       (FechaSolicitudUtc AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time')
                       AS date) AS dia,
                   LEFT(ISNULL(Ruta, ''), 200) AS ruta,
                   LEFT(ISNULL(MetodoHTTP, ''), 10) AS metodo,
                   CAST(ISNULL(CodigoHTTP, 0) AS smallint) AS codigo,
                   CAST(COUNT_BIG(*) AS int) AS llamadas,
                   CAST(SUM(CASE WHEN FueLimitada = 1 THEN 1 ELSE 0 END) AS int) AS limitadas,
                   SUM(CASE WHEN DuracionMs IS NOT NULL THEN CAST(DuracionMs AS bigint) ELSE 0 END) AS ms_suma,
                   CAST(SUM(CASE WHEN DuracionMs IS NOT NULL THEN 1 ELSE 0 END) AS int) AS con_duracion,
                   CAST(AVG(CAST(DuracionMs AS bigint)) AS int) AS ms_prom
            FROM PUnidas.dbo.SunatApiUsoHttp
            WHERE FechaSolicitudUtc >= @desde_utc
              AND FechaSolicitudUtc <  @hasta_utc
            GROUP BY CAST(
                         (FechaSolicitudUtc AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time')
                         AS date),
                     LEFT(ISNULL(Ruta, ''), 200),
                     LEFT(ISNULL(MetodoHTTP, ''), 10),
                     CAST(ISNULL(CodigoHTTP, 0) AS smallint)
        )
        MERGE obs.sunat_uso_dia AS dst
        USING uso AS src
           ON dst.dia = src.dia
          AND dst.ruta = src.ruta
          AND dst.metodo = src.metodo
          AND dst.codigo = src.codigo
        WHEN MATCHED THEN UPDATE SET
             llamadas = src.llamadas,
             limitadas = src.limitadas,
             ms_suma = src.ms_suma,
             con_duracion = src.con_duracion,
             ms_prom = src.ms_prom
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, ruta, metodo, codigo, llamadas, limitadas, ms_suma, con_duracion, ms_prom)
             VALUES (src.dia, src.ruta, src.metodo, src.codigo, src.llamadas,
                     src.limitadas, src.ms_suma, src.con_duracion, src.ms_prom)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde AND dst.dia < @hasta THEN DELETE;
        SET @filas_uso = @@ROWCOUNT;

        -- 2) Trabajos SUNAT (clave TrabajoID)
        ;WITH trabajos AS (
            SELECT t.TrabajoID AS trabajo_id,
                   LEFT(NULLIF(LTRIM(RTRIM(t.CorrelationID)), ''), 64) AS correlation_id,
                   LEFT(NULLIF(LTRIM(RTRIM(t.AplicacionOrigen)), ''), 100) AS aplicacion_origen,
                   LEFT(ISNULL(NULLIF(LTRIM(RTRIM(t.Estado)), ''), 'DESCONOCIDO'), 30) AS estado,
                   TRY_CONVERT(int, t.Total) AS total,
                   TRY_CONVERT(int, t.Procesados) AS procesados,
                   TRY_CONVERT(int, t.Exitosos) AS exitosos,
                   TRY_CONVERT(int, t.Errores) AS errores,
                   TRY_CONVERT(datetime2(3), t.FechaSolicitud) AS solicitado,
                   TRY_CONVERT(datetime2(3), t.FechaInicio) AS inicio,
                   TRY_CONVERT(datetime2(3), t.FechaFin) AS fin
            FROM PUnidas.dbo.SunatApiTrabajo t
            WHERE t.FechaSolicitud >= @desde_trab
              AND t.FechaSolicitud <  @hasta
        )
        MERGE obs.sunat_trabajo AS dst
        USING trabajos AS src
           ON dst.trabajo_id = src.trabajo_id
        WHEN MATCHED THEN UPDATE SET
             correlation_id = src.correlation_id,
             aplicacion_origen = src.aplicacion_origen,
             estado = src.estado,
             total = src.total,
             procesados = src.procesados,
             exitosos = src.exitosos,
             errores = src.errores,
             solicitado = src.solicitado,
             inicio = src.inicio,
             fin = src.fin
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (trabajo_id, correlation_id, aplicacion_origen, estado, total,
              procesados, exitosos, errores, solicitado, inicio, fin)
             VALUES (src.trabajo_id, src.correlation_id, src.aplicacion_origen, src.estado,
                     src.total, src.procesados, src.exitosos, src.errores,
                     src.solicitado, src.inicio, src.fin);
        SET @filas_trabajo = @@ROWCOUNT;

        -- 3) Causa raíz diaria de documentos fallidos (ErrorTipo)
        ;WITH errores AS (
            SELECT CAST(t.FechaSolicitud AS date) AS dia,
                   LEFT(ISNULL(NULLIF(LTRIM(RTRIM(CAST(d.ErrorTipo AS varchar(50)))), ''), 'SIN_CLASIFICAR'), 50) AS error_tipo,
                   CAST(COUNT_BIG(*) AS int) AS casos
            FROM PUnidas.dbo.SunatApiTrabajoDetalle d
            JOIN PUnidas.dbo.SunatApiTrabajo t ON t.TrabajoID = d.TrabajoID
            WHERE (d.Estado <> 'OK' OR d.ErrorTipo IS NOT NULL)
              AND t.FechaSolicitud >= @desde_trab
              AND t.FechaSolicitud <  @hasta
            GROUP BY CAST(t.FechaSolicitud AS date),
                     LEFT(ISNULL(NULLIF(LTRIM(RTRIM(CAST(d.ErrorTipo AS varchar(50)))), ''), 'SIN_CLASIFICAR'), 50)
        )
        MERGE obs.sunat_error_dia AS dst
        USING errores AS src
           ON dst.dia = src.dia AND dst.error_tipo = src.error_tipo
        WHEN MATCHED THEN UPDATE SET casos = src.casos
        WHEN NOT MATCHED BY TARGET THEN INSERT (dia, error_tipo, casos)
             VALUES (src.dia, src.error_tipo, src.casos)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde_trab AND dst.dia < @hasta THEN DELETE;
        SET @filas_trabajo = @filas_trabajo + @@ROWCOUNT;

        MERGE obs.watermark AS w
        USING (SELECT 'sunat_uso' AS fuente UNION ALL SELECT 'sunat_trabajo') AS s
           ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('sunat_uso', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas_uso, 'OK');
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('sunat_trabajo', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas_trabajo, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('sunat_uso', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('sunat_trabajo', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
        THROW;
    END CATCH
END;
GO

-- -----------------------------------------------------------------------------
-- ETL POS / Integración (K09): backlog EventoD, no enviados MovSynerPos y
-- firmas SynerLogPU. Cada bloque aísla el linked server para que un fallo
-- puntual no impida cargar los otros hechos.
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_pos
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @hoy date = CAST(SYSDATETIME() AS date);
    DECLARE @hasta date = DATEADD(DAY, 1, @hoy);
    DECLARE @inicio datetime2(3);
    DECLARE @filas int;
    DECLARE @desde_envio date;
    DECLARE @desde_firma datetime2(3);
    DECLARE @hasta_firma datetime2(3) = CAST(@hasta AS datetime2(3));

    -- 1) Snapshot diario del backlog EventoD + detalle de pendientes
    SET @inicio = SYSDATETIME();
    BEGIN TRY
        SELECT ID,
               CAST(ISNULL(Tipo, '?') AS char(1)) AS tipo,
               Sec,
               FechaHoraS AS fecha_hora_s,
               LEFT(ISNULL(CAST(Llave AS nvarchar(4000)), N''), 100) AS llave,
               LEFT(ISNULL(CAST(Parametro AS nvarchar(4000)), N''), 80) AS parametro,
               LEFT(ISNULL(CAST(Valor AS nvarchar(4000)), N''), 200) AS valor
        INTO #evento_pendiente
        FROM [172.0.2.162].[PU_SynerPOS].[dbo].[EventoD]
        WHERE Estatus = 'P';

        ;WITH snap AS (
            SELECT @hoy AS dia,
                   tipo,
                   CAST(COUNT_BIG(*) AS int) AS pendientes,
                   MIN(fecha_hora_s) AS mas_antiguo,
                   DATEDIFF(DAY, MIN(fecha_hora_s), SYSDATETIME()) AS dias_max
            FROM #evento_pendiente
            GROUP BY tipo
        )
        MERGE obs.pos_evento_backlog AS dst
        USING snap AS src
           ON dst.dia = src.dia AND dst.tipo = src.tipo
        WHEN MATCHED THEN UPDATE SET
             pendientes = src.pendientes,
             mas_antiguo = src.mas_antiguo,
             dias_max = src.dias_max
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, tipo, pendientes, mas_antiguo, dias_max)
             VALUES (src.dia, src.tipo, src.pendientes, src.mas_antiguo, src.dias_max)
        WHEN NOT MATCHED BY SOURCE AND dst.dia = @hoy THEN DELETE;
        SET @filas = @@ROWCOUNT;

        MERGE obs.pos_evento_pendiente AS dst
        USING #evento_pendiente AS src
           ON dst.sec = src.sec
        WHEN MATCHED THEN UPDATE SET
             id = src.id,
             tipo = src.tipo,
             fecha_hora_s = src.fecha_hora_s,
             llave = src.llave,
             parametro = src.parametro,
             valor = src.valor
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (id, tipo, sec, fecha_hora_s, llave, parametro, valor)
             VALUES (src.id, src.tipo, src.sec, src.fecha_hora_s,
                     src.llave, src.parametro, src.valor)
        WHEN NOT MATCHED BY SOURCE THEN DELETE;
        SET @filas += @@ROWCOUNT;

        DROP TABLE #evento_pendiente;

        MERGE obs.watermark AS w
        USING (SELECT 'pos_backlog' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('pos_backlog', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('pos_backlog', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
    END CATCH;

    -- 2) No enviados a Intelisis por día/sucursal + detalle por comprobante
    --    "No enviado" = documento de MovSynerPos del período que NO existe en
    --    PUnidas.dbo.Venta, con la misma llave que la pestaña SynerPos
    --    (tipo + ReceiptNumber derivado de MovID/MapaUbicacion + fecha de emisión).
    --    EnviadoIntelisis no sirve: el POS no la mantiene (99,7% NULL, nunca
    --    '1') y deja como "pendientes" comprobantes ya CONCLUIDOs en Intelisis.
    --    MovSynerPos tiene una fila por línea y repite CrossTotal en cada una:
    --    se deduplica por (dia, tipo, serie_numero) y se toma MAX(CrossTotal)
    --    una sola vez. El linked server se materializa en #mov_raw antes de
    --    cruzar contra #vtas (con PK) para evitar planes distribuidos lentos.
    --    La sucursal real va en el prefijo del SerieNumero (B/F + MapaUbicacion);
    --    MovSynerPos.Sucursal llega fijo en '104' desde el POS.
    --    Despliegue: tras aplicar este cambio, ejecutar:
    --      TRUNCATE TABLE obs.pos_envio_dia;
    --      TRUNCATE TABLE obs.pos_envio_doc;
    --      DELETE FROM obs.watermark WHERE fuente = 'pos_envio';
    --      EXEC obs.sp_refresh_pos;
    SET @inicio = SYSDATETIME();
    BEGIN TRY
        SET @desde_envio = COALESCE(
            (SELECT CAST(DATEADD(DAY, -7, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'pos_envio'),
            CAST(DATEADD(DAY, -90, SYSDATETIME()) AS date));

        -- Documentos de Intelisis en la ventana (llave dia + tipo + ReceiptNumber).
        DROP TABLE IF EXISTS #vtas;
        CREATE TABLE #vtas (
            dia     date          NOT NULL,
            tipo    varchar(20)   NOT NULL,
            receipt varchar(100)  NOT NULL,
            CONSTRAINT pk_tmp_vtas PRIMARY KEY CLUSTERED (dia, tipo, receipt)
        );
        INSERT #vtas (dia, tipo, receipt)
        SELECT DISTINCT
               CAST(V.FechaEmision AS date),
               CASE
                 WHEN V.Mov = 'SE-Factura'      THEN 'FACTURA'
                 WHEN V.Mov = 'SE-Nota Credito' THEN 'NOTA DE CREDITO'
                 ELSE 'BOLETA'
               END,
               LEFT(
                 CASE
                   WHEN V.Mov = 'SE-Factura' THEN 'F'
                   WHEN V.Mov = 'SE-Nota Credito'
                        AND STUFF(V.MovID, 1, CHARINDEX('-', V.MovID), '') LIKE 'F%' THEN 'F'
                   ELSE 'B'
                 END
                 + COALESCE(S.MapaUbicacion, CAST(S.Sucursal AS VARCHAR(10)))
                 + '-' + RIGHT('00000000' + STUFF(
                     STUFF(V.MovID, 1, CHARINDEX('-', V.MovID), ''),
                     1,
                     PATINDEX('%[0-9]%',
                       STUFF(V.MovID, 1, CHARINDEX('-', V.MovID), '') + '0') - 1,
                     ''
                   ), 8),
                 100
               )
        FROM PUnidas.dbo.Venta V WITH (NOLOCK)
        JOIN PUnidas.dbo.Sucursal S WITH (NOLOCK) ON V.Sucursal = S.Sucursal
        WHERE V.Empresa = 'PU'
          AND V.Mov IN ('SE-Boleta', 'SE-Factura', 'SE-Nota Credito')
          AND V.MovID IS NOT NULL
          AND CHARINDEX('-', V.MovID) > 0
          AND V.FechaEmision >= @desde_envio
          AND V.FechaEmision <  @hasta;

        -- Un solo viaje puro al linked server (sin JOINs locales) materializado en tempdb.
        DROP TABLE IF EXISTS #mov_raw;
        CREATE TABLE #mov_raw (
            dia          date          NOT NULL,
            tipo         varchar(20)   NOT NULL,
            serie_numero varchar(100)  NOT NULL,
            sucursal_mov varchar(10)   NULL,
            lineas       int           NOT NULL,
            importe      decimal(18,2) NOT NULL
        );
        INSERT #mov_raw (dia, tipo, serie_numero, sucursal_mov, lineas, importe)
        SELECT CAST(FechaDocumento AS date) AS dia,
               LEFT(UPPER(LTRIM(RTRIM(ISNULL(TipoDocumento, '')))), 20) AS tipo,
               LEFT(LTRIM(RTRIM(SerieNumero)), 100) AS serie_numero,
               MAX(LEFT(NULLIF(LTRIM(RTRIM(Sucursal)), ''), 10)) AS sucursal_mov,
               CAST(COUNT_BIG(*) AS int) AS lineas,
               CAST(MAX(ISNULL(CrossTotal, 0)) AS decimal(18,2)) AS importe
        FROM [172.0.2.162].[PU_SynerPOS].[dbo].[MovSynerPos]
        WHERE FechaDocumento >= @desde_envio
          AND FechaDocumento <  @hasta
          AND NULLIF(LTRIM(RTRIM(SerieNumero)), '') IS NOT NULL
        GROUP BY CAST(FechaDocumento AS date),
                 LEFT(UPPER(LTRIM(RTRIM(ISNULL(TipoDocumento, '')))), 20),
                 LEFT(LTRIM(RTRIM(SerieNumero)), 100);

        -- Cruce 100% local en tempdb contra #vtas y Sucursal.MapaUbicacion.
        DROP TABLE IF EXISTS #pos_envio;
        ;WITH docs_mov AS (
            SELECT dia, tipo, serie_numero, sucursal_mov, lineas, importe,
                   CASE WHEN CHARINDEX('-', serie_numero) > 1
                        THEN SUBSTRING(
                               LEFT(serie_numero, CHARINDEX('-', serie_numero) - 1),
                               2, 10)
                   END AS mapa
            FROM #mov_raw
        )
        SELECT dm.dia,
               LEFT(COALESCE(CAST(s.Sucursal AS varchar(10)), NULLIF(dm.sucursal_mov, ''), 'ND'), 10) AS sucursal,
               dm.serie_numero,
               dm.lineas,
               dm.importe
        INTO #pos_envio
        FROM docs_mov dm
        LEFT JOIN PUnidas.dbo.Sucursal s WITH (NOLOCK) ON s.MapaUbicacion = dm.mapa
        WHERE NOT EXISTS (
            SELECT 1 FROM #vtas v
            WHERE v.dia = dm.dia
              AND v.tipo = dm.tipo
              AND v.receipt = dm.serie_numero
        );

        ;WITH envios AS (
            SELECT dia,
                   sucursal,
                   CAST(SUM(lineas) AS int) AS no_enviados,
                   CAST(COUNT(*) AS int) AS documentos,
                   CAST(SUM(importe) AS decimal(18,2)) AS importe
            FROM #pos_envio
            GROUP BY dia, sucursal
        )
        MERGE obs.pos_envio_dia AS dst
        USING envios AS src
           ON dst.dia = src.dia AND dst.sucursal = src.sucursal
        WHEN MATCHED THEN UPDATE SET
             no_enviados = src.no_enviados,
             documentos = src.documentos,
             importe = src.importe
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, sucursal, no_enviados, documentos, importe)
             VALUES (src.dia, src.sucursal, src.no_enviados, src.documentos, src.importe)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde_envio AND dst.dia < @hasta THEN DELETE;
        SET @filas = @@ROWCOUNT;

        -- Agrupa por PK (dia, sucursal, serie_numero) por si coinciden dos tipos
        -- distintos (p. ej. Boleta y NC con mismo correlativo) pendientes el mismo día.
        ;WITH docs AS (
            SELECT dia,
                   sucursal,
                   serie_numero,
                   CAST(SUM(importe) AS decimal(18,2)) AS importe
            FROM #pos_envio
            GROUP BY dia, sucursal, serie_numero
        )
        MERGE obs.pos_envio_doc AS dst
        USING docs AS src
           ON dst.dia = src.dia
          AND dst.sucursal = src.sucursal
          AND dst.serie_numero = src.serie_numero
        WHEN MATCHED THEN UPDATE SET importe = src.importe
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, sucursal, serie_numero, importe)
             VALUES (src.dia, src.sucursal, src.serie_numero, src.importe)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde_envio AND dst.dia < @hasta THEN DELETE;
        SET @filas += @@ROWCOUNT;

        DROP TABLE IF EXISTS #vtas;
        DROP TABLE IF EXISTS #mov_raw;
        DROP TABLE IF EXISTS #pos_envio;

        MERGE obs.watermark AS w
        USING (SELECT 'pos_envio' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('pos_envio', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        DROP TABLE IF EXISTS #vtas;
        DROP TABLE IF EXISTS #mov_raw;
        DROP TABLE IF EXISTS #pos_envio;
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('pos_envio', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
    END CATCH;

    -- 3) Firmas normalizadas de SynerLogPU (re-ventana 2 días)
    SET @inicio = SYSDATETIME();
    BEGIN TRY
        SET @desde_firma = COALESCE(
            (SELECT DATEADD(DAY, -1, CAST(ultima_fecha AS datetime2(3)))
             FROM obs.watermark WHERE fuente = 'pos_firma'),
            DATEADD(DAY, -7, CAST(SYSDATETIME() AS datetime2(3))));

        SELECT CAST(fecha AS date) AS dia,
               obs.fn_firma(LEFT(CAST(COALESCE(
                   CASE WHEN ISJSON(mensaje) = 1
                        THEN COALESCE(JSON_VALUE(mensaje, '$[0].message'),
                                      JSON_VALUE(mensaje, '$'))
                   END,
                   NULLIF(LTRIM(RTRIM(CAST(mensaje AS nvarchar(max)))), N''),
                   N'(sin mensaje)') AS nvarchar(max)), 400)) AS firma,
               NULLIF(LEFT(ISNULL(CAST(tipo AS varchar(40)), ''), 40), '') AS tipo,
               NULLIF(LEFT(LTRIM(RTRIM(CAST(puArticulo AS nvarchar(100)))), 100), N'') AS pu_articulo,
               fecha
        INTO #pos_firma_norm
        FROM [172.0.2.162].[PU_SynerPOS].[dbo].[SynerLogPU]
        WHERE fecha >= @desde_firma
          AND fecha <  @hasta_firma;

        ;WITH agr AS (
            SELECT dia,
                   CONVERT(char(64), HASHBYTES('SHA2_256', firma), 2) AS firma_hash,
                   MAX(firma) AS firma,
                   MAX(tipo) AS tipo,
                   CAST(COUNT_BIG(*) AS int) AS eventos,
                   MIN(fecha) AS primera,
                   MAX(fecha) AS ultima
            FROM #pos_firma_norm
            GROUP BY dia, firma
        )
        MERGE obs.pos_firma AS dst
        USING agr AS src
           ON dst.dia = src.dia AND dst.firma_hash = src.firma_hash
        WHEN MATCHED THEN UPDATE SET
             firma = src.firma,
             tipo = src.tipo,
             eventos = src.eventos,
             primera = src.primera,
             ultima = src.ultima
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, firma_hash, firma, tipo, eventos, primera, ultima)
             VALUES (src.dia, src.firma_hash, src.firma, src.tipo, src.eventos,
                     src.primera, src.ultima)
        WHEN NOT MATCHED BY SOURCE
             AND dst.dia >= CAST(@desde_firma AS date)
             AND dst.dia <  CAST(@hasta_firma AS date) THEN DELETE;
        SET @filas = @@ROWCOUNT;

        ;WITH art_counts AS (
            SELECT dia,
                   firma,
                   pu_articulo,
                   CAST(COUNT_BIG(*) AS int) AS eventos,
                   MIN(fecha) AS primera,
                   MAX(fecha) AS ultima
            FROM #pos_firma_norm
            WHERE pu_articulo IS NOT NULL
            GROUP BY dia, firma, pu_articulo
        ), art AS (
            SELECT dia,
                   CONVERT(char(64), HASHBYTES('SHA2_256', firma), 2) AS firma_hash,
                   pu_articulo,
                   eventos,
                   primera,
                   ultima,
                   ROW_NUMBER() OVER (
                       PARTITION BY dia, firma
                       ORDER BY eventos DESC, pu_articulo
                   ) AS rn
            FROM art_counts
        )
        MERGE obs.pos_firma_articulo AS dst
        USING (SELECT dia, firma_hash, pu_articulo, eventos, primera, ultima
               FROM art WHERE rn <= 5) AS src
           ON dst.dia = src.dia
          AND dst.firma_hash = src.firma_hash
          AND dst.pu_articulo = src.pu_articulo
        WHEN MATCHED THEN UPDATE SET
             eventos = src.eventos,
             primera = src.primera,
             ultima = src.ultima
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, firma_hash, pu_articulo, eventos, primera, ultima)
             VALUES (src.dia, src.firma_hash, src.pu_articulo,
                     src.eventos, src.primera, src.ultima)
        WHEN NOT MATCHED BY SOURCE
             AND dst.dia >= CAST(@desde_firma AS date)
             AND dst.dia <  CAST(@hasta_firma AS date) THEN DELETE;
        SET @filas += @@ROWCOUNT;

        DROP TABLE #pos_firma_norm;

        MERGE obs.watermark AS w
        USING (SELECT 'pos_firma' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('pos_firma', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('pos_firma', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
    END CATCH;
END;
GO

-- -----------------------------------------------------------------------------
-- ETL Libros / SIRE (K08, P1):
--   * libro_ple: re-ventana 7 días por IdLog (inicial 90 días).
--   * sire_carga: snapshot completo (tabla pequeña; conserva cargas antiguas
--     en Procesando para la alerta sire_estancada).
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_libros
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @hoy date = CAST(SYSDATETIME() AS date);
    DECLARE @inicio datetime2(3);
    DECLARE @filas int;
    DECLARE @desde_ple date;

    -- 1) LogGeneracionPLE -> obs.libro_ple
    SET @inicio = SYSDATETIME();
    BEGIN TRY
        SET @desde_ple = COALESCE(
            (SELECT CAST(DATEADD(DAY, -7, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'libro_ple'),
            CAST(DATEADD(DAY, -90, SYSDATETIME()) AS date));

        ;WITH ple AS (
            SELECT CAST(IdLog AS int) AS id_log,
                   LEFT(ISNULL(NULLIF(LTRIM(RTRIM(CAST(Tipo AS varchar(20)))), ''), 'ND'), 20) AS tipo,
                   LEFT(ISNULL(NULLIF(LTRIM(RTRIM(CAST(Estado AS varchar(50)))), ''), 'ND'), 50) AS estado,
                   CAST(FechaInicio AS datetime2(3)) AS inicio,
                   CAST(FechaTermino AS datetime2(3)) AS termino,
                   CASE WHEN FechaInicio IS NOT NULL AND FechaTermino IS NOT NULL
                        THEN DATEDIFF(SECOND, FechaInicio, FechaTermino) END AS duracion_s
            FROM PUnidas.dbo.LogGeneracionPLE
            WHERE FechaInicio >= @desde_ple
        )
        MERGE obs.libro_ple AS dst
        USING ple AS src
           ON dst.id_log = src.id_log
        WHEN MATCHED THEN UPDATE SET
             tipo = src.tipo,
             estado = src.estado,
             inicio = src.inicio,
             termino = src.termino,
             duracion_s = src.duracion_s
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (id_log, tipo, estado, inicio, termino, duracion_s)
             VALUES (src.id_log, src.tipo, src.estado, src.inicio, src.termino, src.duracion_s)
        WHEN NOT MATCHED BY SOURCE AND dst.inicio >= @desde_ple THEN DELETE;
        SET @filas = @@ROWCOUNT;

        MERGE obs.watermark AS w
        USING (SELECT 'libro_ple' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('libro_ple', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('libro_ple', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
    END CATCH;

    -- 2) SIRE_ControlCargas -> obs.sire_carga (snapshot completo)
    SET @inicio = SYSDATETIME();
    BEGIN TRY
        ;WITH sire AS (
            SELECT CAST(IdCarga AS int) AS id_carga,
                   LEFT(ISNULL(NULLIF(LTRIM(RTRIM(CAST(TipoCarga AS nvarchar(50)))), N''), N'ND'), 50) AS tipo,
                   CASE WHEN AnioPeriodo IS NOT NULL AND MesPeriodo IS NOT NULL
                        THEN RIGHT('0000' + LTRIM(RTRIM(CAST(AnioPeriodo AS varchar(10)))), 4)
                           + RIGHT('00' + LTRIM(RTRIM(CAST(MesPeriodo AS varchar(10)))), 2)
                   END AS periodo,
                   LEFT(ISNULL(NULLIF(LTRIM(RTRIM(CAST(EstadoCarga AS nvarchar(50)))), N''), N'(sin estado)'), 50) AS estado,
                   TRY_CONVERT(int, RegistrosProcesados) AS procesados,
                   TRY_CONVERT(int, RegistrosConErrores) AS con_errores,
                   TRY_CONVERT(datetime2(3), FechaCarga) AS fecha_carga,
                   LEFT(CAST(MensajeEstado AS nvarchar(400)), 400) AS mensaje
            FROM PUnidas.dbo.SIRE_ControlCargas
        )
        MERGE obs.sire_carga AS dst
        USING sire AS src
           ON dst.id_carga = src.id_carga
        WHEN MATCHED THEN UPDATE SET
             tipo = src.tipo,
             periodo = src.periodo,
             estado = src.estado,
             procesados = src.procesados,
             con_errores = src.con_errores,
             fecha_carga = src.fecha_carga,
             mensaje = src.mensaje
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (id_carga, tipo, periodo, estado, procesados, con_errores, fecha_carga, mensaje)
             VALUES (src.id_carga, src.tipo, src.periodo, src.estado, src.procesados,
                     src.con_errores, src.fecha_carga, src.mensaje)
        WHEN NOT MATCHED BY SOURCE THEN DELETE;
        SET @filas = @@ROWCOUNT;

        MERGE obs.watermark AS w
        USING (SELECT 'sire_carga' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('sire_carga', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('sire_carga', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
    END CATCH;
END;
GO

-- -----------------------------------------------------------------------------
-- ETL Almacén (K10, P1): lotes por estado (snapshot diario) y logins por día.
-- entradaLote no tiene created_at: se declara como limitación en la API/UI.
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_almacen
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @hoy date = CAST(SYSDATETIME() AS date);
    DECLARE @hasta date = DATEADD(DAY, 1, @hoy);
    DECLARE @inicio datetime2(3);
    DECLARE @filas int;
    DECLARE @desde_login date;

    -- 1) Snapshot diario de lotes y calidad de fechas de vencimiento
    SET @inicio = SYSDATETIME();
    BEGIN TRY
        ;WITH base AS (
            SELECT LEFT(ISNULL(NULLIF(LTRIM(RTRIM(CAST(estado AS varchar(50)))), ''), '(sin estado)'), 50) AS estado,
                   fechaVencimiento
            FROM Rmand2.dbo.entradaLote
        ), lotes AS (
            SELECT @hoy AS dia,
                   estado,
                   CAST(COUNT_BIG(*) AS int) AS lotes,
                   CAST(SUM(CASE WHEN fechaVencimiento < '2000-01-01' THEN 1 ELSE 0 END) AS int) AS venc_pre2000,
                   CAST(SUM(CASE WHEN fechaVencimiento > DATEADD(YEAR, 10, SYSDATETIME()) THEN 1 ELSE 0 END) AS int) AS venc_lejanos,
                   CAST(SUM(CASE WHEN fechaVencimiento IS NULL THEN 1 ELSE 0 END) AS int) AS venc_nulos
            FROM base
            GROUP BY estado
        )
        MERGE obs.almacen_lote_dia AS dst
        USING lotes AS src
           ON dst.dia = src.dia AND dst.estado = src.estado
        WHEN MATCHED THEN UPDATE SET
             lotes = src.lotes,
             venc_pre2000 = src.venc_pre2000,
             venc_lejanos = src.venc_lejanos,
             venc_nulos = src.venc_nulos
        WHEN NOT MATCHED BY TARGET THEN INSERT
             (dia, estado, lotes, venc_pre2000, venc_lejanos, venc_nulos)
             VALUES (src.dia, src.estado, src.lotes, src.venc_pre2000,
                     src.venc_lejanos, src.venc_nulos)
        WHEN NOT MATCHED BY SOURCE AND dst.dia = @hoy THEN DELETE;
        SET @filas = @@ROWCOUNT;

        MERGE obs.watermark AS w
        USING (SELECT 'almacen_lote' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('almacen_lote', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('almacen_lote', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
    END CATCH;

    -- 2) Intentos de login por día (re-ventana 2 días, inicial 90 días)
    SET @inicio = SYSDATETIME();
    BEGIN TRY
        SET @desde_login = COALESCE(
            (SELECT CAST(DATEADD(DAY, -1, ultima_fecha) AS date) FROM obs.watermark WHERE fuente = 'acceso_login'),
            CAST(DATEADD(DAY, -90, SYSDATETIME()) AS date));

        ;WITH login AS (
            SELECT CAST(fecha AS date) AS dia,
                   CAST(COUNT_BIG(*) AS int) AS intentos,
                   CAST(SUM(CASE WHEN exito = 0 THEN 1 ELSE 0 END) AS int) AS fallos
            FROM Rmand2.dbo.LoginAttempt
            WHERE fecha >= @desde_login
              AND fecha <  @hasta
            GROUP BY CAST(fecha AS date)
        )
        MERGE obs.acceso_login_dia AS dst
        USING login AS src
           ON dst.dia = src.dia
        WHEN MATCHED THEN UPDATE SET
             intentos = src.intentos,
             fallos = src.fallos
        WHEN NOT MATCHED BY TARGET THEN INSERT (dia, intentos, fallos)
             VALUES (src.dia, src.intentos, src.fallos)
        WHEN NOT MATCHED BY SOURCE AND dst.dia >= @desde_login AND dst.dia < @hasta THEN DELETE;
        SET @filas = @@ROWCOUNT;

        MERGE obs.watermark AS w
        USING (SELECT 'acceso_login' AS fuente) AS s ON w.fuente = s.fuente
        WHEN MATCHED THEN UPDATE SET ultima_fecha = @hoy, actualizado = SYSDATETIME()
        WHEN NOT MATCHED THEN INSERT (fuente, ultima_fecha) VALUES (s.fuente, @hoy);

        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, filas, estado)
        VALUES ('acceso_login', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), @filas, 'OK');
    END TRY
    BEGIN CATCH
        INSERT obs.etl_ejecucion (proceso, inicio, fin, duracion_ms, estado, error)
        VALUES ('acceso_login', @inicio, SYSDATETIME(),
                DATEDIFF(MILLISECOND, @inicio, SYSDATETIME()), 'ERROR', LEFT(ERROR_MESSAGE(), 1000));
    END CATCH;
END;
GO

-- -----------------------------------------------------------------------------
-- Frescura (normalizada a America/Lima + salud del último ETL por proceso)
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_frescura
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @ahora datetime2(3) = SYSDATETIME();

    DECLARE @pos_eventos datetime2(3) = NULL;
    DECLARE @pos_logpu   datetime2(3) = NULL;
    -- Aísla el linked server para que una caída de SynerPOS no aborte la frescura local.
    BEGIN TRY
        SELECT @pos_eventos = MAX(FechaHoraS) FROM [172.0.2.162].[PU_SynerPOS].[dbo].[EventoD];
        SELECT @pos_logpu   = MAX(fecha)      FROM [172.0.2.162].[PU_SynerPOS].[dbo].[SynerLogPU];
    END TRY
    BEGIN CATCH
        -- Se conserva NULL aquí; el estado de frescura se combina con etl_estado='ERROR'.
    END CATCH;

    ;WITH fuentes AS (
        SELECT 'FE_Ejecucion' AS fuente, 'fe_ejecucion' AS proceso_etl,
               (SELECT MAX(FechaInicio) FROM PUnidas.dbo.SPPUFE_EjecucionLog) AS ultimo, 15 AS umbral_min
        UNION ALL SELECT 'FE_Portal', 'fe_portal',
               (SELECT MAX(CAST(Fecha AS datetime2(3))) FROM PUnidas.dbo.FE_Carga WHERE Activa = 1), 4320
        UNION ALL SELECT 'SUNAT_Http', 'sunat_uso',
               (SELECT CAST((MAX(FechaSolicitudUtc) AT TIME ZONE 'UTC' AT TIME ZONE 'SA Pacific Standard Time') AS datetime2(3))
                FROM PUnidas.dbo.SunatApiUsoHttp), 15
        UNION ALL SELECT 'FE_Worker', 'fe_ejecucion',
               (SELECT MAX(UltimoContacto) FROM PUnidas.dbo.FE_Worker), 15
        UNION ALL SELECT 'SIRE', 'sire_carga',
               (SELECT MAX(FechaCarga) FROM PUnidas.dbo.SIRE_ControlCargas), 57600
        UNION ALL SELECT 'PLE', 'libro_ple',
               (SELECT MAX(FechaInicio) FROM PUnidas.dbo.LogGeneracionPLE), 4320
        UNION ALL SELECT 'POS_Eventos', 'pos_backlog', @pos_eventos, 60
        UNION ALL SELECT 'Syner_LogPU', 'pos_firma',   @pos_logpu,   1560
        UNION ALL SELECT 'Almacen', 'almacen_lote',
               (SELECT MAX(fechaAjuste) FROM Rmand2.dbo.entradaLote), 1440
    ), etl_last AS (
        SELECT proceso,
               MAX(CASE WHEN rn = 1 THEN estado END) AS etl_estado,
               MAX(CASE WHEN estado = 'OK' THEN fin END) AS etl_ultimo_ok
        FROM (
            SELECT proceso, estado, fin,
                   ROW_NUMBER() OVER (PARTITION BY proceso ORDER BY id DESC) AS rn
            FROM obs.etl_ejecucion
        ) t
        GROUP BY proceso
    ), src AS (
        SELECT f.fuente, f.proceso_etl, f.ultimo, f.umbral_min,
               CASE WHEN f.ultimo IS NULL THEN NULL
                    ELSE DATEDIFF(MINUTE, f.ultimo, @ahora) END AS lag_min,
               e.etl_estado, e.etl_ultimo_ok
        FROM fuentes f
        LEFT JOIN etl_last e ON e.proceso = f.proceso_etl
    )
    MERGE obs.frescura AS dst
    USING src ON dst.fuente = src.fuente
    WHEN MATCHED THEN UPDATE SET
         proceso_etl   = src.proceso_etl,
         ultimo        = COALESCE(src.ultimo, dst.ultimo), -- conserva última marca conocida si linked server falla
         lag_min       = CASE WHEN COALESCE(src.ultimo, dst.ultimo) IS NULL THEN NULL
                              ELSE DATEDIFF(MINUTE, COALESCE(src.ultimo, dst.ultimo), @ahora) END,
         umbral_min    = src.umbral_min,
         etl_estado    = src.etl_estado,
         etl_ultimo_ok = src.etl_ultimo_ok,
         estado        = CASE WHEN COALESCE(src.ultimo, dst.ultimo) IS NULL THEN 'sin_dato'
                              WHEN src.etl_estado = 'ERROR'
                                OR DATEDIFF(MINUTE, COALESCE(src.ultimo, dst.ultimo), @ahora) > src.umbral_min
                              THEN 'atrasado'
                              ELSE 'ok' END,
         actualizado   = @ahora
    WHEN NOT MATCHED THEN INSERT
         (fuente, proceso_etl, ultimo, lag_min, umbral_min, estado, etl_estado, etl_ultimo_ok, actualizado)
         VALUES (src.fuente, src.proceso_etl, src.ultimo, src.lag_min, src.umbral_min,
                 CASE WHEN src.ultimo IS NULL THEN 'sin_dato'
                      WHEN src.etl_estado = 'ERROR' OR src.lag_min > src.umbral_min THEN 'atrasado'
                      ELSE 'ok' END,
                 src.etl_estado, src.etl_ultimo_ok, @ahora);
END;
GO

-- -----------------------------------------------------------------------------
-- Alertas: evalúa con zonas horarias correctas, sin falsos positivos por zombis,
--          mensajes dinámicos con evidencia y cálculo de MTTR al cerrar.
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_evaluar_alertas
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @ahora     datetime2(3) = SYSDATETIME();
    DECLARE @ahora_utc datetime2(3) = SYSUTCDATETIME();

    CREATE TABLE #disparo (
        clave        varchar(60),
        severidad    varchar(10),
        valor_actual nvarchar(120),
        mensaje      nvarchar(500)
    );

    -- 1) fe_error
    DECLARE @fe_err_cnt int, @fe_err_num int, @fe_err_proc nvarchar(128);
    SELECT @fe_err_cnt = COUNT(*), @fe_err_num = MAX(ErrorNumero), @fe_err_proc = MAX(ErrorProcedimiento)
    FROM PUnidas.dbo.SPPUFE_EjecucionLog
    WHERE Estado = 'ERROR' AND FechaInicio > DATEADD(MINUTE, -15, @ahora);
    IF @fe_err_cnt > 0
        INSERT #disparo VALUES (
            'fe_error', 'alta', CONCAT(@fe_err_cnt, N' errores / 15 min'),
            CONCAT(N'FE: ', @fe_err_cnt, N' ejecución(es) con ERROR en 15 min (ErrorNumero ',
                   ISNULL(CAST(@fe_err_num AS nvarchar(20)), N'N/D'), N' en ',
                   ISNULL(@fe_err_proc, N'sin proc'), N').'));

    -- 2) fe_procesando (acotado a <= 24 h y sin OK posterior; ignora zombis históricos)
    DECLARE @fe_proc_cnt int, @fe_proc_max_min int;
    SELECT @fe_proc_cnt = COUNT(*), @fe_proc_max_min = MAX(DATEDIFF(MINUTE, p.FechaInicio, @ahora))
    FROM PUnidas.dbo.SPPUFE_EjecucionLog p
    WHERE p.Estado = 'PROCESANDO'
      AND p.FechaInicio >= DATEADD(HOUR, -24, @ahora)
      AND p.FechaInicio <  DATEADD(MINUTE, -30, @ahora)
      AND NOT EXISTS (
          SELECT 1 FROM PUnidas.dbo.SPPUFE_EjecucionLog ok
          WHERE ok.IDVenta = p.IDVenta AND ok.Estado = 'OK' AND ok.LogID > p.LogID
      );
    IF @fe_proc_cnt > 0
        INSERT #disparo VALUES (
            'fe_procesando', 'alta', CONCAT(@fe_proc_cnt, N' atascados (máx ', @fe_proc_max_min, N' min)'),
            CONCAT(N'FE: ', @fe_proc_cnt, N' ejecución(es) en PROCESANDO > 30 min (máx ', @fe_proc_max_min, N' min).'));

    -- 3) fe_worker
    DECLARE @wrk_lag int;
    SELECT @wrk_lag = MAX(DATEDIFF(MINUTE, UltimoContacto, @ahora)) FROM PUnidas.dbo.FE_Worker;
    IF @wrk_lag IS NULL OR @wrk_lag > 15
        INSERT #disparo VALUES (
            'fe_worker', 'critica', CONCAT(ISNULL(CAST(@wrk_lag AS nvarchar(20)), N'sin dato'), N' min sin latido'),
            CONCAT(N'Worker FE sin latido desde hace ', ISNULL(CAST(@wrk_lag AS nvarchar(20)), N'N/D'), N' min (umbral 15 min).'));

    -- 4) sunat_429 (evaluado en UTC con @ahora_utc y piso de 20 llamadas)
    DECLARE @sunat_tot bigint, @sunat_429 bigint;
    SELECT @sunat_tot = COUNT_BIG(*),
           @sunat_429 = SUM(CASE WHEN CodigoHTTP = 429 THEN 1 ELSE 0 END)
    FROM PUnidas.dbo.SunatApiUsoHttp
    WHERE FechaSolicitudUtc > DATEADD(MINUTE, -15, @ahora_utc);
    IF @sunat_tot >= 20 AND (1.0 * @sunat_429 / @sunat_tot) > 0.05
    BEGIN
        DECLARE @pct429 decimal(5,2) = CAST(100.0 * @sunat_429 / @sunat_tot AS decimal(5,2));
        INSERT #disparo VALUES (
            'sunat_429', 'media', CONCAT(@pct429, N'% (', @sunat_429, N'/', @sunat_tot, N')'),
            CONCAT(N'SUNAT: tasa 429 en ', @pct429, N'% (', @sunat_429, N'/', @sunat_tot, N' llamadas en 15 min).'));
    END

    -- 5) sunat_trabajo_error
    DECLARE @sunat_tr_err int, @sunat_docs_err int;
    SELECT @sunat_tr_err = COUNT(*), @sunat_docs_err = ISNULL(SUM(Errores), 0)
    FROM PUnidas.dbo.SunatApiTrabajo
    WHERE Estado = 'COMPLETADO_ERROR' AND FechaSolicitud > DATEADD(MINUTE, -60, @ahora);
    IF @sunat_tr_err > 0
        INSERT #disparo VALUES (
            'sunat_trabajo_error', 'alta', CONCAT(@sunat_tr_err, N' trabajos (', @sunat_docs_err, N' docs)'),
            CONCAT(N'SUNAT: ', @sunat_tr_err, N' trabajo(s) en COMPLETADO_ERROR en la última hora (',
                   @sunat_docs_err, N' documentos con error).'));

    -- 6) pos_backlog y 7) pos_no_enviados (aislados por si el linked server está caído)
    BEGIN TRY
        DECLARE @pos_pend bigint, @pos_dias int;
        SELECT @pos_pend = COUNT_BIG(*), @pos_dias = MAX(DATEDIFF(DAY, FechaHoraS, @ahora))
        FROM [172.0.2.162].[PU_SynerPOS].[dbo].[EventoD]
        WHERE Estatus = 'P';
        IF @pos_pend > 200 OR @pos_dias > 7
            INSERT #disparo VALUES (
                'pos_backlog', 'media', CONCAT(@pos_pend, N' pend. · ', ISNULL(@pos_dias, 0), N' días'),
                CONCAT(N'POS: ', @pos_pend, N' eventos pendientes en EventoD; el más antiguo tiene ',
                       ISNULL(@pos_dias, 0), N' días.'));

        -- Pendiente real = leído de obs.pos_envio_dia (recién refrescado por
        -- obs.sp_refresh_pos en sp_refresh_all): evita un segundo viaje al
        -- linked server y usa la ventana calendario ayer+hoy (FechaDocumento
        -- se almacena a medianoche 00:00:00).
        DECLARE @pos_noenv bigint, @pos_docs int;
        SELECT @pos_noenv = ISNULL(SUM(no_enviados), 0),
               @pos_docs  = ISNULL(SUM(documentos), 0)
        FROM obs.pos_envio_dia
        WHERE dia >= DATEADD(DAY, -1, CAST(@ahora AS date));

        IF @pos_noenv > 10
            INSERT #disparo VALUES (
                'pos_no_enviados', 'media', CONCAT(@pos_noenv, N' líneas (', @pos_docs, N' docs / 24 h)'),
                CONCAT(N'POS: ', @pos_noenv, N' líneas (', @pos_docs, N' comprobantes) sin enviar a Intelisis en últimas 24 h.'));
    END TRY
    BEGIN CATCH
        -- La caída del linked server se reporta vía alerta 'frescura' con etl_estado='ERROR'.
    END CATCH;

    -- 8) sire_estancada
    DECLARE @sire_cnt int;
    SELECT @sire_cnt = COUNT(*)
    FROM PUnidas.dbo.SIRE_ControlCargas
    WHERE EstadoCarga = N'Procesando' AND FechaCarga < DATEADD(HOUR, -24, @ahora);
    IF @sire_cnt > 0
        INSERT #disparo VALUES (
            'sire_estancada', 'alta', CONCAT(@sire_cnt, N' cargas > 24 h'),
            CONCAT(N'SIRE: ', @sire_cnt, N' carga(s) en estado Procesando por más de 24 horas.'));

    -- 9) frescura (atraso de fuente o fallo de ETL)
    DECLARE @fres_cnt int, @fres_sample nvarchar(200);
    SELECT @fres_cnt = COUNT(*),
           @fres_sample = STRING_AGG(CAST(CONCAT(fuente, CASE WHEN etl_estado = 'ERROR' THEN N' (ETL ERROR)' ELSE N'' END) AS nvarchar(100)), N', ')
    FROM obs.frescura
    WHERE estado = 'atrasado' OR etl_estado = 'ERROR';
    IF @fres_cnt > 0
        INSERT #disparo VALUES (
            'frescura', 'media', CONCAT(@fres_cnt, N' fuente(s) degradada(s)'),
            CONCAT(N'Frescura degradada en ', @fres_cnt, N' fuente(s): ', LEFT(@fres_sample, 200), N'.'));

    -- A) Episodios abiertos que siguen disparando → actualiza ultima, veces, valor y mensaje.
    UPDATE a
       SET ultima       = @ahora,
           veces        = a.veces + 1,
           valor_actual = d.valor_actual,
           mensaje      = d.mensaje
    FROM obs.alerta_evento a
    JOIN #disparo d ON d.clave = a.clave
    WHERE a.estado = 'abierta';

    -- B) Nuevos episodios (respeta activa = 1 y cooldown silencio_min desde resuelta_en).
    INSERT obs.alerta_evento (clave, severidad, valor_actual, mensaje)
    SELECT d.clave, r.severidad, d.valor_actual, d.mensaje
    FROM #disparo d
    JOIN obs.regla_alerta r ON r.clave = d.clave AND r.activa = 1
    WHERE NOT EXISTS (
        SELECT 1 FROM obs.alerta_evento a
        WHERE a.clave = d.clave AND a.estado = 'abierta')
      AND NOT EXISTS (
        SELECT 1 FROM obs.alerta_evento a
        WHERE a.clave = d.clave AND a.estado = 'resuelta'
          AND ISNULL(a.resuelta_en, a.ultima) > DATEADD(MINUTE, -r.silencio_min, @ahora));

    -- C) Cierra episodios que ya no disparan y registra resuelta_en para MTTR.
    UPDATE a
       SET estado      = 'resuelta',
           resuelta_en = @ahora
    FROM obs.alerta_evento a
    WHERE a.estado = 'abierta'
      AND NOT EXISTS (SELECT 1 FROM #disparo d WHERE d.clave = a.clave);
END;
GO

-- -----------------------------------------------------------------------------
-- Orquestación aislada (un fallo de SynerPOS no detiene FE/SUNAT) y purga real
-- -----------------------------------------------------------------------------
CREATE OR ALTER PROCEDURE obs.sp_refresh_all
AS
BEGIN
    SET NOCOUNT ON;
    BEGIN TRY EXEC obs.sp_refresh_fe_ejecucion; END TRY BEGIN CATCH END CATCH;
    BEGIN TRY EXEC obs.sp_refresh_fe_portal;    END TRY BEGIN CATCH END CATCH;
    BEGIN TRY EXEC obs.sp_refresh_fe_reenvio;   END TRY BEGIN CATCH END CATCH;
    BEGIN TRY EXEC obs.sp_refresh_sunat;        END TRY BEGIN CATCH END CATCH;
    BEGIN TRY EXEC obs.sp_refresh_pos;          END TRY BEGIN CATCH END CATCH;
    BEGIN TRY EXEC obs.sp_refresh_libros;       END TRY BEGIN CATCH END CATCH;
    BEGIN TRY EXEC obs.sp_refresh_almacen;      END TRY BEGIN CATCH END CATCH;
    EXEC obs.sp_refresh_frescura;
    EXEC obs.sp_evaluar_alertas;
END;
GO

CREATE OR ALTER PROCEDURE obs.sp_purgar
    @dias_detalle  int = 90,
    @dias_agregado int = 400
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @corte_det date = CAST(DATEADD(DAY, -@dias_detalle,  SYSDATETIME()) AS date);
    DECLARE @corte_agg date = CAST(DATEADD(DAY, -@dias_agregado, SYSDATETIME()) AS date);

    DELETE FROM obs.etl_ejecucion    WHERE inicio < @corte_det;
    DELETE FROM obs.alerta_evento    WHERE estado <> 'abierta' AND ISNULL(resuelta_en, ultima) < @corte_agg;
    DELETE FROM obs.fe_ejecucion_dia WHERE dia < @corte_agg;
    DELETE FROM obs.fe_latencia_dia  WHERE dia < @corte_agg;
    DELETE FROM obs.fe_error_dia     WHERE dia < @corte_agg;
    DELETE FROM obs.fe_portal_dia    WHERE dia < @corte_agg;
    DELETE FROM obs.fe_incidencia    WHERE dia < @corte_agg;
    DELETE FROM obs.fe_incidencia_doc WHERE dia < @corte_agg;
    DELETE FROM obs.fe_reenvio_dia   WHERE dia < @corte_agg;
    DELETE FROM obs.sunat_uso_dia    WHERE dia < @corte_agg;
    DELETE FROM obs.sunat_trabajo    WHERE ISNULL(solicitado, CAST('1900-01-01' AS datetime2(3))) < @corte_agg;
    DELETE FROM obs.sunat_error_dia  WHERE dia < @corte_agg;
    DELETE FROM obs.libro_ple        WHERE ISNULL(inicio, CAST('1900-01-01' AS datetime2(3))) < @corte_agg;
    DELETE FROM obs.pos_evento_backlog WHERE dia < @corte_agg;
    DELETE FROM obs.pos_envio_dia    WHERE dia < @corte_agg;
    DELETE FROM obs.pos_envio_doc    WHERE dia < @corte_agg;
    DELETE FROM obs.pos_firma        WHERE dia < @corte_agg;
    DELETE FROM obs.pos_firma_articulo WHERE dia < @corte_agg;
    DELETE FROM obs.almacen_lote_dia WHERE dia < @corte_agg;
    DELETE FROM obs.acceso_login_dia WHERE dia < @corte_agg;
END;
GO

-- -----------------------------------------------------------------------------
-- Vistas para la API (superficie read-only del login web en obs)
-- -----------------------------------------------------------------------------
CREATE OR ALTER VIEW obs.vw_frescura
AS
SELECT fuente, proceso_etl, ultimo, lag_min, umbral_min, estado,
       etl_estado, etl_ultimo_ok,
       CASE WHEN etl_estado = 'ERROR' THEN 'etl_error'
            WHEN estado = 'atrasado'  THEN 'origen_sin_actividad'
            ELSE NULL END AS motivo,
       actualizado
FROM obs.frescura;
GO

CREATE OR ALTER VIEW obs.vw_alertas_abiertas
AS
SELECT a.id, a.clave, r.proceso, a.severidad, a.valor_actual, r.umbral_texto,
       a.mensaje, r.accion_sugerida, r.ruta_ui,
       a.primera, a.ultima, a.veces, a.estado
FROM obs.alerta_evento a
LEFT JOIN obs.regla_alerta r ON r.clave = a.clave
WHERE a.estado = 'abierta';
GO

CREATE OR ALTER VIEW obs.vw_alertas_historial
AS
SELECT a.id, a.clave, r.proceso, a.severidad, a.valor_actual, r.umbral_texto,
       a.mensaje, r.accion_sugerida, r.ruta_ui,
       a.primera, a.ultima, a.resuelta_en,
       CASE WHEN a.resuelta_en IS NOT NULL
            THEN DATEDIFF(MINUTE, a.primera, a.resuelta_en) END AS mttr_min,
       a.veces, a.estado
FROM obs.alerta_evento a
LEFT JOIN obs.regla_alerta r ON r.clave = a.clave;
GO

-- Vista completa alineada 1 a 1 con GET /api/observabilidad/resumen.
CREATE OR ALTER VIEW obs.vw_resumen
AS
WITH hoy AS (
    -- Ventana de 7 días calendario inclusivos (hoy y los 6 anteriores):
    -- es la misma que usa `comparativa()` en el adaptador para los deltas.
    -- d_30 alinea el conteo PLE con el rango por defecto de la vista Libros.
    SELECT CAST(SYSDATETIME() AS date) AS d_hoy,
           CAST(DATEADD(DAY, -6, SYSDATETIME()) AS date) AS d_7,
           CAST(DATEADD(DAY, -29, SYSDATETIME()) AS date) AS d_30
), fe_7d AS (
    SELECT SUM(f.ejecuciones) AS ejecuciones,
           SUM(CASE WHEN f.estado = 'ERROR' THEN f.ejecuciones ELSE 0 END) AS errores,
           SUM(CASE WHEN f.estado = 'OMITIDO_VALIDACION' THEN f.ejecuciones ELSE 0 END) AS omitidos,
           SUM(CASE WHEN f.estado = 'PROCESANDO' THEN f.ejecuciones ELSE 0 END) AS en_proceso,
           CAST(SUM(f.ms_suma) / NULLIF(SUM(f.con_duracion), 0) AS int) AS ms_prom,
           MAX(f.ms_max) AS ms_max,
           MAX(f.ultimo) AS ultimo
    FROM obs.fe_ejecucion_dia f
    CROSS JOIN hoy h
    WHERE f.dia BETWEEN h.d_7 AND h.d_hoy
), fe_portal_riesgo AS (
    SELECT SUM(i.casos) AS incidencias_activas,
           CAST(SUM(i.importe) AS decimal(18,2)) AS importe_riesgo
    FROM obs.fe_incidencia i
    CROSS JOIN hoy h
    WHERE i.dia BETWEEN h.d_7 AND h.d_hoy
), sunat_7d AS (
    SELECT SUM(llamadas) AS llamadas,
           SUM(CASE WHEN codigo = 429 THEN llamadas ELSE 0 END) AS llamadas_429
    FROM obs.sunat_uso_dia u
    CROSS JOIN hoy h
    WHERE u.dia BETWEEN h.d_7 AND h.d_hoy
), sunat_tr_7d AS (
    SELECT SUM(CASE WHEN estado = 'COMPLETADO_ERROR' THEN 1 ELSE 0 END) AS trabajos_error,
           SUM(CAST(ISNULL(total, 0) AS bigint)) AS docs_total,
           SUM(CAST(ISNULL(errores, 0) AS bigint)) AS docs_error
    FROM obs.sunat_trabajo t
    CROSS JOIN hoy h
    WHERE t.solicitado >= h.d_7
      AND t.solicitado < DATEADD(DAY, 1, CAST(h.d_hoy AS datetime2(3)))
), pos_b AS (
    SELECT SUM(pendientes) AS pendientes,
           MAX(dias_max) AS mas_antiguo_dias
    FROM obs.pos_evento_backlog
    WHERE dia = (SELECT MAX(dia) FROM obs.pos_evento_backlog)
), pos_e AS (
    -- `pos_envio_dia` es flujo diario por sucursal (no snapshot): se suma la
    -- misma ventana de 7 días que el resto de KPIs y que `envios_pos`.
    -- El "no enviado hoy" es `pos_evento_backlog`, no esta tabla.
    SELECT SUM(no_enviados) AS no_enviados_lineas,
           SUM(documentos)  AS no_enviados_docs,
           CAST(SUM(importe) AS decimal(18,2)) AS no_enviados_importe,
           COUNT(DISTINCT CASE WHEN documentos > 0 THEN sucursal END) AS sucursales_afectadas
    FROM obs.pos_envio_dia e
    CROSS JOIN hoy h
    WHERE e.dia BETWEEN h.d_7 AND h.d_hoy
), wrk AS (
    SELECT TOP (1) estado, min_sin_latido, diario_activo
    FROM obs.fe_worker_estado
    ORDER BY worker_id
)
SELECT
    ISNULL(fe.ejecuciones, 0)  AS fe_ejecuciones,
    ISNULL(fe.errores, 0)      AS fe_errores,
    ISNULL(fe.omitidos, 0)     AS fe_omitidos,
    ISNULL(fe.en_proceso, 0)   AS fe_en_proceso,
    fe.ms_prom                 AS fe_ms_prom,
    fe.ms_max                  AS fe_ms_max,
    fe.ultimo                  AS fe_ultimo,
    (SELECT COUNT(*) FROM obs.fe_bloqueo_activo WHERE es_zombi = 0) AS fe_bloqueos_activos,
    (SELECT COUNT(*) FROM obs.fe_bloqueo_activo WHERE es_zombi = 1) AS fe_zombis_historicos,
    ISNULL(pr.incidencias_activas, 0) AS fe_incidencias_activas,
    ISNULL(pr.importe_riesgo, 0)      AS fe_importe_riesgo,
    ISNULL(su.llamadas, 0)     AS sunat_llamadas,
    CAST(100.0 * ISNULL(su.llamadas_429, 0) / NULLIF(su.llamadas, 0) AS decimal(5,2)) AS sunat_pct_429,
    ISNULL(st.trabajos_error, 0) AS sunat_trabajos_error,
    CAST(100.0 * ISNULL(st.docs_error, 0) / NULLIF(st.docs_total, 0) AS decimal(5,2)) AS sunat_pct_error_docs,
    ISNULL(pb.pendientes, 0)   AS pos_pendientes,
    pb.mas_antiguo_dias        AS pos_mas_antiguo_dias,
    ISNULL(pe.no_enviados_lineas, 0)   AS pos_no_enviados,
    ISNULL(pe.no_enviados_docs, 0)     AS pos_no_enviados_docs,
    ISNULL(pe.no_enviados_importe, 0)  AS pos_no_enviados_importe,
    ISNULL(pe.sucursales_afectadas, 0) AS pos_sucursales_afectadas,
    (SELECT COUNT(*) FROM obs.libro_ple
     WHERE estado LIKE '%ERROR%'
       AND CAST(inicio AS date) BETWEEN
           (SELECT d_30 FROM hoy) AND (SELECT d_hoy FROM hoy)) AS libros_ple_error,
    (SELECT COUNT(*) FROM obs.sire_carga WHERE estado = N'Procesando') AS libros_sire_estancadas,
    w.estado                   AS worker_estado,
    w.min_sin_latido           AS worker_min_sin_latido,
    ISNULL(w.diario_activo, 0) AS worker_diario_activo,
    (SELECT COUNT(*) FROM obs.alerta_evento WHERE estado = 'abierta') AS alertas_abiertas,
    (SELECT COUNT(*) FROM obs.alerta_evento WHERE estado = 'abierta' AND severidad = 'critica') AS alertas_criticas,
    (SELECT COUNT(*) FROM obs.alerta_evento WHERE estado = 'abierta' AND severidad = 'alta')    AS alertas_altas,
    (SELECT COUNT(*) FROM obs.alerta_evento WHERE estado = 'abierta' AND severidad = 'media')   AS alertas_medias,
    (SELECT COUNT(*) FROM obs.frescura WHERE estado = 'atrasado' OR etl_estado = 'ERROR')       AS fuentes_degradadas,
    (SELECT ISNULL(MAX(id), 0) FROM obs.etl_ejecucion WHERE estado = 'OK')                      AS etl_version
FROM (SELECT 1 AS k) anchor
LEFT JOIN fe_7d fe ON 1 = 1
LEFT JOIN fe_portal_riesgo pr ON 1 = 1
LEFT JOIN sunat_7d su ON 1 = 1
LEFT JOIN sunat_tr_7d st ON 1 = 1
LEFT JOIN pos_b pb ON 1 = 1
LEFT JOIN pos_e pe ON 1 = 1
LEFT JOIN wrk w ON 1 = 1;
GO

-- -----------------------------------------------------------------------------
-- Verificación de compatibilidad (debe devolver 140 o >= 130)
-- -----------------------------------------------------------------------------
SELECT compatibility_level AS compatibilidad
FROM sys.databases
WHERE name = DB_NAME();

-- -----------------------------------------------------------------------------
-- Plan B si no se autoriza base nueva (compat 100 en PUnidas)
--   * Sustituir PERCENTILE_CONT por ROW_NUMBER():
--     WITH ordenado AS (
--         SELECT dia, ms,
--                ROW_NUMBER() OVER (PARTITION BY dia ORDER BY ms) AS rn,
--                COUNT(*)     OVER (PARTITION BY dia)             AS n
--         FROM base)
--     SELECT dia, MAX(CASE WHEN rn = CAST(CEILING(0.95 * n) AS int) THEN ms END) AS ms_p95
--     FROM ordenado GROUP BY dia;
--   * Sustituir AT TIME ZONE por DATEADD(HOUR, -5, FechaSolicitudUtc) (Perú sin DST).
--   * Sustituir JSON_VALUE por LEFT(mensaje, 200) en la firma.
--   * Sustituir STRING_AGG por FOR XML PATH('').
-- -----------------------------------------------------------------------------
