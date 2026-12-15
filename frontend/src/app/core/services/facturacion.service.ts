import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Factura, FacturacionAjustes, FacturacionLinea, FacturaGenerada } from '../models/models';

@Injectable({ providedIn: 'root' })
export class FacturacionService {
  private base = `${environment.apiUrl}/facturacion`;
  constructor(private http: HttpClient) {}

  listarLineas(): Observable<FacturacionLinea[]> { return this.http.get<FacturacionLinea[]>(`${this.base}/lineas`); }

  crearLinea(data: { cliente_nombre: string; cliente_direccion?: string | null; descripcion_base: string; monto: number }): Observable<FacturacionLinea> {
    return this.http.post<FacturacionLinea>(`${this.base}/lineas`, data);
  }

  actualizarLinea(id: string, data: Partial<Pick<FacturacionLinea, 'cliente_nombre' | 'cliente_direccion' | 'descripcion_base' | 'monto' | 'activo' | 'auto_envio_dia' | 'auto_envio_destinatario' | 'auto_envio_aplica_itbms' | 'auto_envio_asunto' | 'auto_envio_cuerpo'>>): Observable<FacturacionLinea> {
    return this.http.put<FacturacionLinea>(`${this.base}/lineas/${id}`, data);
  }

  historial(lineaId?: string): Observable<Factura[]> {
    let params = new HttpParams();
    if (lineaId) params = params.set('linea_id', lineaId);
    return this.http.get<Factura[]>(`${this.base}/historial`, { params });
  }

  ajustes(): Observable<FacturacionAjustes | null> { return this.http.get<FacturacionAjustes | null>(`${this.base}/ajustes`); }
  actualizarAjustes(data: Partial<FacturacionAjustes>): Observable<FacturacionAjustes> {
    return this.http.put<FacturacionAjustes>(`${this.base}/ajustes`, data);
  }

  generar(lineaId: string, fecha: string, aplicaItbms: boolean, monto: number, descripcion: string): Observable<FacturaGenerada> {
    return this.http.post<FacturaGenerada>(`${this.base}/generar`, {
      linea_id: lineaId,
      fecha,
      aplica_itbms: aplicaItbms,
      monto,
      descripcion,
    });
  }

  enviarPorCorreo(facturaId: string, data: { destinatario: string; cc?: string; bcc?: string; asunto?: string; cuerpo?: string; pdfBase64: string }): Observable<{ ok: boolean; mensaje: string }> {
    return this.http.post<{ ok: boolean; mensaje: string }>(`${this.base}/facturas/${facturaId}/enviar-pdf`, data);
  }
}
