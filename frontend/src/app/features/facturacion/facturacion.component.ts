import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { FacturacionService } from '../../core/services/facturacion.service';
import { FacturaPdfService } from '../../core/services/factura-pdf.service';
import { ToastService } from '../../core/services/toast.service';
import { Factura, FacturacionAjustes, FacturacionLinea } from '../../core/models/models';

function hoyISO(): string {
  return new Date().toISOString().slice(0, 10);
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  // Datos del emisor (RUC/telefono/etc.) -- cada usuario tiene los
  // suyos, editables desde esta misma pantalla (antes solo se podian
  // cargar con un PUT a mano contra la base de datos).
  mostrarAjustes = signal(false);
  ajustesForm = this.formAjustesVacio();
  guardandoAjustes = signal(false);

  // Alta de una nueva linea recurrente (a quien le factura este usuario).
  mostrarNuevaLinea = signal(false);
  nuevaLinea = this.formLineaVacio();
  guardandoLinea = signal(false);

  // Edicion de una linea ya existente (inline, una a la vez).
  editandoLineaId = signal<string | null>(null);
  editarLineaForm = this.formLineaVacio();

  // Solo se muestra el "compositor" (formulario de generacion) de UNA
  // linea a la vez, elegida de la lista -- en vez de repetir el form por
  // cada linea, como antes.
  lineaSeleccionadaId = signal<string | null>(null);
  lineaSeleccionada = computed(() => this.lineas().find((l) => l.id === this.lineaSeleccionadaId()) ?? null);

  // Filtro del historico unificado (todas las lineas en una sola tabla,
  // en vez de una tabla separada por linea).
  filtroHistorial = signal<string>('todas');
  historialUnificado = computed(() => {
    const filas: { factura: Factura; linea: FacturacionLinea }[] = [];
    for (const linea of this.lineas()) {
      for (const factura of this.historiales()[linea.id] || []) filas.push({ factura, linea });
    }
    filas.sort((a, b) => b.factura.numero - a.factura.numero);
    const filtro = this.filtroHistorial();
    return filtro === 'todas' ? filas : filas.filter((f) => f.linea.id === filtro);
  });

  // Resumen (bento de arriba): usa el mes/año REAL de hoy, no la fecha
  // editable del compositor (que el usuario puede cambiar antes de
  // generar) -- asi el resumen no salta mientras se esta editando.
  facturadaEsteMes(lineaId: string): boolean {
    const hoy = new Date();
    const mes = hoy.getMonth() + 1;
    const anio = hoy.getFullYear();
    return (this.historiales()[lineaId] || []).some((f) => f.periodo_mes === mes && f.periodo_anio === anio);
  }

  lineasFacturadasEsteMes = computed(() => this.lineas().filter((l) => this.facturadaEsteMes(l.id)).length);
  progresoPeriodo = computed(() => {
    const total = this.lineas().length;
    return total ? Math.round((this.lineasFacturadasEsteMes() / total) * 100) : 0;
  });

  totalFacturadoEsteMes = computed(() => {
    const hoy = new Date();
    const mes = hoy.getMonth() + 1;
    const anio = hoy.getFullYear();
    let total = 0;
    for (const facturas of Object.values(this.historiales())) {
      for (const f of facturas) if (f.periodo_mes === mes && f.periodo_anio === anio) total += Number(f.total);
    }
    return total;
  });

  ultimaFactura = computed(() => {
    let mejor: { factura: Factura; linea: FacturacionLinea } | null = null;
    for (const linea of this.lineas()) {
      for (const factura of this.historiales()[linea.id] || []) {
        if (!mejor || factura.numero > mejor.factura.numero) mejor = { factura, linea };
      }
    }
    return mejor;
  });

  // Totales en vivo del compositor, mientras se edita monto/ITBMS, antes
  // de confirmar "Generar factura" -- misma formula que el backend
  // (facturacion.controller.js) para que no haya sorpresas al generar.
  composerSubtotal = computed(() => {
    const id = this.lineaSeleccionadaId();
    return id ? this.montoPorLinea()[id] ?? 0 : 0;
  });
  composerItbms = computed(() => {
    const id = this.lineaSeleccionadaId();
    if (!id || !this.itbmsPorLinea()[id]) return 0;
    return Math.round(this.composerSubtotal() * 0.07 * 100) / 100;
  });
  composerTotal = computed(() => this.composerSubtotal() + this.composerItbms());

  seleccionarLinea(id: string): void {
    this.lineaSeleccionadaId.set(id);
  }

  constructor(
    private srv: FacturacionService,
    private pdfSrv: FacturaPdfService,
    private toast: ToastService
  ) {}

  ngOnInit(): void {
    this.cargar();
    this.cargarAjustes();
  }

  private formAjustesVacio() {
    return { emisor_nombre: '', emisor_identificacion: '', emisor_telefono: '', emisor_email: '', emisor_direccion: '', emisor_titulo: '' };
  }

  private formLineaVacio() {
    return {
      cliente_nombre: '',
      cliente_direccion: '',
      descripcion_base: '',
      monto: 0,
      auto_envio_dia: null as number | null,
      auto_envio_destinatario: '',
      auto_envio_aplica_itbms: false,
      auto_envio_asunto: '',
      auto_envio_cuerpo: '',
    };
  }

  cargarAjustes(): void {
    this.srv.ajustes().subscribe((ajustes) => {
      this.ajustes.set(ajustes);
      if (ajustes) {
        this.ajustesForm = {
          emisor_nombre: ajustes.emisor_nombre || '',
          emisor_identificacion: ajustes.emisor_identificacion || '',
          emisor_telefono: ajustes.emisor_telefono || '',
          emisor_email: ajustes.emisor_email || '',
          emisor_direccion: ajustes.emisor_direccion || '',
          emisor_titulo: ajustes.emisor_titulo || '',
        };
      }
    });
  }

  guardarAjustes(): void {
    this.guardandoAjustes.set(true);
    this.srv.actualizarAjustes(this.ajustesForm).subscribe({
      next: (ajustes) => {
        this.guardandoAjustes.set(false);
        this.ajustes.set(ajustes);
        this.toast.exito('Datos del emisor guardados.');
        this.mostrarAjustes.set(false);
      },
      error: () => {
        this.guardandoAjustes.set(false);
        this.toast.error('No se pudieron guardar los datos del emisor.');
      },
    });
  }

  crearLinea(): void {
    const { cliente_nombre, cliente_direccion, descripcion_base, monto } = this.nuevaLinea;
    if (!cliente_nombre.trim() || !descripcion_base.trim() || monto == null) return;
    this.guardandoLinea.set(true);
    this.srv.crearLinea({ cliente_nombre, cliente_direccion: cliente_direccion || null, descripcion_base, monto }).subscribe({
      next: (linea) => {
        this.guardandoLinea.set(false);
        this.mostrarNuevaLinea.set(false);
        this.nuevaLinea = this.formLineaVacio();
        this.agregarLineaAlEstado(linea);
        this.toast.exito('Linea de facturacion creada.');
      },
      error: () => {
        this.guardandoLinea.set(false);
        this.toast.error('No se pudo crear la linea de facturacion.');
      },
    });
  }

  private agregarLineaAlEstado(linea: FacturacionLinea): void {
    this.lineas.update((lineas) => [...lineas, linea]);
    const hoy = hoyISO();
    this.fechaPorLinea.update((map) => ({ ...map, [linea.id]: hoy }));
    this.montoPorLinea.update((map) => ({ ...map, [linea.id]: Number(linea.monto) }));
    this.descripcionPorLinea.update((map) => ({ ...map, [linea.id]: descripcionPorDefecto(linea, hoy) }));
    this.itbmsPorLinea.update((map) => ({ ...map, [linea.id]: false }));
    this.lineaSeleccionadaId.set(linea.id);
  }

  iniciarEdicionLinea(linea: FacturacionLinea): void {
    this.editandoLineaId.set(linea.id);
    this.editarLineaForm = {
      cliente_nombre: linea.cliente_nombre,
      cliente_direccion: linea.cliente_direccion || '',
      descripcion_base: linea.descripcion_base,
      monto: Number(linea.monto),
      auto_envio_dia: linea.auto_envio_dia ?? null,
      auto_envio_destinatario: linea.auto_envio_destinatario || '',
      auto_envio_aplica_itbms: linea.auto_envio_aplica_itbms || false,
      auto_envio_asunto: linea.auto_envio_asunto || '',
      auto_envio_cuerpo: linea.auto_envio_cuerpo || '',
    };
  }

  cancelarEdicionLinea(): void {
    this.editandoLineaId.set(null);
  }

  guardarEdicionLinea(lineaId: string): void {
    const { cliente_nombre, cliente_direccion, descripcion_base, monto, auto_envio_dia, auto_envio_destinatario, auto_envio_aplica_itbms, auto_envio_asunto, auto_envio_cuerpo } = this.editarLineaForm;
    if (!cliente_nombre.trim() || !descripcion_base.trim()) return;
    if (auto_envio_dia != null && (auto_envio_dia < 1 || auto_envio_dia > 28)) {
      this.toast.error('El día de envío automático debe estar entre 1 y 28.');
      return;
    }
    if (auto_envio_dia != null && !EMAIL_REGEX.test(auto_envio_destinatario.trim())) {
      this.toast.error('Ingresa un correo válido para el envío automático.');
      return;
    }
    this.srv.actualizarLinea(lineaId, {
      cliente_nombre,
      cliente_direccion: cliente_direccion || null,
      descripcion_base,
      monto,
      auto_envio_dia: auto_envio_dia || null,
      auto_envio_destinatario: auto_envio_dia ? auto_envio_destinatario.trim() : null,
      auto_envio_aplica_itbms,
      auto_envio_asunto: auto_envio_asunto.trim() || null,
      auto_envio_cuerpo: auto_envio_cuerpo.trim() || null,
    }).subscribe({
      next: (linea) => {
        this.lineas.update((lineas) => lineas.map((l) => (l.id === lineaId ? linea : l)));
        this.editandoLineaId.set(null);
        this.toast.exito('Linea de facturacion actualizada.');
      },
      error: () => this.toast.error('No se pudo actualizar la linea de facturacion.'),
    });
  }

  desactivarLinea(linea: FacturacionLinea): void {
    if (!confirm(`¿Dejar de facturar a "${linea.cliente_nombre}"? Se oculta de esta pantalla, pero su histórico de facturas se conserva.`)) return;
    this.srv.actualizarLinea(linea.id, { activo: false }).subscribe({
      next: () => {
        this.lineas.update((lineas) => lineas.filter((l) => l.id !== linea.id));
        if (this.lineaSeleccionadaId() === linea.id) {
          this.lineaSeleccionadaId.set(this.lineas()[0]?.id ?? null);
        }
        this.toast.exito('Linea de facturacion desactivada.');
      },
      error: () => this.toast.error('No se pudo desactivar la linea de facturacion.'),
    });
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
        if (!this.lineaSeleccionadaId() && lineas.length) this.lineaSeleccionadaId.set(lineas[0].id);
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

  // Mismo input tipo "caja registradora" que el Monto de generacion, pero
  // para los formularios de alta/edicion de linea (que no usan signals
  // por-linea, sino un objeto de formulario simple).
  onMontoFormInput(form: { monto: number }, event: Event): void {
    const input = event.target as HTMLInputElement;
    const digitos = input.value.replace(/\D/g, '');
    const centavos = digitos === '' ? 0 : parseInt(digitos, 10);
    form.monto = centavos / 100;
    input.value = form.monto.toFixed(2);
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

  private datosPdf(factura: Factura, linea: FacturacionLinea) {
    const ajustes = this.ajustes();
    if (!ajustes) return null;
    return {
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
    };
  }

  // Abre el PDF en una pestana nueva para verlo sin descargarlo. La
  // ventana se abre YA, dentro del click, para que el navegador no la
  // bloquee -- mismo truco que imprimirChecklistPdf en Equipos Asignados
  // (pdfmake se carga de forma diferida, y para cuando el PDF esta listo
  // ya no estamos dentro del gesto de click).
  ver(factura: Factura, linea: FacturacionLinea): void {
    const ventana = window.open('', '_blank') ?? undefined;
    const datos = this.datosPdf(factura, linea);
    if (!datos) { ventana?.close(); return; }
    this.pdfSrv.generar(datos)
      .then((doc) => doc.open(undefined, ventana))
      .catch(() => this.toast.error('No se pudo generar el PDF.'));
  }

  // Reimprime (descarga) una factura ya generada (histórico) con los
  // datos de emisor ACTUALES (facturacion_ajustes) -- "facturas" no
  // guarda una copia propia de esos datos, y rara vez cambian.
  reimprimir(factura: Factura, linea: FacturacionLinea): void {
    const datos = this.datosPdf(factura, linea);
    if (!datos) return;
    this.pdfSrv.descargar(datos).catch(() => this.toast.error('No se pudo generar el PDF.'));
  }

  // Envio por correo (con el PDF ya adjunto) -- mailto: no permite
  // adjuntar un archivo, por eso pasa por el backend (Microsoft Graph),
  // mismo patron que enviarChecklistPdfPorCorreo en Equipos Asignados.
  // Popup (no fila inline) para poder pedir tambien CC/BCC/asunto/cuerpo,
  // igual que el popup "Enviar por correo" de Carritos.
  correoPopupFactura = signal<{ factura: Factura; linea: FacturacionLinea } | null>(null);
  correoForm = { destinatario: '', cc: '', bcc: '', asunto: '', cuerpo: '' };
  enviandoCorreo = signal<string | null>(null);

  abrirEnviarCorreo(factura: Factura, linea: FacturacionLinea): void {
    this.correoForm = {
      destinatario: '',
      cc: '',
      bcc: '',
      asunto: `Factura #${factura.numero} - ${linea.cliente_nombre}`,
      cuerpo: `Adjunto la factura #${factura.numero} de ${linea.cliente_nombre} en PDF.`,
    };
    this.correoPopupFactura.set({ factura, linea });
  }

  cancelarEnviarCorreo(): void {
    this.correoPopupFactura.set(null);
  }

  enviarPorCorreo(): void {
    const popup = this.correoPopupFactura();
    if (!popup) return;
    const { factura, linea } = popup;
    const destinatario = this.correoForm.destinatario.trim();
    if (!EMAIL_REGEX.test(destinatario)) {
      this.toast.error('Ingresa un correo válido.');
      return;
    }
    const datos = this.datosPdf(factura, linea);
    if (!datos) return;

    this.enviandoCorreo.set(factura.id);
    this.pdfSrv.generar(datos)
      .then((doc) => new Promise<string>((resolve) => doc.getBase64((b64: string) => resolve(b64))))
      .then((pdfBase64) => firstValueFrom(this.srv.enviarPorCorreo(factura.id, {
        destinatario,
        cc: this.correoForm.cc.trim() || undefined,
        bcc: this.correoForm.bcc.trim() || undefined,
        asunto: this.correoForm.asunto.trim() || undefined,
        cuerpo: this.correoForm.cuerpo.trim() || undefined,
        pdfBase64,
      })))
      .then(() => {
        this.enviandoCorreo.set(null);
        this.correoPopupFactura.set(null);
        this.toast.exito('Factura enviada por correo.');
      })
      .catch((err) => {
        this.enviandoCorreo.set(null);
        this.toast.error(err?.error?.mensaje || 'No se pudo enviar la factura por correo.');
      });
  }
}
