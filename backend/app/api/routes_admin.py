from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Form
from sqlalchemy.orm import Session
from sqlalchemy import extract, func
from datetime import datetime, date, time, timedelta
from pathlib import Path
from typing import List, Optional, Dict
from pydantic import BaseModel
import uuid

from app.core.database import get_db
from app.models.user import User, DoctorProfile, RolUsuario
from app.models.appointment import Appointment
from app.models.jornada import Jornada, PlantillaHorario
from app.models.reembolso import Reembolso
from app.models.evento import EventoCartelera
from app.schemas.user_schema import UserResponse
from app.schemas.appointment_schema import JornadaCreate, JornadaBatchCreate, JornadaResponse
from app.services.cancellation_policies import registrar_reembolso_db

router = APIRouter(prefix="/admin", tags=["Administrador"])

BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
CARPETA_CARTELERA = BACKEND_DIR / "uploads" / "cartelera"
CARPETA_CARTELERA.mkdir(parents=True, exist_ok=True)

HORAS_VALIDAS = {f"{h:02d}:00" for h in range(8, 19)}  # 08:00 a 18:00 (bloques fijos de 1h)


class HorarioSemanalRequest(BaseModel):
    medico_id: int
    dias: Dict[str, List[str]]


# ==========================================
# FUNCIONES AUXILIARES DE SINCRONIZACIÓN
# ==========================================

def sincronizar_jornadas_semanales(db: Session):
    """
    Mantiene materializada únicamente la próxima semana (7 días, solo Lunes a Viernes)
    a partir de la plantilla activa de cada médico, y elimina turnos vencidos sin reservar.
    """
    ahora = datetime.now()
    hoy = ahora.date()

    # 1. Limpiar jornadas pasadas que nunca se ocuparon
    db.query(Jornada).filter(
        Jornada.estado == "DISPONIBLE",
        Jornada.fecha_hora < ahora
    ).delete(synchronize_session=False)

    # 2. Obtener plantillas activas de médicos activos
    plantillas = (
        db.query(PlantillaHorario)
        .join(User, PlantillaHorario.medico_id == User.id)
        .filter(
            PlantillaHorario.activo == True,
            (User.activo == True) | (User.activo == None),
            PlantillaHorario.dia_semana.in_([0, 1, 2, 3, 4])
        )
        .all()
    )

    if not plantillas:
        db.commit()
        return

    # 3. Generar únicamente los próximos 7 días hábiles (Lunes a Viernes)
    for offset in range(7):
        fecha_obj = hoy + timedelta(days=offset)
        dow = fecha_obj.weekday()
        if dow >= 5:  # 5 = Sábado, 6 = Domingo
            continue

        plantillas_dia = [p for p in plantillas if p.dia_semana == dow]
        for p in plantillas_dia:
            hh, mm = map(int, p.hora.split(":"))
            slot_dt = datetime.combine(fecha_obj, time(hh, mm))
            if slot_dt <= ahora:
                continue

            existe = db.query(Jornada.id).filter(
                Jornada.medico_id == p.medico_id,
                Jornada.fecha_hora == slot_dt
            ).first()

            if not existe:
                db.add(Jornada(
                    medico_id=p.medico_id,
                    fecha_hora=slot_dt,
                    duracion_minutos=60,
                    estado="DISPONIBLE",
                    asignado_por_id=1
                ))

    db.commit()


def limpiar_eventos_vencidos(db: Session):
    """Elimina de la carpeta física y de PostgreSQL cualquier aviso cuya fecha_fin ya expiró."""
    hoy = date.today()
    vencidos = db.query(EventoCartelera).filter(EventoCartelera.fecha_fin < hoy).all()
    if not vencidos:
        return
    for ev in vencidos:
        ruta_archivo = CARPETA_CARTELERA / ev.nombre_archivo
        if ruta_archivo.exists():
            try:
                ruta_archivo.unlink()
            except OSError:
                pass
        db.delete(ev)
    db.commit()


# ==========================================
# GESTIÓN DE USUARIOS
# ==========================================

