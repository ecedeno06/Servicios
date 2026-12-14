-- Migracion 084: Facturacion personal de Edwin a CioCore y Bluecore.
--
-- A diferencia del resto del sistema, esto NO es una funcionalidad de un
-- tenant (empresa) para sus propios Clientes/Contratos -- "CioCore" y
-- "Bluecore" son en realidad dos de las empresas (tenants) de este mismo
-- sistema multi-compania, y lo que se factura aqui es la consultoria
-- personal de Edwin hacia esas dos empresas, por fuera de cualquier
-- Cliente/Contrato interno. Por eso estas 3 tablas son globales (sin
-- empresa_id) y la pantalla se gatea solo con requireSuperAdmin, igual que
-- la pantalla "Empresas" (ver empresas.routes.js) -- no por la matriz
-- rol_menu_permisos, y por eso tampoco se da de alta en "menus".

-- Una sola fila: datos del emisor (Edwin, como consultor independiente) +
-- el consecutivo global, compartido entre todas las lineas de facturacion.
create table if not exists facturacion_ajustes (
    id                      uuid primary key default gen_random_uuid(),
    emisor_nombre           text not null,
    emisor_identificacion   text,
    emisor_telefono         text,
    emisor_email            text,
    emisor_direccion        text,
    emisor_titulo           text,
    siguiente_consecutivo   integer not null default 1,
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now()
);

-- Las lineas recurrentes mensuales a facturar. "cliente_nombre"/
-- "cliente_direccion" son texto libre (no FK a "empresas") a proposito --
-- lo que se factura es una relacion de consultoria personal, no el tenant
-- de software que coincide en nombre.
create table if not exists facturacion_lineas (
    id                  uuid primary key default gen_random_uuid(),
    cliente_nombre      text not null,
    cliente_direccion   text,
    descripcion_base    text not null,
    monto               numeric(12,2) not null check (monto >= 0),
    activo              boolean not null default true,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

-- Ledger de facturas ya generadas -- reemplaza la hoja "Consecutivo" que
-- hoy se llena a mano en el Excel.
create table if not exists facturas (
    id              uuid primary key default gen_random_uuid(),
    numero          integer not null unique,
    linea_id        uuid not null references facturacion_lineas(id) on delete restrict,
    descripcion     text not null,
    periodo_mes     integer not null check (periodo_mes between 1 and 12),
    periodo_anio    integer not null,
    fecha           date not null,
    monto           numeric(12,2) not null,
    aplica_itbms    boolean not null default false,
    itbms_monto     numeric(12,2) not null default 0,
    total           numeric(12,2) not null,
    creado_por      uuid not null references usuarios(id),
    created_at      timestamptz not null default now(),
    -- Evita generar dos veces la factura del mismo mes para la misma linea.
    unique (linea_id, periodo_mes, periodo_anio)
);

create index if not exists idx_facturas_linea on facturas(linea_id);

drop trigger if exists trg_set_updated_at on facturacion_ajustes;
create trigger trg_set_updated_at before update on facturacion_ajustes for each row execute function set_updated_at();

drop trigger if exists trg_set_updated_at on facturacion_lineas;
create trigger trg_set_updated_at before update on facturacion_lineas for each row execute function set_updated_at();

-- Siembra de la fila unica de ajustes -- datos de contacto/RUC del emisor
-- a proposito NO se versionan aqui (son datos personales): se cargaron
-- directo en la base vía PUT /api/facturacion/ajustes al aplicar esta
-- migracion. El consecutivo si se versiona: el Excel que se uso hasta
-- ahora llega a 224, pero ya hay facturas mas recientes sin anotar ahi --
-- continua en 300 (el siguiente numero a usar sera justamente ese).
insert into facturacion_ajustes (emisor_nombre, siguiente_consecutivo)
select '', 300
where not exists (select 1 from facturacion_ajustes);

insert into facturacion_lineas (cliente_nombre, cliente_direccion, descripcion_base, monto)
select 'CioCore', null, 'Servicios Profesionales Seguridad IT', 1150.00
where not exists (select 1 from facturacion_lineas where cliente_nombre = 'CioCore');

insert into facturacion_lineas (cliente_nombre, cliente_direccion, descripcion_base, monto)
select 'Bluecore', 'Ciudad del Saber, No. 140 A', 'Servicio de Project Manager', 1100.00
where not exists (select 1 from facturacion_lineas where cliente_nombre = 'Bluecore');

-- -----------------------------------------------------------------------
-- ROLLBACK (no se ejecuta solo -- correr a mano si hay que revertir esto)
-- -----------------------------------------------------------------------
-- drop table if exists facturas;
-- drop table if exists facturacion_lineas;
-- drop table if exists facturacion_ajustes;
