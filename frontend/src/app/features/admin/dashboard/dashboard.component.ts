import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule, FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { ApiService } from '../../../core/services/api.service';
import { AuthService } from '../../../core/services/auth.service';
import { EstadisticasComponent } from '../estadisticas/estadisticas.component';

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule, EstadisticasComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss'
})
export class DashboardComponent implements OnInit {
  pestanaActiva: 'jornadas' | 'usuarios' | 'estadisticas' = 'jornadas';

  // Médicos y Jornadas
  medicos: any[] = [];
  jornadasOriginales: any[] = [];
  cargandoJornadas: boolean = false;
  filtroEspecialidad: string = '';

  // Paginación
  paginaActual: number = 1;
  itemsPorPagina: number = 6;

  // Calendario Administrativo por Médico
  nombresMeses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  // Formulario de Postulación de Jornadas (Bloques fijos de 1 hora)
  jornadaForm: FormGroup;
  horasDisponibles: string[] = [
    '08:00', '09:00', '10:00', '11:00', '12:00',
    '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'
  ];
  horasSeleccionadas: string[] = [];

  // Usuarios
  usuarios: any[] = [];
  cargandoUsuarios: boolean = false;
  usuarioForm: FormGroup;
  filtroRol: string = 'todos';
  filtroBusquedaUsuario: string = '';

  // Mensajes de retroalimentación
  mensajeExito: string = '';
  mensajeError: string = '';

