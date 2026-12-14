// Genera el PDF de una factura (CioCore/Bluecore) del lado del servidor,
// para el envio automatico por correo (ver jobs/facturacionAutomatica.js).
// Mismo diseno que frontend/src/app/core/services/factura-pdf.service.ts
// (pdfMake, mismas fuentes Roboto) -- aqui con la API de servidor de
// pdfmake (PdfPrinter + fuentes .ttf en disco, en vez de pdfMake.vfs del
// navegador).
const path = require('path');
const PdfPrinter = require('pdfmake');

const FONTS = {
  Roboto: {
    normal: path.join(__dirname, '../assets/fonts/Roboto-Regular.ttf'),
    bold: path.join(__dirname, '../assets/fonts/Roboto-Medium.ttf'),
    italics: path.join(__dirname, '../assets/fonts/Roboto-Italic.ttf'),
    bolditalics: path.join(__dirname, '../assets/fonts/Roboto-MediumItalic.ttf'),
  },
};

const PRIMARY = '#1F4E78';

function formatearFecha(iso) {
  const [anio, mes, dia] = String(iso).substring(0, 10).split('-');
  return `${dia}/${mes}/${anio}`;
}

function formatearMoneda(valor) {
  return `$${Number(valor).toFixed(2)}`;
}

function buildDocDefinition({ factura, linea, emisor }) {
  const fechaCompacta = String(factura.fecha).substring(0, 10).replace(/-/g, '');
  const referencia = `F${fechaCompacta}-${factura.numero}`;

  const filasTotales = [
    [{ text: '', border: [false, false, false, false] }, { text: '', border: [false, false, false, false] }, { text: 'Subtotal', style: 'totalLabel' }, { text: formatearMoneda(factura.monto), style: 'totalValor' }],
  ];
  if (factura.aplica_itbms) {
    filasTotales.push([{ text: '', border: [false, false, false, false] }, { text: '', border: [false, false, false, false] }, { text: 'ITBMS (7%)', style: 'totalLabel' }, { text: formatearMoneda(factura.itbms_monto), style: 'totalValor' }]);
  }
  filasTotales.push([{ text: '', border: [false, false, false, false] }, { text: '', border: [false, false, false, false] }, { text: 'Total', style: 'totalLabelFuerte' }, { text: formatearMoneda(factura.total), style: 'totalValorFuerte' }]);

  return {
    pageSize: 'LETTER',
    pageMargins: [40, 40, 40, 40],
    content: [
      { text: emisor.emisor_nombre, style: 'emisorNombre' },
      ...(emisor.emisor_identificacion ? [{ text: emisor.emisor_identificacion, style: 'emisorLinea' }] : []),
      { text: [emisor.emisor_telefono ? `Tel.: ${emisor.emisor_telefono}  ` : '', emisor.emisor_email ? `email: ${emisor.emisor_email}` : ''].join(''), style: 'emisorLinea' },
      ...(emisor.emisor_direccion ? [{ text: emisor.emisor_direccion, style: 'emisorLinea' }] : []),
      ...(emisor.emisor_titulo ? [{ text: emisor.emisor_titulo, style: 'emisorLinea', margin: [0, 0, 0, 10] }] : []),

      {
        columns: [
          {
            width: '*',
            stack: [
              { text: 'Facturar a:', style: 'th' },
              { text: linea.cliente_nombre, style: 'clienteNombre' },
              ...(linea.cliente_direccion ? [{ text: linea.cliente_direccion, style: 'emisorLinea' }] : []),
            ],
          },
          {
            width: '*',
            stack: [
              { text: 'FECHA', style: 'th' },
              { text: formatearFecha(factura.fecha), style: 'clienteNombre' },
              { text: `Nº DE FACTURA: ${factura.numero}`, style: 'emisorLinea' },
              { text: `Ref.: ${referencia}`, style: 'emisorLinea' },
            ],
          },
        ],
        margin: [0, 10, 0, 16],
      },

      {
        table: {
          headerRows: 1,
          widths: [55, '*', 75, 75],
          body: [
            [
              { text: 'CANTIDAD', style: 'th2' },
              { text: 'DESCRIPCIÓN', style: 'th2' },
              { text: 'PRECIO UNITARIO', style: 'th2' },
              { text: 'TOTAL', style: 'th2' },
            ],
            [
              { text: '1', style: 'td' },
              { text: factura.descripcion, style: 'td' },
              { text: formatearMoneda(factura.monto), style: 'td', alignment: 'right' },
              { text: formatearMoneda(factura.monto), style: 'td', alignment: 'right' },
            ],
          ],
        },
        layout: {
          hLineColor: () => '#B7B7B7',
          vLineColor: () => '#B7B7B7',
          hLineWidth: () => 0.5,
          vLineWidth: () => 0.5,
        },
      },

      {
        table: { widths: ['*', '*', 90, 90], body: filasTotales },
        layout: 'noBorders',
        margin: [0, 8, 0, 0],
      },
    ],
    styles: {
      emisorNombre: { fontSize: 13, bold: true, color: PRIMARY },
      emisorLinea: { fontSize: 8.5, color: '#444444' },
      th: { fontSize: 8, bold: true, color: PRIMARY, margin: [0, 0, 0, 2] },
      clienteNombre: { fontSize: 11, bold: true, margin: [0, 0, 0, 2] },
      th2: { fontSize: 8.5, bold: true, color: 'white', alignment: 'center', fillColor: PRIMARY, margin: [2, 4, 2, 4] },
      td: { fontSize: 9, margin: [2, 4, 2, 4] },
      totalLabel: { fontSize: 9, alignment: 'right', margin: [0, 2, 8, 2] },
      totalValor: { fontSize: 9, alignment: 'right', margin: [0, 2, 0, 2] },
      totalLabelFuerte: { fontSize: 10, bold: true, alignment: 'right', margin: [0, 4, 8, 0] },
      totalValorFuerte: { fontSize: 10, bold: true, alignment: 'right', margin: [0, 4, 0, 0] },
    },
    defaultStyle: { font: 'Roboto' },
  };
}

function generarFacturaPdfBase64(datos) {
  return new Promise((resolve, reject) => {
    try {
      const printer = new PdfPrinter(FONTS);
      const pdfDoc = printer.createPdfKitDocument(buildDocDefinition(datos));
      const chunks = [];
      pdfDoc.on('data', (chunk) => chunks.push(chunk));
      pdfDoc.on('end', () => resolve(Buffer.concat(chunks).toString('base64')));
      pdfDoc.on('error', reject);
      pdfDoc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { generarFacturaPdfBase64 };
