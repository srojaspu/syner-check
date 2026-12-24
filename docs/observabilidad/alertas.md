# Reglas de alerta y runbooks — MVP

Una alerta existe para que **alguien haga algo concreto**. Si no tiene acción asociada ni dueño, no es alerta: es un KPI.

**Evaluación:** `obs.sp_evaluar_alertas` cada 5 min.
- Cada `clave` tiene **un solo episodio abierto** (`ux_alerta_abierta`): mientras persista la condición se actualizan `ultima`, `veces`, `valor_actual` y `mensaje`, sin duplicarse.
- Al desaparecer la condición, el episodio se marca `estado = 'resuelta'` y registra **`resuelta_en`** (manteniendo `primera` y `ultima` intactas para calcular el **MTTR = `DATEDIFF(MINUTE, primera, resuelta_en)`**).
- `silencio_min` es el cooldown tras cerrar el episodio (`resuelta_en`): si la condición reaparece antes, no reabre ni vuelve a notificar (evita *flapping*).
- El notificador envía una sola vez por episodio (`notificada IS NULL`).
- Cada regla almacena `umbral_texto`, `accion_sugerida` y `ruta_ui` en `obs.regla_alerta` para que la UI y el correo entreguen contexto accionable inmediato.

---

## Catálogo de alertas (9 reglas P0)

| Clave | Proceso | Severidad | Condición exacta (verificada contra BD) | Silencio | Ruta UI |
|---|---|---|---|---|---|
| `fe_worker` | FE | **crítica** | `FE_Worker.UltimoContacto` > 15 min atrás | 30 min | `#/observabilidad/fe` |
| `fe_error` | FE | alta | `SPPUFE_EjecucionLog.Estado = 'ERROR'` en los últimos 15 min | 30 min | `#/observabilidad/fe` |
| `fe_procesando` | FE | alta | `Estado = 'PROCESANDO'` iniciado hace > 30 min y ≤ 24 h, **sin un `OK` posterior para ese `IDVenta`** | 60 min | `#/observabilidad/fe` |
| `sunat_trabajo_error` | SUNAT | alta | `SunatApiTrabajo.Estado = 'COMPLETADO_ERROR'` en los últimos 60 min | 120 min | `#/observabilidad/sunat` |
| `sire_estancada` | Libros | alta | `SIRE_ControlCargas.EstadoCarga = 'Procesando'` con antigüedad > 24 h | 24 h | `#/observabilidad` |
| `sunat_429` | SUNAT | media | Tasa `CodigoHTTP = 429` > 5% en los últimos 15 min (**evaluado en UTC con `SYSUTCDATETIME()`**) y mínimo 20 llamadas | 60 min | `#/observabilidad/sunat` |
| `pos_backlog` | POS | media | `EventoD` pendientes (`Estatus='P'`) > 200 **o** más antiguo > 7 días | 24 h | `#/observabilidad/pos` |
| `pos_no_enviados` | POS | media | > 10 líneas de `MovSynerPos` sin documento correspondiente en `PUnidas.dbo.Venta` (misma llave `ReceiptNumber` + fecha que SynerPos) en últimas 24 h | 24 h | `#/observabilidad/pos` |
| `frescura` | Plataforma | media | Cualquier fuente con `estado = 'atrasado'` **o** `etl_estado = 'ERROR'` | 60 min | `#/observabilidad` |

> **Mensajes dinámicos con evidencia:** cada disparo incluye conteos y valores reales (sin PII), por ejemplo:
> - `FE: 3 ejecuciones con ERROR en últimos 15 min (ErrorNumero 50000 en SPPUFE_UBL21)`
> - `SUNAT: tasa 429 en 12,4% (84/677 llamadas en 15 min)`
> - `POS: 4.433 eventos pendientes; el más antiguo tiene 186 días`
> - `Frescura: POS_Eventos atrasado (18 h; ETL=ERROR)`

---

## Runbooks embebidos (qué hacer cuando suena cada alerta)

