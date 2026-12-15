// Facturacion personal: cada usuario configura su propio emisor (nombre,
// RUC, telefono, etc.), sus propias lineas recurrentes (a quien le
// factura) y lleva su propio consecutivo -- todo escopeado por
// req.usuario.id, nunca por empresa_id (ver migracion 085). Asi Joao
// Acosta puede facturar a sus clientes sin ver ni tocar los datos/lineas
// de Edwin, y viceversa; el acceso a la pantalla se controla con el
// permiso normal de menu ('facturacion'), no con requireSuperAdmin.

const { pool } = require('../config/db');
const { enviarCorreo } = require('../utils/correo');

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const ITBMS_PORCENTAJE = 0.07;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function listarLineas(req, res, next) {
  try {
    const { rows } = await pool.query(
      'select * from facturacion_lineas where usuario_id = $1 and activo = true order by cliente_nombre',
      [req.usuario.id]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

async function crearLinea(req, res, next) {
  try {
    const { cliente_nombre, cliente_direccion, descripcion_base, monto } = req.body;
    if (!cliente_nombre?.trim() || !descripcion_base?.trim() || monto == null) {
      return res.status(400).json({ mensaje: 'cliente_nombre, descripcion_base y monto son requeridos' });
    }
    const { rows } = await pool.query(
      `insert into facturacion_lineas (usuario_id, cliente_nombre, cliente_direccion, descripcion_base, monto)
       values ($1,$2,$3,$4,$5) returning *`,
      [req.usuario.id, cliente_nombre.trim(), cliente_direccion || null, descripcion_base.trim(), monto]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
}

// Update parcial: solo toca las columnas que vienen en el body (ej.
// desactivarLinea() en el frontend solo manda { activo: false }, y no
// debe borrar cliente_direccion/auto_envio_* por no venir incluidos).
async function actualizarLinea(req, res, next) {
  try {
    const body = req.body || {};
    const campos = [];
    const valores = [];
    let i = 1;
    const set = (columna, valor) => { campos.push(`${columna} = $${i++}`); valores.push(valor); };

    if (body.cliente_nombre !== undefined) set('cliente_nombre', body.cliente_nombre);
    if ('cliente_direccion' in body) set('cliente_direccion', body.cliente_direccion ?? null);
    if (body.descripcion_base !== undefined) set('descripcion_base', body.descripcion_base);
    if (body.monto !== undefined) set('monto', body.monto);
    if (body.activo !== undefined) set('activo', body.activo);
    if ('auto_envio_dia' in body) {
      const dia = body.auto_envio_dia;
      if (dia != null && (dia < 1 || dia > 28)) {
        return res.status(400).json({ mensaje: 'El día de envío automático debe estar entre 1 y 28' });
      }
      set('auto_envio_dia', dia ?? null);
    }
    if ('auto_envio_destinatario' in body) {
      const destinatario = body.auto_envio_destinatario;
      if (destinatario && !EMAIL_REGEX.test(destinatario)) {
        return res.status(400).json({ mensaje: 'El correo de envío automático no es válido' });
      }
      set('auto_envio_destinatario', destinatario || null);
    }
    if (body.auto_envio_aplica_itbms !== undefined) set('auto_envio_aplica_itbms', !!body.auto_envio_aplica_itbms);
    if ('auto_envio_asunto' in body) set('auto_envio_asunto', body.auto_envio_asunto?.trim() || null);
    if ('auto_envio_cuerpo' in body) set('auto_envio_cuerpo', body.auto_envio_cuerpo?.trim() || null);

    if (!campos.length) return res.status(400).json({ mensaje: 'Nada para actualizar' });

    valores.push(req.params.id, req.usuario.id);
    const { rows } = await pool.query(
      `update facturacion_lineas set ${campos.join(', ')} where id = $${i++} and usuario_id = $${i} returning *`,
      valores
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'Linea de facturacion no encontrada' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

async function historial(req, res, next) {
  try {
    const { linea_id } = req.query;
    if (!linea_id) return res.status(400).json({ mensaje: 'linea_id es requerido' });
    // La linea tiene que ser del usuario que pregunta -- evita que
    // adivinando un linea_id ajeno alguien vea montos/facturas de otro.
    const { rows: lineaRows } = await pool.query(
      'select id from facturacion_lineas where id = $1 and usuario_id = $2',
      [linea_id, req.usuario.id]
    );
    if (!lineaRows[0]) return res.status(404).json({ mensaje: 'Linea de facturacion no encontrada' });
    const { rows } = await pool.query(
      'select * from facturas where linea_id = $1 order by numero desc',
      [linea_id]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

async function obtenerAjustes(req, res, next) {
  try {
    // Si el usuario todavia no configuro sus datos de emisor (primera vez
    // que entra a la pantalla), se crea una fila vacia en vez de devolver
    // 404 -- asi el frontend siempre tiene algo que mostrar/editar.
    const { rows } = await pool.query(
      `insert into facturacion_ajustes (usuario_id, emisor_nombre, siguiente_consecutivo)
       values ($1, '', 1)
       on conflict (usuario_id) do update set usuario_id = excluded.usuario_id
       returning *`,
      [req.usuario.id]
    );
    res.json(rows[0]);
  } catch (err) { next(err); }
}

async function actualizarAjustes(req, res, next) {
  try {
    const { emisor_nombre, emisor_identificacion, emisor_telefono, emisor_email, emisor_direccion, emisor_titulo } = req.body;
    const { rows } = await pool.query(
      `insert into facturacion_ajustes (usuario_id, emisor_nombre, emisor_identificacion, emisor_telefono, emisor_email, emisor_direccion, emisor_titulo, siguiente_consecutivo)
       values ($1, coalesce($2, ''), $3, $4, $5, $6, $7, 1)
       on conflict (usuario_id) do update set
         emisor_nombre = coalesce($2, facturacion_ajustes.emisor_nombre),
         emisor_identificacion = coalesce($3, facturacion_ajustes.emisor_identificacion),
         emisor_telefono = coalesce($4, facturacion_ajustes.emisor_telefono),
         emisor_email = coalesce($5, facturacion_ajustes.emisor_email),
         emisor_direccion = coalesce($6, facturacion_ajustes.emisor_direccion),
         emisor_titulo = coalesce($7, facturacion_ajustes.emisor_titulo)
       returning *`,
      [req.usuario.id, emisor_nombre, emisor_identificacion, emisor_telefono, emisor_email, emisor_direccion, emisor_titulo]
    );
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// Dentro de una transaccion: toma el consecutivo del usuario (una fila por
// usuario en facturacion_ajustes -- compartido entre todas SUS lineas,
// igual que en el Excel original donde los numeros de CioCore y Bluecore
// se intercalaban), arma la descripcion con el mes/año de "fecha", y
// guarda el renglon en "facturas". Generar mas de una vez la misma
// linea en el mismo mes/año esta permitido a proposito (ver migracion
// 086) -- el frontend solo avisa que ya existe una, no lo bloquea.
// Usada tanto por POST /generar (HTTP) como por el job de envio
// automatico (ver jobs/facturacionAutomatica.js) -- por eso no toca
// req/res, solo recibe los datos ya resueltos y devuelve/lanza.
async function generarFacturaCore({ usuarioId, lineaId, fecha, aplicaItbms, montoOverride, descripcionOverride }) {
  const client = await pool.connect();
  try {
    const { rows: lineaRows } = await client.query(
      'select * from facturacion_lineas where id = $1 and usuario_id = $2 and activo = true',
      [lineaId, usuarioId]
    );
    const linea = lineaRows[0];
    if (!linea) {
      const err = new Error('Linea de facturacion no encontrada');
      err.status = 404;
      throw err;
    }

    const fechaObj = new Date(`${fecha}T00:00:00`);
    const periodoMes = fechaObj.getMonth() + 1;
    const periodoAnio = fechaObj.getFullYear();
    // El monto y la descripcion se pueden editar en pantalla antes de
    // generar (ej. un mes con un monto distinto, o una nota puntual en la
    // descripcion) -- si no llegan, se usan los valores por defecto de la
    // linea, igual que antes.
    const descripcion = descripcionOverride?.trim() || `${linea.descripcion_base} - ${MESES[fechaObj.getMonth()]}/${periodoAnio}`;
    const monto = montoOverride != null && montoOverride !== '' ? Number(montoOverride) : Number(linea.monto);
    const itbmsMonto = aplicaItbms ? Math.round(monto * ITBMS_PORCENTAJE * 100) / 100 : 0;
    const total = monto + itbmsMonto;

    await client.query('begin');

    // on conflict: si todavia no tiene fila de ajustes (nunca entro a
    // configurarla), arranca el consecutivo en 1 automaticamente.
    const { rows: ajusteRows } = await client.query(
      `insert into facturacion_ajustes (usuario_id, emisor_nombre, siguiente_consecutivo)
       values ($1, '', 2)
       on conflict (usuario_id) do update set siguiente_consecutivo = facturacion_ajustes.siguiente_consecutivo + 1
       returning (siguiente_consecutivo - 1) as numero, emisor_nombre, emisor_identificacion, emisor_telefono, emisor_email, emisor_direccion, emisor_titulo`,
      [usuarioId]
    );
    const ajuste = ajusteRows[0];

    const { rows: facturaRows } = await client.query(
      `insert into facturas (numero, linea_id, descripcion, periodo_mes, periodo_anio, fecha, monto, aplica_itbms, itbms_monto, total, creado_por)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       returning *`,
      [ajuste.numero, lineaId, descripcion, periodoMes, periodoAnio, fecha, monto, !!aplicaItbms, itbmsMonto, total, usuarioId]
    );

    await client.query('commit');

    return {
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
    };
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

// POST /api/facturacion/generar  { linea_id, fecha, aplica_itbms, monto, descripcion }
async function generar(req, res, next) {
  try {
    const { linea_id, fecha, aplica_itbms, monto: montoOverride, descripcion: descripcionOverride } = req.body;
    if (!linea_id || !fecha) {
      return res.status(400).json({ mensaje: 'linea_id y fecha son requeridos' });
    }
    const resultado = await generarFacturaCore({
      usuarioId: req.usuario.id,
      lineaId: linea_id,
      fecha,
      aplicaItbms: aplica_itbms,
      montoOverride,
      descripcionOverride,
    });
    res.status(201).json(resultado);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ mensaje: err.message });
    // Generar mas de una factura para la misma linea en el mismo
    // mes/año esta permitido (el aviso en pantalla es solo informativo,
    // ver migracion 086) -- este 23505 solo puede ser una colision real
    // del numero (defensivo; no deberia pasar, el consecutivo se toma
    // dentro de la misma transaccion).
    if (err.code === '23505') {
      return res.status(409).json({ mensaje: 'No se pudo generar la factura, intenta de nuevo.' });
    }
    next(err);
  }
}

// Convierte "a@x.com, b@y.com" en ['a@x.com', 'b@y.com'] (trim + descarta
// vacios) -- usado para destinatario/cc/bcc, que en el popup del
// frontend son un solo input de texto separado por comas.
function parseCorreos(valor) {
  if (!valor) return [];
  return String(valor).split(',').map((s) => s.trim()).filter(Boolean);
}

// POST /api/facturacion/facturas/:id/enviar-pdf
// { destinatario, cc, bcc, asunto, cuerpo, pdfBase64 }
// El PDF ya viene armado del lado del frontend (pdfmake) -- este endpoint
// solo lo adjunta y lo manda por correo via el mismo canal (Microsoft
// Graph) que usa el resto de la app (ver enviarChecklistPdfPorCorreo en
// equiposAsignados.controller.js). La factura tiene que ser del usuario
// que pide el envio -- evita que adivinando un id ajeno alguien mande el
// PDF de otro. asunto/cuerpo son opcionales -- si no llegan, se arma el
// texto por defecto de siempre.
async function enviarFacturaPorCorreo(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select f.numero, l.cliente_nombre
       from facturas f
       join facturacion_lineas l on l.id = f.linea_id
       where f.id = $1 and f.creado_por = $2`,
      [req.params.id, req.usuario.id]
    );
    const factura = rows[0];
    if (!factura) return res.status(404).json({ mensaje: 'Factura no encontrada' });

    const destinatarios = parseCorreos(req.body?.destinatario);
    const cc = parseCorreos(req.body?.cc);
    const bcc = parseCorreos(req.body?.bcc);
    const pdfBase64 = req.body?.pdfBase64;

    if (!destinatarios.length || destinatarios.some((d) => !EMAIL_REGEX.test(d))) {
      return res.status(400).json({ mensaje: 'Ingresa un correo válido en el destinatario' });
    }
    if ([...cc, ...bcc].some((d) => !EMAIL_REGEX.test(d))) {
      return res.status(400).json({ mensaje: 'Ingresa correos válidos en CC/BCC' });
    }
    if (!pdfBase64 || typeof pdfBase64 !== 'string') {
      return res.status(400).json({ mensaje: 'pdfBase64 es requerido' });
    }

    const asunto = String(req.body?.asunto || '').trim() || `Factura #${factura.numero} - ${factura.cliente_nombre}`;
    const cuerpo = String(req.body?.cuerpo || '').trim() || `Adjunto la factura #${factura.numero} de ${factura.cliente_nombre} en PDF.`;

    await enviarCorreo({
      destinatario: destinatarios,
      cc: cc.length ? cc : undefined,
      bcc: bcc.length ? bcc : undefined,
      asunto,
      texto: cuerpo,
      html: `<p>${cuerpo}</p>`,
      attachments: [{ nombre: `factura-${factura.numero}.pdf`, contentBase64: pdfBase64, contentType: 'application/pdf' }],
    });

    res.json({ ok: true, mensaje: 'Correo enviado correctamente' });
  } catch (err) { next(err); }
}

module.exports = { listarLineas, crearLinea, actualizarLinea, historial, obtenerAjustes, actualizarAjustes, generar, generarFacturaCore, enviarFacturaPorCorreo };
