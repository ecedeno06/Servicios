import { Component, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FacturacionService } from '../../core/services/facturacion.service';
import { FacturaPdfService } from '../../core/services/factura-pdf.service';
import { ToastService } from '../../core/services/toast.service';
import { Factura, FacturacionAjustes, FacturacionLinea } from '../../core/models/models';

function hoyISO(): string {
  return new Date().toISOString().slice(0, 10);
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

// Mismo formato que arma el backend por defecto (facturacion.controller.js)
// -- se recalcula aca para prellenar el campo editable de Descripcion cada
// vez que cambia la fecha.
function descripcionPorDefecto(linea: FacturacionLinea, fecha: string): string {
  const [anio, mes] = fecha.split('-').map(Number);
  return `${linea.descripcion_base} - ${MESES[mes - 1]}/${anio}`;
}

@Component({
  selector: 'app-facturacion',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './facturacion.component.html',
  styleUrl: './facturacion.component.css',
})
export class FacturacionComponent implements OnInit {
  lineas = signal<FacturacionLinea[]>([]);
  historiales = signal<Record<string, Factura[]>>({});
  ajustes = signal<FacturacionAjustes | null>(null);
  cargando = signal(true);
  generando = signal<string | null>(null);

  // Estado del formulario de generacion, por linea (editable antes de
  // confirmar -- fecha, monto, descripcion y si aplica ITBMS).
  fechaPorLinea = signal<Record<string, string>>({});
  montoPorLinea = signal<Record<string, number>>({});
  descripcionPorLinea = signal<Record<string, string>>({});
  itbmsPorLinea = signal<Record<string, boolean>>({});

  constructor(
    private srv: FacturacionService,
    private pdfSrv: FacturaPdfService,
    private toast: ToastService
  ) {}

  ngOnInit(): void {
    this.cargar();
    this.srv.ajustes().subscribe((ajustes) => this.ajustes.set(ajustes));
  }

  cargar(): void {
    this.cargando.set(true);
    this.srv.listarLineas().subscribe({
      next: (lineas) => {
        this.lineas.set(lineas);
        const hoy = hoyISO();
        this.fechaPorLinea.set(Object.fromEntries(lineas.map((l) => [l.id, hoy])));
        this.montoPorLinea.set(Object.fromEntries(lineas.map((l) => [l.id, Number(l.monto)])));
        this.descripcionPorLinea.set(Object.fromEntries(lineas.map((l) => [l.id, descripcionPorDefecto(l, hoy)])));
        this.itbmsPorLinea.set(Object.fromEntries(lineas.map((l) => [l.id, false])));
        this.cargando.set(false);
        lineas.forEach((l) => this.cargarHistorial(l.id));
      },
      error: () => {
        this.cargando.set(false);
        this.toast.error('No se pudieron cargar las lineas de facturacion.');
      },
    });
  }

  cargarHistorial(lineaId: string): void {
    this.srv.historial(lineaId).subscribe((facturas) => {
      this.historiales.update((map) => ({ ...map, [lineaId]: facturas }));
    });
  }

  // Cambiar la fecha recalcula la Descripcion por defecto (el mes/año),
  // para que ambas se mantengan en sincro mientras el usuario no haya
  // escrito ahi su propio texto.
  setFecha(lineaId: string, fecha: string): void {
    this.fechaPorLinea.update((map) => ({ ...map, [lineaId]: fecha }));
    const linea = this.lineas().find((l) => l.id === lineaId);
    if (linea) this.descripcionPorLinea.update((map) => ({ ...map, [lineaId]: descripcionPorDefecto(linea, fecha) }));
  }

  setMonto(lineaId: string, monto: number): void {
    this.montoPorLinea.update((map) => ({ ...map, [lineaId]: monto }));
  }

  montoFormateado(lineaId: string): string {
    const monto = this.montoPorLinea()[lineaId] ?? 0;
    return monto.toFixed(2);
  }

  // Input tipo "caja registradora": los digitos que se escriben entran por
  // la derecha y los ultimos dos siempre son los centavos (ej. 1,1,5,0 ->
  // 0.01 -> 0.11 -> 1.15 -> 11.50), en vez de depender del cursor/caret de
  // un <input type="number">.
  onMontoInput(lineaId: string, event: Event): void {
    const input = event.target as HTMLInputElement;
    const digitos = input.value.replace(/\D/g, '');
    const centavos = digitos === '' ? 0 : parseInt(digitos, 10);
    const monto = centavos / 100;
    this.setMonto(lineaId, monto);
    input.value = monto.toFixed(2);
  }

  setDescripcion(lineaId: string, descripcion: string): void {
    this.descripcionPorLinea.update((map) => ({ ...map, [lineaId]: descripcion }));
  }

  setItbms(lineaId: string, aplica: boolean): void {
    this.itbmsPorLinea.update((map) => ({ ...map, [lineaId]: aplica }));
  }

  // Evita que generen sin querer dos veces la misma factura del mes --
  // el backend ya lo bloquea (unique linea_id+periodo), esto solo avisa
  // antes de que lo intenten.
  yaGeneradaEstePeriodo(lineaId: string): boolean {
    const fecha = this.fechaPorLinea()[lineaId];
    if (!fecha) return false;
    const [anio, mes] = fecha.split('-').map(Number);
    return (this.historiales()[lineaId] || []).some((f) => f.periodo_mes === mes && f.periodo_anio === anio);
  }

  generar(linea: FacturacionLinea): void {
    const fecha = this.fechaPorLinea()[linea.id];
    const monto = this.montoPorLinea()[linea.id];
    const descripcion = this.descripcionPorLinea()[linea.id];
    const aplicaItbms = this.itbmsPorLinea()[linea.id] || false;
    if (!fecha || monto == null || !descripcion?.trim()) return;

    this.generando.set(linea.id);
    this.srv.generar(linea.id, fecha, aplicaItbms, monto, descripcion).subscribe({
      next: (datos) => {
        this.generando.set(null);
        this.cargarHistorial(linea.id);
        this.toast.exito(`Factura #${datos.factura.numero} generada correctamente.`);
        // Se descarga el archivo directamente (no se abre en una pestaña
        // nueva) -- evita depender del bloqueador de popups del navegador.
        this.pdfSrv.descargar(datos)
          .catch(() => this.toast.error('La factura se generó, pero no se pudo armar el PDF.'));
      },
      error: (err) => {
        this.generando.set(null);
        this.toast.error(err?.error?.mensaje || 'No se pudo generar la factura.');
      },
    });
  }

  // Reimprime una factura ya generada (histórico) con los datos de emisor
  // ACTUALES (facturacion_ajustes) -- "facturas" no guarda una copia propia
  // de esos datos, y rara vez cambian.
  reimprimir(factura: Factura, linea: FacturacionLinea): void {
    const ajustes = this.ajustes();
    if (!ajustes) return;
    this.pdfSrv.descargar({
      factura,
      linea,
      emisor: {
        emisor_nombre: ajustes.emisor_nombre,
        emisor_identificacion: ajustes.emisor_identificacion,
        emisor_telefono: ajustes.emisor_telefono,
        emisor_email: ajustes.emisor_email,
        emisor_direccion: ajustes.emisor_direccion,
        emisor_titulo: ajustes.emisor_titulo,
      },
    }).catch(() => this.toast.error('No se pudo generar el PDF.'));
  }
}
