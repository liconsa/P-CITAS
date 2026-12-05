from sqlalchemy import Column, Integer, String, Text, Date, DateTime
from datetime import datetime
from app.core.database import Base


class EventoCartelera(Base):
    __tablename__ = "eventos_cartelera"

    id = Column(Integer, primary_key=True, index=True)
    titulo = Column(String(150), nullable=False)
    descripcion = Column(Text, nullable=True)
    categoria = Column(String(50), default="AVISO")
    imagen_url = Column(String(255), nullable=False)
    nombre_archivo = Column(String(255), nullable=False)
    fecha_inicio = Column(Date, nullable=False)
    fecha_fin = Column(Date, nullable=False)
    creado_en = Column(DateTime, default=datetime.now)