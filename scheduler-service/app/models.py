"""Contrato de entrada/salida del planificador. Tiempos en MINUTOS enteros desde `originMin` (época del torneo)."""
from __future__ import annotations
from typing import Literal, Optional
from pydantic import BaseModel, Field, model_validator


class Court(BaseModel):
    id: str
    sport: Literal["PADEL", "BEACH_TENNIS"]
    open: int = Field(ge=0, description="minuto de apertura")
    close: int = Field(gt=0, description="minuto de cierre")
    blocked: list[tuple[int, int]] = Field(default_factory=list, description="mantenimiento/lluvia [ini, fin)")

    @model_validator(mode="after")
    def _chk(self) -> "Court":
        if self.close <= self.open:
            raise ValueError(f"cancha {self.id}: close <= open")
        return self


class Match(BaseModel):
    id: str
    sport: Literal["PADEL", "BEACH_TENNIS"]
    duration: int = Field(gt=0)
    rest: int = Field(ge=0, default=0, description="descanso mínimo para CADA jugador tras este partido")
    players: list[str] = Field(default_factory=list)
    after: list[str] = Field(default_factory=list, description="ids de partidos predecesores (dependencias de cuadro)")
    earliest: int = 0
    deadline: Optional[int] = Field(default=None, description="fin máximo permitido")
    fixed_court: Optional[str] = None
    fixed_start: Optional[int] = Field(default=None, description="partido congelado (en juego/terminado/bloqueado)")
    priority: int = Field(default=1, ge=1, le=100, description="peso al decidir cuál sacrificar si no cabe todo")


class Request(BaseModel):
    courts: list[Court]
    matches: list[Match]
    step: int = Field(default=5, ge=1, le=60, description="rejilla del calendario (min)")
    time_limit_s: float = Field(default=10.0, gt=0, le=120)
    workers: int = Field(default=4, ge=1, le=16)
    seed: int = 0

    @model_validator(mode="after")
    def _ids(self) -> "Request":
        ids = [m.id for m in self.matches]
        if len(ids) != len(set(ids)):
            raise ValueError("ids de partido duplicados")
        known = set(ids)
        cids = {c.id for c in self.courts}
        for m in self.matches:
            for a in m.after:
                if a not in known:
                    raise ValueError(f"{m.id}: predecesor desconocido {a}")
            if m.fixed_court and m.fixed_court not in cids:
                raise ValueError(f"{m.id}: cancha fija desconocida {m.fixed_court}")
        return self


class Placement(BaseModel):
    match_id: str
    court_id: str
    start: int


class Result(BaseModel):
    # Honestidad del estado: sólo OPTIMAL si el solver PRUEBA optimalidad; FEASIBLE = válido pero sin prueba.
    status: Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "UNKNOWN", "INVALID_INPUT"]
    proven_optimal: bool
    placements: list[Placement] = Field(default_factory=list)
    unscheduled: list[str] = Field(default_factory=list)
    makespan: Optional[int] = None
    objective_bound: Optional[float] = None
    objective: Optional[float] = None
    wall_time_s: float = 0.0
    notes: list[str] = Field(default_factory=list)
