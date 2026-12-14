// -----------------------------------------------------------------------------
// Genera el PDF de una factura (CioCore / Bluecore) via pdfMake, cargado de
// forma diferida -- mismo patron que reporte-equipos-pdf.service.ts.
// -----------------------------------------------------------------------------

import { Injectable } from '@angular/core';
import type { TDocumentDefinitions, Style } from 'pdfmake/interfaces';
import { FacturaGenerada } from '../models/models';

let pdfMakeCache: any = null;
async function cargarPdfMake(): Promise<any> {
  if (pdfMakeCache) return pdfMakeCache;
  const [pdfMakeModule, pdfFontsModule] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('pdfmake/build/vfs_fonts'),
  ]);
  const pdfMake = (pdfMakeModule as any).default ?? pdfMakeModule;
  const pdfFonts = (pdfFontsModule as any).default ?? pdfFontsModule;
  pdfMake.vfs = pdfFonts;
  pdfMakeCache = pdfMake;
  return pdfMake;
}

const PRIMARY = '#1F4E78';

function formatearFecha(iso: string): string {
  const [anio, mes, dia] = iso.substring(0, 10).split('-');
  return `${dia}/${mes}/${anio}`;
}

function formatearMoneda(valor: number | string): string {
  // Postgres devuelve las columnas numeric como string (node-postgres no
  // las parsea a number por defecto) -- forzamos la conversion aca para
  // que .toFixed() no explote silenciosamente dentro del .catch() del
  // componente.
  return `$${Number(valor).toFixed(2)}`;
}

@Injectable({ providedIn: 'root' })
export class FacturaPdfService {

  async generar(datos: FacturaGenerada) {
    const pdfMake = await cargarPdfMake();
    const docDefinition = this.buildDocDefinition(datos);
    return pdfMake.createPdf(docDefinition);
  }

  // Descarga el PDF directamente (igual que los Excel de este mismo
  // sistema, ej. reporte-equipos-excel.service.ts) en vez de abrirlo en una
  // pestaña nueva -- evita depender de que el navegador no bloquee el
  // popup (eso fallaba incluso abriendo la ventana antes del llamado al
  // backend).
  async descargar(datos: FacturaGenerada): Promise<void> {
    const doc = await this.generar(datos);
    const mesCompacto = String(datos.factura.periodo_mes).padStart(2, '0');
    const nombreArchivo = `factura_${datos.linea.cliente_nombre}_${datos.factura.periodo_anio}-${mesCompacto}_${datos.factura.numero}.pdf`;
    return new Promise((resolve) => {
      doc.getBlob((blob: Blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        resolve();
      });
    });
  }

  private buildDocDefinition(datos: FacturaGenerada): TDocumentDefinitions {
    const { factura, linea, emisor } = datos;
    const fechaCompacta = factura.fecha.substring(0, 10).replace(/-/g, '');
    const referencia = `F${fechaCompacta}-${factura.numero}`;

    const filasTotales: any[] = [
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
        ...(emisor.emisor_titulo ? [{ text: emisor.emisor_titulo, style: 'emisorLinea', margin: [0, 0, 0, 10] as [number, number, number, number] }] : []),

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
        emisorNombre: { fontSize: 13, bold: true, color: PRIMARY } as Style,
        emisorLinea: { fontSize: 8.5, color: '#444444' } as Style,
        th: { fontSize: 8, bold: true, color: PRIMARY, margin: [0, 0, 0, 2] } as Style,
        clienteNombre: { fontSize: 11, bold: true, margin: [0, 0, 0, 2] } as Style,
        th2: { fontSize: 8.5, bold: true, color: 'white', alignment: 'center', fillColor: PRIMARY, margin: [2, 4, 2, 4] } as Style,
        td: { fontSize: 9, margin: [2, 4, 2, 4] } as Style,
        totalLabel: { fontSize: 9, alignment: 'right', margin: [0, 2, 8, 2] } as Style,
        totalValor: { fontSize: 9, alignment: 'right', margin: [0, 2, 0, 2] } as Style,
        totalLabelFuerte: { fontSize: 10, bold: true, alignment: 'right', margin: [0, 4, 8, 0] } as Style,
        totalValorFuerte: { fontSize: 10, bold: true, alignment: 'right', margin: [0, 4, 0, 0] } as Style,
      },
      defaultStyle: { font: 'Roboto' },
    };
  }
}