@router.post("/usuarios", response_model=UserResponse)
def crear_usuario_sistema(data: dict, db: Session = Depends(get_db)):
    """
    Crea un usuario del sistema (Médico o Recepcionista) recibiendo los datos por JSON corporativo.
    """
    nombre = data.get("nombre")
    correo = data.get("correo")
    password = data.get("password")
    rol_input = str(data.get("rol", "MEDICO")).strip().upper()
    especialidad = data.get("especialidad", "Medicina General")

    if not nombre or not correo or not password:
        raise HTTPException(status_code=400, detail="Faltan campos obligatorios (nombre, correo, contraseña).")

    existente = db.query(User).filter(User.correo == correo).first()
    if existente:
        raise HTTPException(status_code=400, detail="El correo ya se encuentra registrado.")

    if "RECEPCION" in rol_input:
        rol_val = RolUsuario.RECEPCIONISTA
    else:
        rol_val = RolUsuario.MEDICO

    nuevo_usuario = User(
        nombre=nombre,
        correo=correo,
        hashed_password=password,
        rol=rol_val
    )
    db.add(nuevo_usuario)
    db.commit()
    db.refresh(nuevo_usuario)

    if rol_val == RolUsuario.MEDICO:
        perfil = DoctorProfile(
            user_id=nuevo_usuario.id,
            especialidad=especialidad or "Medicina General"
        )
        db.add(perfil)
        db.commit()
        db.refresh(nuevo_usuario)

    return nuevo_usuario


@router.get("/usuarios")
def listar_usuarios(db: Session = Depends(get_db)):
    usuarios = db.query(User).filter(
        (User.activo == True) | (User.activo == None)
    ).order_by(User.id.asc()).all()
    return [{
        "id": u.id,
        "nombre": u.nombre,
        "correo": u.correo,
        "rol": u.rol.value if hasattr(u.rol, "value") else u.rol
    } for u in usuarios]


@router.get("/medicos")
def listar_medicos_admin(db: Session = Depends(get_db)):
    medicos = db.query(User).filter(
        User.rol == RolUsuario.MEDICO,
        (User.activo == True) | (User.activo == None)
    ).all()
    return [{
        "id": m.id,
        "nombre": m.nombre,
        "correo": m.correo,
        "especialidad": m.especialidad or "Medicina General"
    } for m in medicos]


@router.delete("/usuarios/{usuario_id}")
@router.delete("/medicos/{usuario_id}")
def eliminar_usuario(usuario_id: int, db: Session = Depends(get_db)):
    usuario = db.query(User).filter(User.id == usuario_id).first()
    if not usuario:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")

    if usuario.rol == RolUsuario.MEDICO:
        citas_medico = db.query(Appointment).filter(
            Appointment.medico_id == usuario_id,
            Appointment.estado.in_(["PENDIENTE", "PAGADA", "PAGADO"])
        ).all()

        citas_reembolsadas = 0
        citas_solo_canceladas = 0
        total_reembolsado = 0.0

        for cita in citas_medico:
            if cita.estado in ("PAGADA", "PAGADO"):
                monto = float(cita.precio)
                registrar_reembolso_db(db, cita, monto, "ADMIN")
                total_reembolsado += monto
                citas_reembolsadas += 1
            else:
                citas_solo_canceladas += 1

            cita.estado = "CANCELADA"

        # Eliminar plantilla semanal permanente para que no vuelva a generar turnos
        db.query(PlantillaHorario).filter(
            PlantillaHorario.medico_id == usuario_id
        ).delete(synchronize_session=False)

        db.query(Jornada).filter(
            Jornada.medico_id == usuario_id,
            Jornada.estado == "DISPONIBLE"
        ).delete(synchronize_session=False)

        jornadas_restantes = db.query(Jornada).filter(
            Jornada.medico_id == usuario_id
        ).all()
        for j in jornadas_restantes:
            j.estado = "CANCELADA"

        usuario.activo = False
        db.commit()

        return {
            "mensaje": (
                f"Médico {usuario.nombre} dado de baja. "
                f"Citas reembolsadas: {citas_reembolsadas} (${total_reembolsado:.2f}), "
                f"citas pendientes canceladas: {citas_solo_canceladas}."
            ),
            "citas_reembolsadas": citas_reembolsadas,
            "citas_solo_canceladas": citas_solo_canceladas,
            "total_reembolsado": total_reembolsado
        }

    usuario.activo = False
    db.commit()
    return {"mensaje": "Usuario eliminado correctamente."}


# ==========================================
# HORARIO SEMANAL PERMANENTE Y JORNADAS
# ==========================================

@router.get("/horarios-base/{medico_id}")
def obtener_horario_base_medico(medico_id: int, db: Session = Depends(get_db)):
    registros = (
        db.query(PlantillaHorario)
        .filter(PlantillaHorario.medico_id == medico_id, PlantillaHorario.activo == True)
        .all()
    )
    resultado = {str(d): [] for d in range(5)}
    for r in registros:
        if str(r.dia_semana) in resultado:
            resultado[str(r.dia_semana)].append(r.hora)
    return {"medico_id": medico_id, "duracion_minutos": 60, "dias": resultado}


