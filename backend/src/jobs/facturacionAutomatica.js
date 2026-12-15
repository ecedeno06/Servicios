// Envio automatico de facturas recurrentes (ver migracion 087). Corre una
// vez al dia; cada linea de facturacion decide POR SI MISMA si hoy le toca
// (columna "auto_envio_dia", 1-28, configurable por fila -- no un dia fijo
// en el codigo) generarse y mandarse por correo a "auto_envio_destinatario".
// Si ya existe una factura de este mes/año para esa linea (generada a mano
// o por este mismo job en una corrida anterior), no se duplica.
const cron = require('node-cron');
const { pool } = require('../config/db');
const { generarFacturaCore } = require('../controllers/facturacion.controller');
const { generarFacturaPdfBase64 } = require('../utils/facturaPdf');
const { enviarCorreo } = require('../utils/correo');

const ZONA_HORARIA = 'America/Panama';

// Reemplaza los tokens {{numero}} / {{cliente}} en el asunto/cuerpo que el
// usuario haya configurado para esta linea (ver migracion 088).
function conTokens(texto, { numero, cliente }) {
  return texto.replace(/\{\{\s*numero\s*\}\}/g, numero).replace(/\{\{\s*cliente\s*\}\}/g, cliente);
}

async function ejecutarEnvioAutomatico(fechaRef = new Date()) {
  const dia = fechaRef.getDate();
  const mes = fechaRef.getMonth() + 1;
  const anio = fechaRef.getFullYear();
  const fechaIso = fechaRef.toISOString().substring(0, 10);

  const { rows: lineas } = await pool.query(
    `select * from facturacion_lineas
     where activo = true and auto_envio_dia = $1 and auto_envio_destinatario is not null`,
    [dia]
  );

  for (const linea of lineas) {
    try {
      const { rows: existentes } = await pool.query(
        'select 1 from facturas where linea_id = $1 and periodo_mes = $2 and periodo_anio = $3',
        [linea.id, mes, anio]
      );
      if (existentes.length) {
        console.log(`[facturacionAutomatica] ${linea.cliente_nombre}: ya existe factura de ${mes}/${anio}, se omite.`);
        continue;
      }

      const resultado = await generarFacturaCore({
        usuarioId: linea.usuario_id,
        lineaId: linea.id,
        fecha: fechaIso,
        aplicaItbms: linea.auto_envio_aplica_itbms,
      });

      const pdfBase64 = await generarFacturaPdfBase64(resultado);
      const tokens = { numero: resultado.factura.numero, cliente: linea.cliente_nombre };
      const asunto = linea.auto_envio_asunto
        ? conTokens(linea.auto_envio_asunto, tokens)
        : `Factura #${resultado.factura.numero} - ${linea.cliente_nombre}`;
      const cuerpo = linea.auto_envio_cuerpo
        ? conTokens(linea.auto_envio_cuerpo, tokens)
        : `Adjunto la factura #${resultado.factura.numero} de ${linea.cliente_nombre} en PDF.`;
      await enviarCorreo({
        destinatario: linea.auto_envio_destinatario,
        asunto,
        texto: cuerpo,
        html: `<p>${cuerpo}</p>`,
        attachments: [{ nombre: `factura-${resultado.factura.numero}.pdf`, contentBase64: pdfBase64, contentType: 'application/pdf' }],
      });

      console.log(`[facturacionAutomatica] ${linea.cliente_nombre}: factura #${resultado.factura.numero} generada y enviada a ${linea.auto_envio_destinatario}.`);
    } catch (err) {
      console.error(`[facturacionAutomatica] Error con la linea ${linea.cliente_nombre} (${linea.id}):`, err);
    }
  }
}

function iniciarJobFacturacionAutomatica() {
  // 8:00am hora de Panama, todos los dias -- cada linea decide si hoy le
  // toca segun su propio "auto_envio_dia".
  cron.schedule('0 8 * * *', () => {
    ejecutarEnvioAutomatico().catch((err) => console.error('[facturacionAutomatica] Error inesperado:', err));
  }, { timezone: ZONA_HORARIA });
  console.log('[facturacionAutomatica] Job programado (8:00am America/Panama, diario).');
}

module.exports = { iniciarJobFacturacionAutomatica, ejecutarEnvioAutomatico };
