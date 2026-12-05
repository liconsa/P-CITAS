import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../../core/services/api.service';

@Component({
  selector: 'app-estadisticas',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './estadisticas.component.html',
  styleUrl: './estadisticas.component.scss'
})
export class EstadisticasComponent implements OnInit {
  anioSeleccionado = 2026;
  mesSeleccionado: number | null = null;
  cargando = false;

resumen: any = {
    clientes_unicos: 0,
    total_citas: 0,
    pagadas: 0,
    pendientes: 0,
    canceladas: 0,
    ingresos_brutos: 0,
    total_reembolsado: 0,
    perdida_sin_cobro: 0,
    perdida_total: 0,
    ganancia_neta: 0
  };

  serieMensual: any[] = [];
  listaReembolsos: any[] = [];
  maxValorGrafica = 1000;

  meses = [
    { num: 1, nombre: 'Enero' }, { num: 2, nombre: 'Febrero' }, { num: 3, nombre: 'Marzo' },
    { num: 4, nombre: 'Abril' }, { num: 5, nombre: 'Mayo' }, { num: 6, nombre: 'Junio' },
    { num: 7, nombre: 'Julio' }, { num: 8, nombre: 'Agosto' }, { num: 9, nombre: 'Septiembre' },
    { num: 10, nombre: 'Octubre' }, { num: 11, nombre: 'Noviembre' }, { num: 12, nombre: 'Diciembre' }
  ];

  constructor(
    private api: ApiService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.cargarEstadisticas();
  }

cargarEstadisticas(): void {
    this.cargando = true;
    let endpoint = `admin/estadisticas?anio=${this.anioSeleccionado}`;
    if (this.mesSeleccionado !== null) {
      endpoint += `&mes=${this.mesSeleccionado}`;
    }

    this.api.get<any>(endpoint).subscribe({
      next: (data) => {
        this.resumen = data.resumen;
        this.serieMensual = data.serie_mensual || [];
        this.listaReembolsos = data.reembolsos || [];

        this.maxValorGrafica = Math.max(
          ...this.serieMensual.map((s: any) => Math.max(s.ingresos || 0, s.perdidas || 0)),
          1000
        );

        this.cargando = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        console.error('Error al cargar estadísticas:', err);
        this.cargando = false;
        this.cdr.detectChanges();
      }
    });
  }
  calcularAlturaBarra(valor: number): number {
    if (!this.maxValorGrafica || valor <= 0) return 4;
    return Math.min(100, Math.max(6, Math.round((valor / this.maxValorGrafica) * 100)));
  }

  calcularPorcentajeEstado(cantidad: number): number {
    if (!this.resumen || !this.resumen.total_citas) return 0;
    return Math.round((cantidad / this.resumen.total_citas) * 100);
  }
}