@router.post("/horarios-base")
def guardar_horario_base_medico(payload: HorarioSemanalRequest, db: Session = Depends(get_db)):
    medico = db.query(User).filter(
        User.id == payload.medico_id,
        User.rol == RolUsuario.MEDICO,
        (User.activo == True) | (User.activo == None)
    ).first()
    if not medico:
        raise HTTPException(status_code=404, detail="Médico no encontrado o inactivo.")

    # 1. Reemplazar plantilla semanal permanente del médico
    db.query(PlantillaHorario).filter(
        PlantillaHorario.medico_id == payload.medico_id
    ).delete(synchronize_session=False)

    total_bloques = 0
    for dia_str, horas in payload.dias.items():
        dia_int = int(dia_str)
        if dia_int not in (0, 1, 2, 3, 4):
            raise HTTPException(status_code=400, detail="Solo se permiten jornadas de Lunes a Viernes.")

        for h in sorted(set(horas)):
            if h not in HORAS_VALIDAS:
                raise HTTPException(
                    status_code=400,
                    detail=f"Horario inválido: {h}. Debe ser bloque de 1 hora (08:00 a 18:00)."
                )
            db.add(PlantillaHorario(
                medico_id=payload.medico_id,
                dia_semana=dia_int,
                hora=h,
                duracion_minutos=60,
                activo=True
            ))
            total_bloques += 1

    # 2. Eliminar jornadas futuras DISPONIBLES anteriores (sin afectar citas ya reservadas)
    db.query(Jornada).filter(
        Jornada.medico_id == payload.medico_id,
        Jornada.estado == "DISPONIBLE",
        Jornada.fecha_hora >= datetime.now()
    ).delete(synchronize_session=False)

    db.commit()

    # 3. Materializar los turnos hábiles de la semana en curso
    sincronizar_jornadas_semanales(db)

    return {
        "mensaje": f"Horario semanal actualizado ({total_bloques} bloques de 1h). Se aplicará automáticamente cada semana.",
        "total_bloques": total_bloques
    }


@router.post("/jornadas/batch", response_model=List[JornadaResponse])
def asignar_jornadas_lote(datos: JornadaBatchCreate, admin_id: int = 1, db: Session = Depends(get_db)):
    medico = db.query(User).filter(User.id == datos.medico_id, User.rol == RolUsuario.MEDICO).first()
    if not medico:
        raise HTTPException(status_code=404, detail="Médico no encontrado o rol inválido.")

    jornadas_creadas = []
    for hora_str in datos.horas:
        try:
            fecha_hora_str = f"{datos.fecha} {hora_str}"
            dt_obj = datetime.strptime(fecha_hora_str, "%Y-%m-%d %H:%M")
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Formato de hora o fecha inválido: {datos.fecha} {hora_str}")

        existente = db.query(Jornada).filter(
            Jornada.medico_id == datos.medico_id,
            Jornada.fecha_hora == dt_obj
        ).first()

        if not existente:
            nueva_jornada = Jornada(
                medico_id=datos.medico_id,
                fecha_hora=dt_obj,
                duracion_minutos=60,
                estado="DISPONIBLE",
                asignado_por_id=admin_id
            )
            db.add(nueva_jornada)
            jornadas_creadas.append(nueva_jornada)

    db.commit()
    for j in jornadas_creadas:
        db.refresh(j)

    return jornadas_creadas


@router.post("/jornadas", response_model=JornadaResponse)
def asignar_jornada_individual(datos: JornadaCreate, admin_id: int = 1, db: Session = Depends(get_db)):
    medico = db.query(User).filter(User.id == datos.medico_id, User.rol == RolUsuario.MEDICO).first()
    if not medico:
        raise HTTPException(status_code=404, detail="Médico no encontrado.")

    existente = db.query(Jornada).filter(
        Jornada.medico_id == datos.medico_id,
        Jornada.fecha_hora == datos.fecha_hora
    ).first()

    if existente:
        raise HTTPException(status_code=400, detail="Ya existe una jornada asignada para este médico en ese horario.")

    nueva = Jornada(
        medico_id=datos.medico_id,
        fecha_hora=datos.fecha_hora,
        duracion_minutos=60,
        estado="DISPONIBLE",
        asignado_por_id=admin_id
    )
    db.add(nueva)
    db.commit()
    db.refresh(nueva)
    return nueva


