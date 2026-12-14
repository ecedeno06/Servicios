-- Migracion 087: envio automatico configurable por linea de facturacion.
--
-- En vez de un dia fijo en el codigo, cada linea recurrente puede marcar
-- "auto_envio_dia" (dia del mes en que se genera y manda sola, 1-28 para
-- que siempre exista ese dia en cualquier mes) y a que correo se manda el
-- PDF. Si "auto_envio_dia" es null, esa linea sigue siendo 100% manual
-- (comportamiento de hoy). El monto facturado sigue siendo el de la linea
-- (facturacion_lineas.monto) -- no se duplica aqui.
alter table facturacion_lineas add column if not exists auto_envio_dia integer check (auto_envio_dia between 1 and 28);
alter table facturacion_lineas add column if not exists auto_envio_destinatario text;
alter table facturacion_lineas add column if not exists auto_envio_aplica_itbms boolean not null default false;

-- CioCore (la linea de Edwin, monto 1150.00): el dia 14 de cada mes,
-- generar y mandar el PDF a csucre@ciocore.com. Si ya existe una factura
-- de ese mes (ej. porque se genero a mano antes), el job no la duplica.
update facturacion_lineas
set auto_envio_dia = 14, auto_envio_destinatario = 'csucre@ciocore.com'
where id = '1df1b874-ad9c-4371-91e5-caa43622471d';

-- -----------------------------------------------------------------------
-- ROLLBACK (no se ejecuta solo -- correr a mano si hay que revertir esto)
-- -----------------------------------------------------------------------
-- alter table facturacion_lineas drop column if exists auto_envio_dia;
-- alter table facturacion_lineas drop column if exists auto_envio_destinatario;
-- alter table facturacion_lineas drop column if exists auto_envio_aplica_itbms;