  constructor(
    private api: ApiService,
    private auth: AuthService,
    private fb: FormBuilder,
    private cdr: ChangeDetectorRef
  ) {
    this.usuarioForm = this.fb.group({
      nombre: ['', [Validators.required, Validators.minLength(3)]],
      correo: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, Validators.minLength(4)]],
      rol: ['medico', Validators.required],
      especialidad: ['Medicina General']
    });

    this.jornadaForm = this.fb.group({
      medico_id: ['', Validators.required],
      fecha: ['', Validators.required]
    });
  }

  ngOnInit() {
    this.cargarMedicos();
    this.cargarJornadasAdmin();
    this.cargarUsuarios();
  }

  cambiarPestana(pestana: 'jornadas' | 'usuarios' | 'estadisticas') {
    this.pestanaActiva = pestana;
    this.limpiarMensajes();
  }

  // ==========================================
  // GESTIÓN DE MÉDICOS Y JORNADAS EN TARJETAS
  // ==========================================

  cargarMedicos() {
    this.api.get<any[]>('admin/medicos').subscribe({
      next: (data) => {
        this.medicos = data || [];
        this.cdr.detectChanges();
      },
      error: (err) => console.error('Error al cargar médicos:', err)
    });
  }

  cargarJornadasAdmin() {
    this.cargandoJornadas = true;
    this.api.get<any[]>('admin/jornadas').subscribe({
      next: (data) => {
        this.jornadasOriginales = data || [];
        this.cargandoJornadas = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        console.error('Error al cargar jornadas:', err);
        this.jornadasOriginales = [];
        this.cargandoJornadas = false;
        this.cdr.detectChanges();
      }
    });
  }

  get especialidadesDisponibles(): string[] {
    const setEsp = new Set<string>();
    this.medicos.forEach(m => {
      if (m.especialidad) {
        setEsp.add(m.especialidad.trim());
      }
    });
    return Array.from(setEsp).sort();
  }

  get medicosFiltrados(): any[] {
    let lista = this.medicos;
    if (this.filtroEspecialidad) {
      lista = lista.filter(m =>
        m.especialidad &&
        m.especialidad.trim().toLowerCase() === this.filtroEspecialidad.trim().toLowerCase()
      );
    }

    return lista.map(doc => {
      if (!doc.mesActual) doc.mesActual = new Date();
      if (!doc.diaSeleccionado) doc.diaSeleccionado = null;

      const jornadasDoc = this.jornadasOriginales.filter(j => j.medico_id === doc.id);
      doc.diasCalendario = this.generarDiasCalendarioMedico(doc.mesActual, jornadasDoc);

      if (doc.diaSeleccionado) {
        doc.jornadasDelDia = jornadasDoc.filter(j => {
          const d = new Date(j.fecha_hora);
          const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          return iso === doc.diaSeleccionado.fechaIso;
        });
      }

      return doc;
    });
  }

  get medicosPaginados(): any[] {
    const inicio = (this.paginaActual - 1) * this.itemsPorPagina;
    return this.medicosFiltrados.slice(inicio, inicio + this.itemsPorPagina);
  }

  get totalPaginas(): number {
    return Math.ceil(this.medicosFiltrados.length / this.itemsPorPagina) || 1;
  }

  get paginasArray(): number[] {
    return Array.from({ length: this.totalPaginas }, (_, i) => i + 1);
  }

  cambiarPagina(pag: number) {
    if (pag >= 1 && pag <= this.totalPaginas) {
      this.paginaActual = pag;
      this.cdr.detectChanges();
    }
  }

  generarDiasCalendarioMedico(mesFecha: Date, jornadasDoc: any[]): any[] {
    const year = mesFecha.getFullYear();
    const month = mesFecha.getMonth();
    const primerDia = new Date(year, month, 1).getDay();
    const diasEnMes = new Date(year, month + 1, 0).getDate();

    const dias = [];
    for (let i = 0; i < primerDia; i++) {
      dias.push(null);
    }

    const mapaJornadas: { [iso: string]: { total: number, disponibles: number } } = {};
    jornadasDoc.forEach(j => {
      const d = new Date(j.fecha_hora);
      if (d.getFullYear() === year && d.getMonth() === month) {
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (!mapaJornadas[iso]) mapaJornadas[iso] = { total: 0, disponibles: 0 };
        mapaJornadas[iso].total++;
        if (j.estado === 'DISPONIBLE') mapaJornadas[iso].disponibles++;
      }
    });

    for (let i = 1; i <= diasEnMes; i++) {
      const fechaIso = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      const info = mapaJornadas[fechaIso];

      let estado = 'inactivo';
      if (info && info.total > 0) {
        if (info.disponibles === info.total) {
          estado = 'disponible';
        } else if (info.disponibles > 0) {
          estado = 'parcial';
        } else {
          estado = 'lleno';
        }
      }

      dias.push({
        dia: i,
        fechaIso: fechaIso,
        estado: estado
      });
    }

    return dias;
  }

  cambiarMesMedico(doc: any, dir: number): void {
    doc.mesActual = new Date(doc.mesActual.getFullYear(), doc.mesActual.getMonth() + dir, 1);
    doc.diaSeleccionado = null;
    this.cdr.detectChanges();
  }

  seleccionarDiaMedico(doc: any, d: any): void {
    if (!d || d.estado === 'inactivo') return;
    doc.diaSeleccionado = (doc.diaSeleccionado?.fechaIso === d.fechaIso) ? null : d;
    this.cdr.detectChanges();
  }

  toggleHora(hora: string) {
    const index = this.horasSeleccionadas.indexOf(hora);
    if (index > -1) {
      this.horasSeleccionadas.splice(index, 1);
    } else {
      this.horasSeleccionadas.push(hora);
      this.horasSeleccionadas.sort();
    }
  }

  estaHoraSeleccionada(hora: string): boolean {
    return this.horasSeleccionadas.includes(hora);
  }

  seleccionarTodasLasHoras() {
    this.horasSeleccionadas = [...this.horasDisponibles];
  }

  limpiarHoras() {
    this.horasSeleccionadas = [];
  }

  crearJornadas() {
    this.limpiarMensajes();

    if (this.jornadaForm.invalid || this.horasSeleccionadas.length === 0) {
      this.mensajeError = 'Por favor completa los campos y selecciona al menos un horario.';
      return;
    }

    const payload = {
      medico_id: Number(this.jornadaForm.value.medico_id),
      fecha: this.jornadaForm.value.fecha,
      horas: this.horasSeleccionadas,
      duracion_minutos: 60 // Estricto: exactamente 1 hora por cita
    };

    this.api.post<any[]>('admin/jornadas/batch', payload).subscribe({
      next: (creadas) => {
        this.mensajeExito = `¡Se publicaron exitosamente ${creadas.length} horarios de jornada (1 hora c/u)!`;
        this.horasSeleccionadas = [];
        this.cargarJornadasAdmin();
      },
      error: (err) => {
        this.mensajeError = err.error?.detail || 'Error al asignar las jornadas laborales.';
      }
    });
  }

  eliminarJornadaAdmin(jornadaId: number): void {
    if (!confirm('¿Deseas eliminar este turno disponible?')) return;

    this.api.delete(`admin/jornadas/${jornadaId}`).subscribe({
      next: () => {
        this.mensajeExito = 'Jornada eliminada correctamente.';
        this.cargarJornadasAdmin();
      },
      error: () => {
        this.mensajeError = 'No se pudo eliminar la jornada.';
      }
    });
  }

  // ==========================================
  // GESTIÓN DE USUARIOS
  // ==========================================

  cargarUsuarios() {
    this.cargandoUsuarios = true;
    this.api.get<any[]>('admin/usuarios').subscribe({
      next: (data) => {
        this.usuarios = data || [];
        this.cargandoUsuarios = false;
        this.cdr.detectChanges();
      },
      error: () => {
        this.cargandoUsuarios = false;
        this.cdr.detectChanges();
      }
    });
  }

  crearUsuario() {
    this.limpiarMensajes();
    if (this.usuarioForm.invalid) return;

    const formValue = this.usuarioForm.value;
    this.api.post<any>(`admin/usuarios?rol=${formValue.rol}`, formValue).subscribe({
      next: (nuevo) => {
        this.mensajeExito = `Usuario ${nuevo.nombre} creado con éxito.`;
        this.usuarioForm.reset({ rol: 'medico', especialidad: 'Medicina General' });
        this.cargarUsuarios();
        this.cargarMedicos();
      },
      error: (err) => {
        this.mensajeError = err.error?.detail || 'Error al registrar el usuario.';
      }
    });
  }

  eliminarUsuario(u: any) {
    if (!confirm(`¿Eliminar al usuario ${u.nombre}?`)) return;

    this.api.delete(`admin/usuarios/${u.id}`).subscribe({
      next: () => {
        this.mensajeExito = `Usuario ${u.nombre} eliminado.`;
        this.cargarUsuarios();
        this.cargarMedicos();
      },
      error: (err) => {
        this.mensajeError = err.error?.detail || 'No se pudo eliminar.';
      }
    });
  }

  get usuariosFiltrados(): any[] {
    return this.usuarios.filter(u => {
      const coincideRol = this.filtroRol === 'todos' || u.rol.toLowerCase() === this.filtroRol.toLowerCase();
      const coincideTexto = !this.filtroBusquedaUsuario ||
        u.nombre.toLowerCase().includes(this.filtroBusquedaUsuario.toLowerCase()) ||
        u.correo.toLowerCase().includes(this.filtroBusquedaUsuario.toLowerCase());
      return coincideRol && coincideTexto;
    });
  }

  // ==========================================
  // MÉTRICAS Y UTILIDADES
  // ==========================================

  get totalMedicos(): number {
    return this.usuarios.filter(u => u.rol.toLowerCase() === 'medico').length;
  }

  get totalPacientes(): number {
    return this.usuarios.filter(u => u.rol.toLowerCase() === 'paciente').length;
  }

  get totalJornadasDisponibles(): number {
    return this.jornadasOriginales.filter(j => j.estado === 'DISPONIBLE').length;
  }

  get totalJornadasOcupadas(): number {
    return this.jornadasOriginales.filter(j => j.estado === 'PENDIENTE' || j.estado === 'PAGADO').length;
  }

  formatearHora(fechaStr: string): string {
    if (!fechaStr) return '';
    return new Date(fechaStr).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  }

  limpiarMensajes() {
    this.mensajeExito = '';
    this.mensajeError = '';
  }

  cerrarSesion() {
    this.auth.cerrarSesion();
  }
}
