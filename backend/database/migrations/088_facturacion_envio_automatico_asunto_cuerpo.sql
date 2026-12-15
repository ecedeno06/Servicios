-- Migracion 088: asunto/cuerpo configurables para el correo del envio
-- automatico (ver migracion 087). Si quedan vacios, el job usa el texto
-- por defecto de siempre ("Factura #N - Cliente" / "Adjunto la factura...").
-- Admiten los tokens {{numero}} y {{cliente}}, reemplazados al enviar.
alter table facturacion_lineas add column if not exists auto_envio_asunto text;
alter table facturacion_lineas add column if not exists auto_envio_cuerpo text;

-- -----------------------------------------------------------------------
-- ROLLBACK (no se ejecuta solo -- correr a mano si hay que revertir esto)
-- -----------------------------------------------------------------------
-- alter table facturacion_lineas drop column if exists auto_envio_asunto;
-- alter table facturacion_lineas drop column if exists auto_envio_cuerpo;
