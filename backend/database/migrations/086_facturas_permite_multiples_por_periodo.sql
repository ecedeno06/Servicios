-- Migracion 086: el aviso de "ya existe una factura generada para ese
-- mes/año de esta línea" debe ser solo informativo (ya se muestra en
-- pantalla), no un bloqueo real -- a veces hace falta una factura extra
-- dentro del mismo período (ej. un cargo adicional puntual). Se quita el
-- unique que lo impedia; el consecutivo (numero) por usuario sigue
-- siendo unico (facturas_creado_por_numero_key, migracion 085).
alter table facturas drop constraint if exists facturas_linea_id_periodo_mes_periodo_anio_key;

-- -----------------------------------------------------------------------
-- ROLLBACK (no se ejecuta solo -- correr a mano si hay que revertir esto)
-- -----------------------------------------------------------------------
-- alter table facturas add constraint facturas_linea_id_periodo_mes_periodo_anio_key unique (linea_id, periodo_mes, periodo_anio);
