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
}
