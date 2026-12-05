from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Boolean
from sqlalchemy.orm import relationship
from app.core.database import Base


class Jornada(Base):
    __tablename__ = "jornadas"

    id = Column(Integer, primary_key=True, index=True)
    medico_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    fecha_hora = Column(DateTime, nullable=False)
    duracion_minutos = Column(Integer, default=60, nullable=False)
    estado = Column(String(30), default="DISPONIBLE", nullable=False)
    asignado_por_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    cita = relationship("Appointment", back_populates="jornada", uselist=False)


class PlantillaHorario(Base):
    __tablename__ = "plantilla_horarios"

    id = Column(Integer, primary_key=True, index=True)
    medico_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    dia_semana = Column(Integer, nullable=False)  # 0=Lunes, 1=Martes, 2=Miércoles, 3=Jueves, 4=Viernes
    hora = Column(String(5), nullable=False)      # Ej. "08:00" .. "18:00"
    duracion_minutos = Column(Integer, default=60, nullable=False)
    activo = Column(Boolean, default=True, nullable=False)