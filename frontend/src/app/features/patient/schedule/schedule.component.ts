import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { ApiService } from '../../../core/services/api.service';

@Component({
  selector: 'app-schedule',
  standalone: true,
  imports: [ReactiveFormsModule, CommonModule],
  templateUrl: './schedule.component.html',
  styleUrl: './schedule.component.scss'
})
export class ScheduleComponent implements OnInit {
  citaForm: FormGroup;
  mensaje: string = '';

  // Control de la vista derecha
  panelDerecho: 'vacio' | 'calendario' = 'vacio';

  // Datos Reales de la Base de Datos
  doctores: any[] = [];
  especialidades: string[] = [];
  doctoresFiltrados: any[] = [];
  horasDisponibles: string[] = [];

  conteoDias: { [key: number]: number } = {};
  MAX_CITAS_DIA: number = 6;
  cargandoDoctores: boolean = false;

  // Variables del Calendario
  mesActual: Date = new Date();
  diasCalendario: any[] = [];
  nombresMeses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  diaSeleccionado: any = null;
  horaSeleccionada: string = '';

  constructor(
    private fb: FormBuilder,
    private api: ApiService,
    private cdr: ChangeDetectorRef
  ) {
    this.citaForm = this.fb.group({
      especialidad: ['', Validators.required],
      medico_id: ['', Validators.required],
      fecha_hora: ['', Validators.required]
    });
  }

  ngOnInit() {
    this.cargarDoctoresReales();
    this.generarCalendario();
  }

  cargarDoctoresReales() {
    this.cargandoDoctores = true;
    this.api.get('patient/doctors').subscribe({
      next: (data: any) => {
        this.doctores = data || [];
        // Extraer especialidades únicas sin duplicados
        const setEsp = new Set(this.doctores.map(d => d.especialidad).filter(Boolean));
        this.especialidades = Array.from(setEsp);
        this.cargandoDoctores = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        console.error('Error cargando doctores:', err);
        this.cargandoDoctores = false;
        this.cdr.detectChanges();
      }
    });
  }

  onEspecialidadSeleccionada() {
    const especialidadElegida = this.citaForm.get('especialidad')?.value;
    // Filtrar los médicos que pertenecen a la especialidad seleccionada
    this.doctoresFiltrados = this.doctores.filter(d => d.especialidad === especialidadElegida);

    // Limpiar selección de médico y fecha previa
    this.citaForm.patchValue({ medico_id: '', fecha_hora: '' });
    this.panelDerecho = 'vacio';
    this.diaSeleccionado = null;
    this.horaSeleccionada = '';
  }

  onDoctorSeleccionado() {
    const doctorId = this.citaForm.get('medico_id')?.value;
    if (!doctorId) return;

    this.panelDerecho = 'calendario';
    this.diaSeleccionado = null;
    this.horaSeleccionada = '';
    this.citaForm.patchValue({ fecha_hora: '' });
    this.cargarDiasOcupadosDelMes();
  }

  cargarDiasOcupadosDelMes() {
    const doctorId = this.citaForm.get('medico_id')?.value;
    if (!doctorId) return;

    const year = this.mesActual.getFullYear();
    const month = this.mesActual.getMonth() + 1;

    this.api.get(`patient/doctor/${doctorId}/occupied-days?year=${year}&month=${month}`).subscribe({
      next: (data: any) => {
        this.conteoDias = data.conteo_por_dia || {};
        this.generarCalendario();
        this.cdr.detectChanges();
      },
      error: () => {
        this.conteoDias = {};
        this.generarCalendario();
        this.cdr.detectChanges();
      }
    });
  }

