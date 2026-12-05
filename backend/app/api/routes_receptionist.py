from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, aliased
from datetime import datetime

from app.core.database import get_db
from app.models.appointment import Appointment
from app.models.jornada import Jornada
from app.models.user import User
from app.services.cancellation_policies import registrar_reembolso_db

router = APIRouter(prefix="/receptionist", tags=["Recepcionista"])


@router.get("/appointments-all")
def obtener_todas_citas(db: Session = Depends(get_db)):
    Paciente = aliased(User)
    Medico = aliased(User)
    ahora = datetime.now()

    resultados = (
        db.query(Appointment, Paciente, Medico)
        .join(Paciente, Appointment.paciente_id == Paciente.id)
        .join(Medico, Appointment.medico_id == Medico.id)
        .filter(
            Appointment.estado.in_(["PENDIENTE", "PAGADA", "PAGADO"]),
            Appointment.fecha_hora > ahora  # No mostrar citas previas
        )
        .order_by(Appointment.fecha_hora.asc())
        .all()
    )

    return [
        {
            "id": cita.id,
            "paciente_nombre": paciente.nombre,
            "medico_nombre": medico.nombre,
            "fecha_hora": cita.fecha_hora,
            "precio": cita.precio,
            "estado": cita.estado,
            "folio_pago": cita.folio_pago,
        }
        for cita, paciente, medico in resultados
    ]


@router.post("/appointments/{cita_id}/cancelar")
def cancelar_cita_recepcionista(cita_id: int, db: Session = Depends(get_db)):
    cita = db.query(Appointment).filter(Appointment.id == cita_id).first()
    if not cita:
        raise HTTPException(status_code=404, detail="Cita no encontrada.")

    if cita.estado == "CANCELADA":
        raise HTTPException(status_code=400, detail="La cita ya se encuentra cancelada.")

    # Bloqueo estricto: impedir cancelar citas previas
    if cita.fecha_hora <= datetime.now():
        raise HTTPException(
            status_code=400,
            detail="No se pueden cancelar citas previas cuya fecha y hora ya pasaron."
        )

    # Reembolsar 100% en PostgreSQL si estaba pagada; $0.00 si estaba PENDIENTE
    if cita.estado in ("PAGADA", "PAGADO"):
        reembolso = float(cita.precio)
        registrar_reembolso_db(db, cita, reembolso, "RECEPCIONISTA")
    else:
        reembolso = 0.0

    cita.estado = "CANCELADA"

    jornada = db.query(Jornada).filter(
        Jornada.medico_id == cita.medico_id,
        Jornada.fecha_hora == cita.fecha_hora
    ).first()
    if jornada:
        jornada.estado = "DISPONIBLE"

    db.commit()
    return {
        "mensaje": f"Cita cancelada exitosamente. Reembolso: ${reembolso:.2f}",
        "reembolso_calculado": reembolso
    }