@router.get("/jornadas", response_model=List[JornadaResponse])
def listar_jornadas(
    medico_id: Optional[int] = None,
    fecha: Optional[str] = None,
    db: Session = Depends(get_db)
):
    sincronizar_jornadas_semanales(db)
    query = db.query(Jornada)
    if medico_id:
        query = query.filter(Jornada.medico_id == medico_id)
    if fecha:
        fecha_obj = datetime.strptime(fecha, "%Y-%m-%d").date()
        query = query.filter(func.date(Jornada.fecha_hora) == fecha_obj)
    return query.order_by(Jornada.fecha_hora.asc()).all()


@router.delete("/jornadas/{jornada_id}")
def eliminar_jornada(jornada_id: int, db: Session = Depends(get_db)):
    jornada = db.query(Jornada).filter(Jornada.id == jornada_id).first()
    if not jornada:
        raise HTTPException(status_code=404, detail="Jornada no encontrada.")

    if jornada.estado != "DISPONIBLE":
        raise HTTPException(status_code=400, detail="No se puede eliminar una jornada que está reservada o pagada.")

    db.delete(jornada)
    db.commit()
    return {"mensaje": "Jornada eliminada correctamente."}


# ==========================================
# GESTIÓN ADMINISTRATIVA Y ESTADÍSTICAS
# ==========================================

@router.get("/estadisticas")
def obtener_estadisticas_admin(
    anio: int = Query(default=2026),
    mes: Optional[int] = Query(default=None),
    db: Session = Depends(get_db)
):
    query_citas = db.query(Appointment).filter(extract("year", Appointment.fecha_hora) == anio)
    query_reembolsos = db.query(Reembolso).filter(extract("year", Reembolso.fecha_reembolso) == anio)

    if mes:
        query_citas = query_citas.filter(extract("month", Appointment.fecha_hora) == mes)
        query_reembolsos = query_reembolsos.filter(extract("month", Reembolso.fecha_reembolso) == mes)

    citas = query_citas.all()
    reembolsos = query_reembolsos.order_by(Reembolso.fecha_reembolso.desc()).all()

    clientes_unicos = len({c.paciente_id for c in citas})
    total_citas = len(citas)
    pagadas = [c for c in citas if c.estado in ("PAGADA", "PAGADO")]
    pendientes = [c for c in citas if c.estado == "PENDIENTE"]
    canceladas = [c for c in citas if c.estado == "CANCELADA"]

    # Ingresos y ganancias
    ingresos_activos = sum(float(c.precio or 0) for c in pagadas)
    ingresos_canceladas_pagadas = sum(float(r.monto_original or 0) for r in reembolsos)
    ingresos_brutos = ingresos_activos + ingresos_canceladas_pagadas
    total_reembolsado = sum(float(r.monto_reembolsado or 0) for r in reembolsos)
    ganancia_neta = ingresos_brutos - total_reembolsado

    # Pérdidas: dinero reembolsado + citas canceladas que nunca se pagaron (ingreso no percibido)
    ids_con_reembolso = {r.cita_id for r in reembolsos}
    canceladas_sin_pago = [c for c in canceladas if c.id not in ids_con_reembolso]
    perdida_sin_cobro = sum(float(c.precio or 0) for c in canceladas_sin_pago)
    perdida_total = total_reembolsado + perdida_sin_cobro

    # Serie anual completa para la gráfica de barras
    citas_anio = db.query(Appointment).filter(extract("year", Appointment.fecha_hora) == anio).all()
    reembolsos_anio = db.query(Reembolso).filter(extract("year", Reembolso.fecha_reembolso) == anio).all()
    ids_reembolso_anio = {r.cita_id for r in reembolsos_anio}

    nombres_meses = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]
    serie_mensual = []
    for m_idx in range(1, 13):
        c_mes = [c for c in citas_anio if c.fecha_hora and c.fecha_hora.month == m_idx]
        r_mes = [r for r in reembolsos_anio if r.fecha_reembolso and r.fecha_reembolso.month == m_idx]

        ing_mes = sum(float(c.precio or 0) for c in c_mes if c.estado in ("PAGADA", "PAGADO")) + \
                  sum(float(r.monto_original or 0) for r in r_mes)
        rem_mes = sum(float(r.monto_reembolsado or 0) for r in r_mes)
        sin_cobro_mes = sum(
            float(c.precio or 0) for c in c_mes
            if c.estado == "CANCELADA" and c.id not in ids_reembolso_anio
        )

        serie_mensual.append({
            "mes_num": m_idx,
            "mes": nombres_meses[m_idx - 1],
            "clientes": len({c.paciente_id for c in c_mes}),
            "citas": len(c_mes),
            "pagadas": len([c for c in c_mes if c.estado in ("PAGADA", "PAGADO")]),
            "canceladas": len([c for c in c_mes if c.estado == "CANCELADA"]),
            "ingresos": ing_mes,
            "reembolsos": rem_mes,
            "perdidas": rem_mes + sin_cobro_mes,
            "ganancia": ing_mes - rem_mes
        })

    usuarios_map = {u.id: u.nombre for u in db.query(User).all()}
    lista_reembolsos = [
        {
            "id": r.id,
            "cita_id": r.cita_id,
            "paciente": usuarios_map.get(r.paciente_id, f"ID #{r.paciente_id}"),
            "folio_pago": r.folio_pago or "-",
            "monto_original": float(r.monto_original),
            "porcentaje": r.porcentaje,
            "monto_reembolsado": float(r.monto_reembolsado),
            "cancelado_por": r.cancelado_por,
            "fecha_reembolso": r.fecha_reembolso
        }
        for r in reembolsos
    ]

    return {
        "resumen": {
            "clientes_unicos": clientes_unicos,
            "total_citas": total_citas,
            "pagadas": len(pagadas),
            "pendientes": len(pendientes),
            "canceladas": len(canceladas),
            "ingresos_brutos": ingresos_brutos,
            "total_reembolsado": total_reembolsado,
            "perdida_sin_cobro": perdida_sin_cobro,
            "perdida_total": perdida_total,
            "ganancia_neta": ganancia_neta
        },
        "serie_mensual": serie_mensual,
        "reembolsos": lista_reembolsos
    }


