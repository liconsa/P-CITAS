from sqlalchemy import Column, Integer, String, Numeric, DateTime, ForeignKey
from datetime import datetime
from app.core.database import Base


class Reembolso(Base):
    __tablename__ = "reembolsos"

    id = Column(Integer, primary_key=True, index=True)
    cita_id = Column(Integer, ForeignKey("appointments.id", ondelete="CASCADE"), nullable=False)
    paciente_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    folio_pago = Column(String(100), nullable=True)
    monto_original = Column(Numeric(10, 2), nullable=False)
    porcentaje = Column(Integer, nullable=False)
    monto_reembolsado = Column(Numeric(10, 2), nullable=False)
    cancelado_por = Column(String(30), nullable=False)
    fecha_reembolso = Column(DateTime, default=datetime.now)