-- =============================================================================
-- Observabilidad - Jobs de SQL Agent para el mart (PU_Observabilidad)
--
-- Crea (o recrea de forma idempotente) dos jobs:
--   1. "Observabilidad - Refresh mart"  : cada 5 minutos  -> EXEC obs.sp_refresh_all;
--   2. "Observabilidad - Purga mart"    : diario 02:00    -> EXEC obs.sp_purgar;
--
-- Ejecutar desde SSMS o sqlcmd con un login sysadmin (recomendado: este script
-- borra/recrea jobs y schedules en msdb, y solo sysadmin puede cambiar el owner
-- de un job). Si se usa sqlcmd con acentos, agregar -f 65001 (UTF-8).
-- El job se ejecuta como el owner del job (por defecto, el login que ejecuta
-- este script). Si se usa la Opción A de mart.sql, asignar como owner la cuenta
-- de servicio/ETL con acceso a PUnidas, Rmand2 y el linked server 172.0.2.162:
--   EXEC msdb.dbo.sp_update_job
--        @job_name = N'Observabilidad - Refresh mart',
--        @owner_login_name = N'<cuenta_etl>';
--   EXEC msdb.dbo.sp_update_job
--        @job_name = N'Observabilidad - Purga mart',
--        @owner_login_name = N'<cuenta_etl>';
--
-- Nota: las sentencias que referencian obs.* se ejecutan con contexto de base
-- PU_Observabilidad (@database_name), no se validan al crear el job; por eso
-- conviene verificar después con:
--   EXEC msdb.dbo.sp_start_job @job_name = N'Observabilidad - Refresh mart';
-- y revisar obs.etl_ejecucion.
-- =============================================================================

USE msdb;
GO

-- -----------------------------------------------------------------------------
-- Job 1: refresco cada 5 minutos
-- -----------------------------------------------------------------------------
DECLARE @job_name      sysname = N'Observabilidad - Refresh mart';
DECLARE @schedule_name sysname = N'Observabilidad - Cada 5 min';
DECLARE @job_id        uniqueidentifier;
DECLARE @schedule_id   int;

IF EXISTS (SELECT 1 FROM msdb.dbo.sysjobs WHERE name = @job_name)
    EXEC msdb.dbo.sp_delete_job @job_name = @job_name, @delete_unused_schedule = 1;

IF EXISTS (SELECT 1 FROM msdb.dbo.sysschedules WHERE name = @schedule_name)
    EXEC msdb.dbo.sp_delete_schedule @schedule_name = @schedule_name, @force_delete = 1;

EXEC msdb.dbo.sp_add_job
    @job_name         = @job_name,
    @enabled          = 1,
    @description      = N'Refresca el mart de Observabilidad (obs.sp_refresh_all) cada 5 minutos.',
    @job_id           = @job_id OUTPUT;

EXEC msdb.dbo.sp_add_jobstep
    @job_id              = @job_id,
    @step_id             = 1,
    @step_name           = N'EXEC obs.sp_refresh_all',
    @subsystem           = N'TSQL',
    @database_name       = N'PU_Observabilidad',
    @command             = N'EXEC obs.sp_refresh_all;',
    @retry_attempts      = 2,
    @retry_interval      = 1,
    @on_success_action   = 1, -- Salir informando éxito
    @on_fail_action      = 2; -- Salir informando error

EXEC msdb.dbo.sp_add_schedule
    @schedule_name       = @schedule_name,
    @enabled             = 1,
    @freq_type           = 4, -- Diario
    @freq_interval       = 1, -- Cada día
    @freq_subday_type    = 4, -- Minutos
    @freq_subday_interval = 5,
    @active_start_time   = 000000,
    @schedule_id         = @schedule_id OUTPUT;

EXEC msdb.dbo.sp_attach_schedule
    @job_id      = @job_id,
    @schedule_id = @schedule_id;

EXEC msdb.dbo.sp_add_jobserver
    @job_id = @job_id;
GO

-- -----------------------------------------------------------------------------
-- Job 2: purga diaria (02:00)
-- -----------------------------------------------------------------------------
DECLARE @job_name      sysname = N'Observabilidad - Purga mart';
DECLARE @schedule_name sysname = N'Observabilidad - Diario 02:00';
DECLARE @job_id        uniqueidentifier;
DECLARE @schedule_id   int;

IF EXISTS (SELECT 1 FROM msdb.dbo.sysjobs WHERE name = @job_name)
    EXEC msdb.dbo.sp_delete_job @job_name = @job_name, @delete_unused_schedule = 1;

IF EXISTS (SELECT 1 FROM msdb.dbo.sysschedules WHERE name = @schedule_name)
    EXEC msdb.dbo.sp_delete_schedule @schedule_name = @schedule_name, @force_delete = 1;

EXEC msdb.dbo.sp_add_job
    @job_name         = @job_name,
    @enabled          = 1,
    @description      = N'Purga históricos del mart de Observabilidad (obs.sp_purgar) una vez al día.',
    @job_id           = @job_id OUTPUT;

EXEC msdb.dbo.sp_add_jobstep
    @job_id              = @job_id,
    @step_id             = 1,
    @step_name           = N'EXEC obs.sp_purgar',
    @subsystem           = N'TSQL',
    @database_name       = N'PU_Observabilidad',
    @command             = N'EXEC obs.sp_purgar;',
    @retry_attempts      = 1,
    @retry_interval      = 5,
    @on_success_action   = 1,
    @on_fail_action      = 2;

EXEC msdb.dbo.sp_add_schedule
    @schedule_name       = @schedule_name,
    @enabled             = 1,
    @freq_type           = 4, -- Diario
    @freq_interval       = 1,
    @freq_subday_type    = 1, -- A una hora fija
    @active_start_time   = 020000,
    @schedule_id         = @schedule_id OUTPUT;

EXEC msdb.dbo.sp_attach_schedule
    @job_id      = @job_id,
    @schedule_id = @schedule_id;

EXEC msdb.dbo.sp_add_jobserver
    @job_id = @job_id;
GO

-- -----------------------------------------------------------------------------
-- Verificación
-- -----------------------------------------------------------------------------
SELECT j.name AS job, j.enabled, SUSER_SNAME(j.owner_sid) AS owner_login,
       s.name AS schedule, s.enabled AS sched_enabled,
       s.freq_type, s.freq_interval, s.freq_subday_type, s.freq_subday_interval,
       s.active_start_time
FROM msdb.dbo.sysjobs j
JOIN msdb.dbo.sysjobservers js ON js.job_id = j.job_id
LEFT JOIN msdb.dbo.sysjobschedules jsc ON jsc.job_id = j.job_id
LEFT JOIN msdb.dbo.sysschedules s ON s.schedule_id = jsc.schedule_id
WHERE j.name IN (N'Observabilidad - Refresh mart', N'Observabilidad - Purga mart')
ORDER BY j.name;
GO