# ==========================================
# GESTIÓN DE CARTELERA / EVENTOS (ADMIN)
# ==========================================

@router.post("/cartelera")
async def crear_evento_cartelera(
    titulo: str = Form(...),
    descripcion: str = Form(""),
    categoria: str = Form("AVISO"),
    fecha_inicio: str = Form(...),
    fecha_fin: str = Form(...),
    imagen: UploadFile = File(...),
    db: Session = Depends(get_db)
):
    limpiar_eventos_vencidos(db)

    ext = Path(imagen.filename or "").suffix.lower()
    if ext not in {".jpg", ".jpeg", ".png", ".webp"}:
        raise HTTPException(status_code=400, detail="Formato de imagen no válido. Usa JPG, PNG o WEBP.")

    try:
        f_inicio = datetime.strptime(fecha_inicio, "%Y-%m-%d").date()
        f_fin = datetime.strptime(fecha_fin, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Formato de fecha inválido (usa YYYY-MM-DD).")

    if f_fin < f_inicio:
        raise HTTPException(status_code=400, detail="La fecha de fin no puede ser anterior a la fecha de inicio.")

    nombre_unico = f"{uuid.uuid4().hex}{ext}"
    ruta_destino = CARPETA_CARTELERA / nombre_unico

    contenido = await imagen.read()
    with open(ruta_destino, "wb") as f:
        f.write(contenido)

    nuevo_evento = EventoCartelera(
        titulo=titulo.strip(),
        descripcion=descripcion.strip(),
        categoria=categoria.strip().upper(),
        imagen_url=f"/uploads/cartelera/{nombre_unico}",
        nombre_archivo=nombre_unico,
        fecha_inicio=f_inicio,
        fecha_fin=f_fin
    )
    db.add(nuevo_evento)
    db.commit()
    db.refresh(nuevo_evento)

    return {"mensaje": "Aviso publicado en la cartelera.", "evento": nuevo_evento}


@router.get("/cartelera")
def listar_cartelera_admin(db: Session = Depends(get_db)):
    limpiar_eventos_vencidos(db)
    hoy = date.today()
    eventos = db.query(EventoCartelera).order_by(EventoCartelera.fecha_inicio.asc()).all()

    return [
        {
            "id": e.id,
            "titulo": e.titulo,
            "descripcion": e.descripcion,
            "categoria": e.categoria,
            "imagen_url": e.imagen_url,
            "fecha_inicio": e.fecha_inicio,
            "fecha_fin": e.fecha_fin,
            "estado_vigencia": "ACTIVO" if e.fecha_inicio <= hoy <= e.fecha_fin else "PROGRAMADO"
        }
        for e in eventos
    ]


@router.delete("/cartelera/{evento_id}")
def eliminar_evento_cartelera(evento_id: int, db: Session = Depends(get_db)):
    evento = db.query(EventoCartelera).filter(EventoCartelera.id == evento_id).first()
    if not evento:
        raise HTTPException(status_code=404, detail="Aviso no encontrado.")

    ruta_archivo = CARPETA_CARTELERA / evento.nombre_archivo
    if ruta_archivo.exists():
        try:
            ruta_archivo.unlink()
        except OSError:
            pass

    db.delete(evento)
    db.commit()
    return {"mensaje": "Aviso e imagen eliminados correctamente del servidor."}