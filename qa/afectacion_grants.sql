-- SynerCheck · Diagnostico de afectacion en Intelisis (PUnidas)
-- ---------------------------------------------------------------------------
-- El detalle de un comprobante (pestanas SynerPos e Intelisis UFE) explica
-- por que una venta esta SINAFECTAR o PENDIENTE leyendo:
--
--   - dbo.AfectarBitacora  (intentos, codigo Ok, usuario)
--   - dbo.MensajeLista     (descripcion y tipo del codigo)
--   - dbo.Mov              (si se genero el movimiento VTAS)
--   - dbo.SerieLoteMov     (lote/serie de cada linea)
--   - dbo.SerieLote        (existencia del lote en el almacen)
--   - dbo.Inv              (transitos pendientes hacia el almacen de la venta)
--   - dbo.InvD             (articulos y cantidades de esos transitos)
--   - dbo.Usuario          (nombre del cajero; solo 2 columnas)
--
-- dbo.Venta y dbo.Sucursal ya estan otorgadas al login de lectura.
--
-- Ejecutar con un login administrador de PUnidas. Ajustar [syner_fe] si el
-- login de INTELISIS_USER cambia.
--
-- Todos los GRANT son de solo lectura: la aplicacion nunca escribe en
-- Intelisis.

USE PUnidas;
GO

GRANT SELECT ON dbo.AfectarBitacora TO [syner_fe];
GRANT SELECT ON dbo.MensajeLista TO [syner_fe];
GRANT SELECT ON dbo.Mov TO [syner_fe];
GRANT SELECT ON dbo.SerieLoteMov TO [syner_fe];
GRANT SELECT ON dbo.SerieLote TO [syner_fe];
GRANT SELECT ON dbo.Inv TO [syner_fe];
GRANT SELECT ON dbo.InvD TO [syner_fe];

-- dbo.Usuario guarda hashes de contrasena: se otorgan solo las columnas
-- necesarias para mostrar el nombre del cajero (el codigo ya viene en
-- AfectarBitacora.Usuario). No otorgar SELECT sobre toda la tabla.
GRANT SELECT ON dbo.Usuario (Usuario, Nombre) TO [syner_fe];
GO

-- Verificacion (debe devolver filas, no "permission denied"):
--   SELECT TOP 1 Ok, OkRef FROM dbo.AfectarBitacora WITH (NOLOCK);
--   SELECT TOP 1 Descripcion FROM dbo.MensajeLista WITH (NOLOCK);
--   SELECT TOP 1 ID FROM dbo.Mov WITH (NOLOCK);
--   SELECT TOP 1 ID, Articulo, SerieLote FROM dbo.SerieLoteMov WITH (NOLOCK);
--   SELECT TOP 1 Sucursal, Articulo, SerieLote FROM dbo.SerieLote WITH (NOLOCK);
--   SELECT TOP 1 ID, Mov, MovID, Estatus, Sucursal, AlmacenDestino FROM dbo.Inv WITH (NOLOCK);
--   SELECT TOP 1 ID, Articulo, Cantidad FROM dbo.InvD WITH (NOLOCK);
--   SELECT TOP 1 Usuario, Nombre FROM dbo.Usuario WITH (NOLOCK);

-- Reversa (si hay que retirar el acceso):
--   REVOKE SELECT ON dbo.AfectarBitacora TO [syner_fe];
--   REVOKE SELECT ON dbo.MensajeLista TO [syner_fe];
--   REVOKE SELECT ON dbo.Mov TO [syner_fe];
--   REVOKE SELECT ON dbo.SerieLoteMov TO [syner_fe];
--   REVOKE SELECT ON dbo.SerieLote TO [syner_fe];
--   REVOKE SELECT ON dbo.Inv TO [syner_fe];
--   REVOKE SELECT ON dbo.InvD TO [syner_fe];
--   REVOKE SELECT ON dbo.Usuario (Usuario, Nombre) TO [syner_fe];
