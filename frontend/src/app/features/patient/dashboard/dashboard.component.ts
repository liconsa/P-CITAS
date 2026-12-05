import { Component, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ApiService } from '../../../core/services/api.service';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss'
})
export class DashboardComponent implements OnInit, OnDestroy {
  nombrePaciente = 'Paciente';

  eventosCartelera: any[] = [];
  cargandoCartelera = true;
  indiceActual = 0;
  carruselPausado = false;
  eventoModal: any = null;
  proximaCita: any = null;

  private timerCarrusel: any = null;

  readonly bannersRespaldo = [
    {
      id: -1,
      titulo: 'Bienvenido al Portal Clínico HEscom',
      descripcion: 'Agenda tus consultas de especialidad de lunes a viernes, descarga tus recetas digitales y consulta tu expediente médico en línea.',
      categoria: 'PORTAL INSTITUCIONAL',
      imagen_url: '',
      es_respaldo: true,
      gradiente: 'linear-gradient(135deg, #051329 0%, #0f4c81 60%, #0284c7 100%)'
    },
    {
      id: -2,
      titulo: 'Campaña Preventiva de Salud Integral 2026',
      descripcion: 'Acude a valoración médica oportuna y mantén actualizado tu historial clínico preventivo con nuestros especialistas.',
      categoria: 'PREVENCIÓN Y BIENESTAR',
      imagen_url: '',
      es_respaldo: true,
      gradiente: 'linear-gradient(135deg, #0b3954 0%, #0d9488 100%)'
    }
  ];

  constructor(
    private api: ApiService,
    private authService: AuthService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.cargarNombrePaciente();
    this.cargarCartelera();
    this.cargarProximaCita();
    this.iniciarAutoplay();
  }

  ngOnDestroy(): void {
    this.detenerAutoplay();
  }

  get slidesCarrusel(): any[] {
    return this.eventosCartelera.length > 0 ? this.eventosCartelera : this.bannersRespaldo;
  }

  private cargarNombrePaciente(): void {
    // 1. Revisar métodos del authService si existen
    try {
      const usuarioMetodo = (this.authService as any).obtenerUsuarioActual?.() || (this.authService as any).getUsuario?.();
      if (usuarioMetodo && (usuarioMetodo.nombre || usuarioMetodo.name)) {
        const nombreCompleto = usuarioMetodo.nombre || usuarioMetodo.name;
        this.nombrePaciente = nombreCompleto.trim().split(' ')[0];
        return;
      }
    } catch (e) {}

    // 2. Revisar llaves comunes en localStorage (tanto objetos JSON como strings directos)
    const keysAChecar = ['usuario', 'user', 'current_user', 'nombre', 'user_name'];
    for (const key of keysAChecar) {
      const val = localStorage.getItem(key);
      if (val) {
        try {
          const parsed = JSON.parse(val);
          if (parsed && (parsed.nombre || parsed.name)) {
            this.nombrePaciente = (parsed.nombre || parsed.name).trim().split(' ')[0];
            return;
          }
        } catch {
          this.nombrePaciente = val.trim().split(' ')[0];
          return;
        }
      }
    }

    // 3. Fallback consultando al endpoint de usuario autenticado
    this.api.get<any>('auth/me').subscribe({
      next: (user) => {
        if (user && (user.nombre || user.name)) {
          const nombreCompleto = user.nombre || user.name;
          this.nombrePaciente = nombreCompleto.trim().split(' ')[0];
          this.cdr.detectChanges();
        }
      },
      error: () => {}
    });
  }

  cargarCartelera(): void {
    this.cargandoCartelera = true;
    this.api.get<any[]>('patient/cartelera').subscribe({
      next: (data) => {
        this.eventosCartelera = data || [];
        this.indiceActual = 0;
        this.cargandoCartelera = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        console.error('Error al cargar cartelera:', err);
        this.eventosCartelera = [];
        this.cargandoCartelera = false;
        this.cdr.detectChanges();
      }
    });
  }

  private cargarProximaCita(): void {
    this.api.get<any[]>('patient/citas').subscribe({
      next: (citas) => {
        const ahora = new Date();
        const futuras = (citas || [])
          .filter(c => ['PENDIENTE', 'PAGADA', 'PAGADO'].includes(c.estado) && new Date(c.fecha_hora) >= ahora)
          .sort((a, b) => new Date(a.fecha_hora).getTime() - new Date(b.fecha_hora).getTime());

        this.proximaCita = futuras.length > 0 ? futuras[0] : null;
        this.cdr.detectChanges();
      },
      error: () => {
        this.proximaCita = null;
      }
    });
  }

  iniciarAutoplay(): void {
    this.detenerAutoplay();
    this.timerCarrusel = setInterval(() => {
      if (!this.carruselPausado && this.slidesCarrusel.length > 1) {
        this.siguienteSlide();
      }
    }, 5500);
  }

  detenerAutoplay(): void {
    if (this.timerCarrusel) {
      clearInterval(this.timerCarrusel);
      this.timerCarrusel = null;
    }
  }

  siguienteSlide(): void {
    const total = this.slidesCarrusel.length;
    if (total <= 1) return;
    this.indiceActual = (this.indiceActual + 1) % total;
    this.cdr.detectChanges();
  }

  anteriorSlide(): void {
    const total = this.slidesCarrusel.length;
    if (total <= 1) return;
    this.indiceActual = (this.indiceActual - 1 + total) % total;
    this.cdr.detectChanges();
  }

  irASlide(index: number): void {
    this.indiceActual = index;
  }

  abrirCartel(evento: any): void {
    if (evento.es_respaldo) return;
    this.eventoModal = evento;
    this.carruselPausado = true;
  }

  cerrarCartel(): void {
    this.eventoModal = null;
    this.carruselPausado = false;
  }
}
