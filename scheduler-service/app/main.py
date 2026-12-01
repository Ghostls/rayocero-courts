"""API FastAPI del planificador. Autenticación por token compartido (SCHEDULER_TOKEN) — obligatoria si está definida."""
from __future__ import annotations
import os
from fastapi import Depends, FastAPI, Header, HTTPException
from .models import Request, Result
from .solver import solve

app = FastAPI(title="RAYOCERO Scheduler", version="1.0.0")


def _auth(authorization: str | None = Header(default=None)) -> None:
    token = os.environ.get("SCHEDULER_TOKEN")
    if token and authorization != f"Bearer {token}":
        raise HTTPException(status_code=401, detail="no autorizado")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/solve", response_model=Result, dependencies=[Depends(_auth)])
def solve_endpoint(req: Request) -> Result:
    return solve(req)
