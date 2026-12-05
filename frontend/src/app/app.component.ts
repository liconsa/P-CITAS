import { Component, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AuthService } from './core/services/auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: 'app.component.html',
  styleUrl: 'app.scss'
})
export class AppComponent {
  title = 'hospital-frontend';

  isNavbarHidden = false;
  lastScrollTop = 0;

  constructor(public authService: AuthService) {}

  @HostListener('window:scroll', [])
  onWindowScroll() {
    const currentScroll = window.pageYOffset || document.documentElement.scrollTop;

    if (currentScroll > this.lastScrollTop && currentScroll > 60) {
      this.isNavbarHidden = true;
    } else {
      this.isNavbarHidden = false;
    }

    this.lastScrollTop = currentScroll <= 0 ? 0 : currentScroll;
  }

  obtenerRutaInicio(): string {
    const rol = (this.authService.obtenerRolActual() || '').toLowerCase();
    if (rol === 'admin' || rol === 'administrador') return '/admin';
    if (rol === 'medico') return '/doctor/agenda';
    if (rol === 'recepcionista') return '/receptionist/appointments';
    if (rol === 'paciente') return '/patient/dashboard';
    return '/auth/login';
  }

  obtenerEtiquetaRol(): string {
    const rol = (this.authService.obtenerRolActual() || '').toLowerCase();
    if (rol === 'admin' || rol === 'administrador') return 'Administrador';
    if (rol === 'medico') return 'Médico';
    if (rol === 'recepcionista') return 'Recepción';
    if (rol === 'paciente') return 'Paciente';
    return '';
  }

  obtenerClaseRol(): string {
    const rol = (this.authService.obtenerRolActual() || '').toLowerCase();
    if (rol === 'admin' || rol === 'administrador') return 'role-admin';
    if (rol === 'medico') return 'role-doctor';
    if (rol === 'recepcionista') return 'role-reception';
    return 'role-patient';
  }

  esAdmin(): boolean {
    const rol = (this.authService.obtenerRolActual() || '').toLowerCase();
    return rol === 'admin' || rol === 'administrador';
  }

  logout() {
    this.authService.cerrarSesion();
  }
}
