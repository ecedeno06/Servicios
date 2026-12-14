-- Migracion 085: Facturacion deja de ser "solo Edwin" (un unico emisor
-- global, gateado por es_super_admin) y pasa a ser por-usuario: cada
-- usuario con el permiso correspondiente configura su propio emisor
-- (nombre/RUC/telefono/etc.), sus propias lineas recurrentes (a quien le
-- factura) y lleva su propio consecutivo independiente. Pensado para que
-- Joao Acosta (y cualquier otro usuario futuro) pueda facturar a SUS
-- clientes sin tocar ni ver los datos de Edwin, y viceversa.

-- facturacion_ajustes deja de ser una fila "singleton" -- una fila por
-- usuario. La fila existente (Edwin) se asigna al usuario que ya aparece
-- como creado_por en la factura ya emitida (numero 300).
alter table facturacion_ajustes add column if not exists usuario_id uuid references usuarios(id);
update facturacion_ajustes set usuario_id = (select creado_por from facturas order by created_at limit 1)
  where usuario_id is null;
alter table facturacion_ajustes alter column usuario_id set not null;
alter table facturacion_ajustes add constraint facturacion_ajustes_usuario_id_key unique (usuario_id);

-- facturacion_lineas: cada linea recurrente pertenece a un usuario (antes
-- eran globales, compartidas por cualquiera que entrara a la pantalla).
alter table facturacion_lineas add column if not exists usuario_id uuid references usuarios(id);
update facturacion_lineas set usuario_id = (select creado_por from facturas order by created_at limit 1)
  where usuario_id is null;
alter table facturacion_lineas alter column usuario_id set not null;
create index if not exists idx_facturacion_lineas_usuario on facturacion_lineas(usuario_id);

-- facturas: el consecutivo era global entre todas las lineas; ahora cada
-- usuario lleva el suyo, asi que el numero solo tiene que ser unico POR
-- usuario (creado_por), no en toda la tabla.
alter table facturas drop constraint if exists facturas_numero_key;
alter table facturas add constraint facturas_creado_por_numero_key unique (creado_por, numero);

-- Deja de vivir fuera de la matriz de permisos (ya no es una pantalla
-- "cross-empresa" tipo Empresas/Politica de password -- ahora cada
-- usuario ve y administra solo SUS propios datos, igual que Clientes o
-- Carrito de Compras).
insert into menus (codigo, nombre, ruta, icono, orden) values
    ('facturacion', 'Facturación', '/facturacion', 'facturacion', 37)
on conflict (codigo) do nothing;

with datos (rol_codigo, permiso_codigo) as (
    values
    ('admin', 'ver'),
    ('admin', 'crear'),
    ('admin', 'editar'),
    ('supervisor', 'ver'),
    ('supervisor', 'crear'),
    ('supervisor', 'editar')
)
insert into rol_menu_permisos (rol_id, menu_id, permiso_id)
select r.id, m.id, p.id
from datos d
join roles r on r.codigo = d.rol_codigo
join menus m on m.codigo = 'facturacion'
join permisos p on p.codigo = d.permiso_codigo
on conflict (rol_id, menu_id, permiso_id) do nothing;

-- -----------------------------------------------------------------------
-- ROLLBACK (no se ejecuta solo -- correr a mano si hay que revertir esto)
-- -----------------------------------------------------------------------
-- delete from rol_menu_permisos where menu_id = (select id from menus where codigo = 'facturacion');
-- delete from menus where codigo = 'facturacion';
-- alter table facturas drop constraint if exists facturas_creado_por_numero_key;
-- alter table facturas add constraint facturas_numero_key unique (numero);
-- alter table facturacion_lineas drop column if exists usuario_id;
-- alter table facturacion_ajustes drop constraint if exists facturacion_ajustes_usuario_id_key;
-- alter table facturacion_ajustes drop column if exists usuario_id;