| Clave | 1. Qué verificar primero | 2. Dónde mirar en `syner-check-web` | 3. Qué NO hacer |
|---|---|---|---|
| `fe_worker` | Estado del servicio/job de worker FE y conectividad a `PUnidas` (`SPID`, `TrabajoID`) | Torre → tarjeta Worker FE (`min_sin_latido`, `estado`) | No encolar reenvíos masivos mientras el worker siga sin latido |
| `fe_error` | `ErrorNumero`, `ErrorProcedimiento` y sucursal afectada; verificar si es fallo puntual de un comprobante o generalizado | `#/observabilidad/fe` → tabla *Errores del generador* → clic al comprobante en `Intelisis UFE` | No reintentar en bucle sin revisar la causa del `ErrorNumero` |
| `fe_procesando` | Revisar `Etapa` (`ESPERANDO_HASH` vs `GENERACION_FE`) y locks activos con DBA | `#/observabilidad/fe` → panel *Bloqueos activos* → abrir `Documento` en `Intelisis UFE` | No relanzar el mismo `IDVenta` en caliente mientras siga con lock activo |
| `sunat_trabajo_error` | Revisar `ErrorTipo` dominante (`RESPUESTA_INCOMPLETA` = SUNAT intermitente vs `ERROR_TECNICO` = fallo local) | `#/observabilidad/sunat` → *Causas raíz* y *Últimos trabajos con error* (`TrabajoID` / `CorrelationID`) | No asumir caída propia si `RESPUESTA_INCOMPLETA` domina; validar estado del servicio SUNAT |
| `sunat_429` | Comparar `pct_sondeo` vs llamadas `POST` de validación; confirmar si varios usuarios dispararon lotes simultáneos | `#/observabilidad/sunat` → tarjeta *Razón sondeo/validación* | No tratar 429 como caída crítica: el rate limit está protegiendo la cuota; ajustar backoff |
| `pos_backlog` | Verificar tendencia diaria (¿crece hoy o es deuda histórica estática?) y proceso sincronizador de `EventoD` | `#/observabilidad/pos` → curva *Tendencia del backlog* y desglose `U`/`I` | No borrar registros `Estatus='P'` manualmente sin validar impacto en catálogo POS |
| `pos_no_enviados` | Identificar qué sucursal concentra los documentos y verificar afectación/sincronización hacia Intelisis | `#/observabilidad/pos` → tabla *No enviados por sucursal* → `SynerPos` / `Terminales` | No reenviar duplicado sin comprobar en `SynerPos` si la venta ya fue afectada en Intelisis |
| `sire_estancada` | Revisar `IdCarga`, período y `MensajeEstado` con contabilidad / responsable SIRE | `#/observabilidad` (y `#/observabilidad/libros` en fase 1.1) | No cerrar manualmente en BD sin coordinación con el responsable funcional |
| `frescura` | Distinguir `motivo = etl_error` (revisar `obs.etl_ejecucion` / linked server) vs `origen_sin_actividad` (verificar sistema fuente) | Banda superior `BandaFrescura` (tooltip con `etl_estado` y `etl_ultimo_ok`) | No asumir que el negocio se detuvo antes de confirmar que el ETL corrió en `OK` |

---

## Canales

| Fase | Canal | Regla |
|---|---|---|
| MVP | Bandeja en la UI (`obs.vw_alertas_abiertas`) + pestaña Historial (`obs.vw_alertas_historial`) | obligatorio |
| MVP | Correo a `ti-operaciones@` | solo `alta` y `critica`, incluyendo `valor_actual`, `accion_sugerida` y enlace a `ruta_ui` |
| 1.1 | Teams (webhook) | agrupado cada 15 min, no por evento individual |
| 1.1 | Silenciar por mantenimiento | `silenciada_hasta` con motivo y usuario |

**Política estricta cero PII:** nunca incluir DNI, nombre de cliente, email ni respuesta cruda en alertas ni correos. El mensaje describe el proceso, la sucursal o código de error y el conteo/monto agregado.

---

## Escalamiento y SLO de respuesta

| Severidad | Primera respuesta | Escala a |
|---|---|---|
| crítica | 15 min | Jefe de TI + guardia |
| alta | 1 h | Responsable de FE / SUNAT |
| media | 1 día hábil | Dueño del proceso |

Si una alerta `crítica` sigue abierta a los 30 min, se re-notifica aunque esté dentro del silencio (regla de escalamiento, fase 1.1). El **MTTR** por severidad y por proceso se mide automáticamente a partir de `primera` y `resuelta_en` en `obs.alerta_evento`.

---

## Lo que **no** alertamos (y por qué)

| Situación | Motivo |
|---|---|
| `OMITIDO_VALIDACION` en FE | Es una decisión de negocio, no un fallo técnico |
| Zombis `PROCESANDO` con > 24 h de antigüedad (p. ej. los 7 de sep–nov 2026) | Mantendrían `fe_procesando` permanentemente en rojo; se muestran en el panel de diagnóstico de P2 para limpieza ordenada |
| `FE_Portal` con 2 días de antigüedad | Su cadencia depende de cargas XLSX en días hábiles (umbral 72 h) |
| `SunatApiUsoHttp` con < 20 llamadas en 15 min | Evita disparar `sunat_429` por 1 sola respuesta 429 en tráfico casi nulo |
| `SynerLogPU` con miles de errores GraphQL | Ruido estructural conocido; se mide como tasa en P4, no como alerta |
| Cargas inactivas de `FE_Portal` (`Activa = 0`) | Son fotos históricas reemplazadas por recargas vigentes |
| Diferencias de conciliación < 0,5% | Tolerancia acordada por ventana de corte |

---

## Verificación de las reglas (antes de producción)

1. Ejecutar `sp_evaluar_alertas` con copia de datos reales → debe abrir solo las alertas vigentes (y **no** disparar `fe_procesando` por zombis > 24 h ni falsear `sunat_429` por UTC).
2. Forzar cada una de las 9 condiciones en QA → exactamente una alerta por clave, con `valor_actual` y `mensaje` poblados.
3. Ejecutar dos veces seguidas → **no** duplica; incrementa `veces` y actualiza `ultima`.
4. Resolver la condición y re-evaluar → pasa a `estado = 'resuelta'` y registra `resuelta_en` (MTTR calculable).
5. Reintroducir la condición antes de `silencio_min` → no reabre ni notifica; después de `silencio_min` → abre nuevo episodio.

## Mapa alerta → KPI / Señal

`fe_error`, `fe_procesando` → K01 · `fe_worker` → S02 · `sunat_429` → K06 · `sunat_trabajo_error` → K07 · `pos_backlog`, `pos_no_enviados` → K09 · `sire_estancada` → K08 · `frescura` → S01 + S03.