  generarCalendario() {
    const year = this.mesActual.getFullYear();
    const month = this.mesActual.getMonth();
    const primerDia = new Date(year, month, 1).getDay();
    const diasEnMes = new Date(year, month + 1, 0).getDate();

    this.diasCalendario = [];
    for (let i = 0; i < primerDia; i++) { this.diasCalendario.push(null); }

    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    const limite48h = new Date(hoy);
    limite48h.setDate(hoy.getDate() + 2);

    const limite3Meses = new Date(hoy);
    limite3Meses.setDate(hoy.getDate() + 90);

    for (let i = 1; i <= diasEnMes; i++) {
      const fechaActual = new Date(year, month, i);
      fechaActual.setHours(0, 0, 0, 0);

      const esPasado = fechaActual < limite48h;
      const excede3Meses = fechaActual > limite3Meses;
      const esFinDeSemana = fechaActual.getDay() === 0 || fechaActual.getDay() === 6;

      const disponibles = this.conteoDias[i] || 0;
      const sinDisponibilidad = disponibles === 0;

      let estadoColor = 'disponible';
      if (disponibles > 0 && disponibles < 3) {
        estadoColor = 'parcial';
      } else if (sinDisponibilidad) {
        estadoColor = 'lleno';
      }

      this.diasCalendario.push({
        dia: i,
        fecha: fechaActual,
        deshabilitado: esPasado || esFinDeSemana || excede3Meses || sinDisponibilidad,
        lleno: sinDisponibilidad,
        estado: sinDisponibilidad ? 'lleno' : estadoColor
      });
    }
  }

  cambiarMes(direccion: number) {
    const hoy = new Date();
    const nuevaFecha = new Date(this.mesActual.getFullYear(), this.mesActual.getMonth() + direccion, 1);

    const mesMinimo = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    if (nuevaFecha < mesMinimo) return;

    const mesMaximo = new Date(hoy.getFullYear(), hoy.getMonth() + 3, 1);
    if (nuevaFecha > mesMaximo) return;

    this.mesActual = nuevaFecha;
    this.diaSeleccionado = null;
    this.horaSeleccionada = '';

    if (this.citaForm.get('medico_id')?.value) {
      this.cargarDiasOcupadosDelMes();
    } else {
      this.generarCalendario();
    }
  }

  seleccionarDia(dia: any) {
    if (!dia || dia.deshabilitado || dia.lleno) return;

    this.diaSeleccionado = dia;
    this.horaSeleccionada = '';
    this.citaForm.patchValue({ fecha_hora: '' });

    const doctorId = this.citaForm.get('medico_id')?.value;
    const year = dia.fecha.getFullYear();
    const month = String(dia.fecha.getMonth() + 1).padStart(2, '0');
    const dayStr = String(dia.dia).padStart(2, '0');
    const fechaISO = `${year}-${month}-${dayStr}`;

    this.api.get(`patient/doctor/${doctorId}/available-hours?date=${fechaISO}`).subscribe({
      next: (data: any) => {
        this.horasDisponibles = data.horas || [];
        this.mensaje = data.mensaje ? `⚠️ ${data.mensaje}` : '';
        this.cdr.detectChanges();
      },
      error: (err) => {
        this.horasDisponibles = [];
        this.mensaje = err.error?.detail || 'Error al cargar horarios disponibles.';
        this.cdr.detectChanges();
      }
    });
  }

  seleccionarHora(hora: string) {
    this.horaSeleccionada = hora;

    const year = this.diaSeleccionado.fecha.getFullYear();
    const month = String(this.diaSeleccionado.fecha.getMonth() + 1).padStart(2, '0');
    const day = String(this.diaSeleccionado.dia).padStart(2, '0');

    const fechaHoraLocal = `${year}-${month}-${day}T${hora}:00`;
    this.citaForm.patchValue({ fecha_hora: fechaHoraLocal });
  }

  agendar() {
    if (this.citaForm.valid) {
      this.api.post('patient/citas', this.citaForm.value).subscribe({
        next: (res: any) => {
          this.mensaje = `✅ Cita reservada con éxito (Estado: PENDIENTE). Folio generado: ${res.folio_pago || 'Generado'}.`;
          this.cargarDiasOcupadosDelMes();
          this.diaSeleccionado = null;
          this.horaSeleccionada = '';
          this.citaForm.reset();
          this.panelDerecho = 'vacio';
          this.cdr.detectChanges();
        },
        error: (err) => {
          this.mensaje = `❌ ${err.error?.detail || 'Error al agendar la cita.'}`;
          this.cdr.detectChanges();
        }
      });
    }
  }
}
