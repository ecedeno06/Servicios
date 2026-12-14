// Facturacion personal de Edwin a CioCore y Bluecore (consultoria por fuera
// de los Clientes/Contratos de cada tenant) -- ver nota en la migracion 084.
// Todo este modulo es global (sin empresa_id), gateado solo por
// requireSuperAdmin (ver facturacion.routes.js), igual que empresas.controller.js.

const { pool } = require('../config/db');

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const ITBMS_PORCENTAJE = 0.07;

async function listarLineas(req, res, next) {
  try {
    const { rows } = await pool.query(
      'select * from facturacion_lineas where activo = true order by cliente_nombre'
    );
    res.json(rows);
  } catch (err) { next(err); }
}

async function historial(req, res, next) {
  try {
    const { linea_id } = req.query;
    const params = [];
    let where = '';
    if (linea_id) {
      params.push(linea_id);
      where = 'where linea_id = $1';
    }
    const { rows } = await pool.query(
      `select * from facturas ${where} order by numero desc`,
      params
    );
    res.json(rows);
  } catch (err) { next(err); }
}

async function obtenerAjustes(req, res, next) {
  try {
    const { rows } = await pool.query('select * from facturacion_ajustes limit 1');
    res.json(rows[0] || null);
  } catch (err) { next(err); }
}

async function actualizarAjustes(req, res, next) {
  try {
    const { emisor_nombre, emisor_identificacion, emisor_telefono, emisor_email, emisor_direccion, emisor_titulo } = req.body;
    const { rows } = await pool.query(
      `update facturacion_ajustes set
         emisor_nombre = coalesce($1, emisor_nombre),
         emisor_identificacion = coalesce($2, emisor_identificacion),
         emisor_telefono = coalesce($3, emisor_telefono),
         emisor_email = coalesce($4, emisor_email),
         emisor_direccion = coalesce($5, emisor_direccion),
         emisor_titulo = coalesce($6, emisor_titulo)
       returning *`,
      [emisor_nombre, emisor_identificacion, emisor_telefono, emisor_email, emisor_direccion, emisor_titulo]
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'No hay ajustes de facturacion configurados' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// POST /api/facturacion/generar  { linea_id, fecha, aplica_itbms }
// Dentro de una transaccion: toma el consecutivo global (una sola fila en
// facturacion_ajustes, compartida entre todas las lineas -- igual que en el
// Excel, donde los numeros de CioCore y Bluecore se intercalan), arma la
// descripcion con el mes/año de "fecha", y guarda el renglon en "facturas".
// El unique (linea_id, periodo_mes, periodo_anio) evita generar dos veces
// la del mismo mes por error.
async function generar(req, res, next) {
  const client = await pool.connect();
  try {
    const { linea_id, fecha, aplica_itbms, monto: montoOverride, descripcion: descripcionOverride } = req.body;
    if (!linea_id || !fecha) {
      return res.status(400).json({ mensaje: 'linea_id y fecha son requeridos' });
    }

    const { rows: lineaRows } = await client.query(
      'select * from facturacion_lineas where id = $1 and activo = true',
      [linea_id]
    );
    const linea = lineaRows[0];
    if (!linea) return res.status(404).json({ mensaje: 'Linea de facturacion no encontrada' });

    const fechaObj = new Date(`${fecha}T00:00:00`);
    const periodoMes = fechaObj.getMonth() + 1;
    const periodoAnio = fechaObj.getFullYear();
    // El monto y la descripcion se pueden editar en pantalla antes de
    // generar (ej. un mes con un monto distinto, o una nota puntual en la
    // descripcion) -- si no llegan, se usan los valores por defecto de la
    // linea, igual que antes.
    const descripcion = descripcionOverride?.trim() || `${linea.descripcion_base} - ${MESES[fechaObj.getMonth()]}/${periodoAnio}`;
    const monto = montoOverride != null && montoOverride !== '' ? Number(montoOverride) : Number(linea.monto);
    const itbmsMonto = aplica_itbms ? Math.round(monto * ITBMS_PORCENTAJE * 100) / 100 : 0;
    const total = monto + itbmsMonto;

    await client.query('begin');

    const { rows: ajusteRows } = await client.query(
      'update facturacion_ajustes set siguiente_consecutivo = siguiente_consecutivo + 1 returning siguiente_consecutivo - 1 as numero, emisor_nombre, emisor_identificacion, emisor_telefono, emisor_email, emisor_direccion, emisor_titulo'
    );
    const ajuste = ajusteRows[0];
    if (!ajuste) throw new Error('No hay ajustes de facturacion configurados (facturacion_ajustes vacia)');

    const { rows: facturaRows } = await client.query(
      `insert into facturas (numero, linea_id, descripcion, periodo_mes, periodo_anio, fecha, monto, aplica_itbms, itbms_monto, total, creado_por)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       returning *`,
      [ajuste.numero, linea_id, descripcion, periodoMes, periodoAnio, fecha, monto, !!aplica_itbms, itbmsMonto, total, req.usuario.id]
    );

    await client.query('commit');

    res.status(201).json({
      factura: facturaRows[0],
      linea,
      emisor: {
        emisor_nombre: ajuste.emisor_nombre,
        emisor_identificacion: ajuste.emisor_identificacion,
        emisor_telefono: ajuste.emisor_telefono,
        emisor_email: ajuste.emisor_email,
        emisor_direccion: ajuste.emisor_direccion,
        emisor_titulo: ajuste.emisor_titulo,
      },
    });
  } catch (err) {
    await client.query('rollback');
    if (err.code === '23505') {
      return res.status(409).json({ mensaje: 'Ya se generó la factura de este período para esta línea.' });
    }
    next(err);
  } finally {
    client.release();
  }
}

module.exports = { listarLineas, historial, obtenerAjustes, actualizarAjustes, generar };
