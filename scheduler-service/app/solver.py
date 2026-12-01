"""
Planificador CP-SAT (OR-Tools).

Modelo
------
Para cada partido m: start s_m en la rejilla `step`, presencia p_m ∈ {0,1}.
Para cada (m, cancha c compatible): intervalo opcional I_mc de tamaño d_m con presencia b_mc, Σ_c b_mc = p_m.
  - NoOverlap por cancha sobre {I_mc} más los bloqueos como intervalos fijos.
  - Ventana de apertura/cierre: open_c ≤ s_m, s_m + d_m ≤ close_c  (si b_mc).
Para cada jugador j: NoOverlap sobre intervalos opcionales [s_m, s_m + d_m + r_m) de sus partidos
  ⇒ descanso r_m garantizado entre el fin y el siguiente inicio de ese jugador.
Dependencias: p_succ ⇒ p_pred ; s_succ ≥ s_pred + d_pred.
Objetivo (lexicográfico por pesos): max Σ prio_m·p_m  luego  min makespan.
  obj = BIG·Σ prio·p − makespan, con BIG > horizonte para que lo primero domine.

Honestidad: `proven_optimal` es True SÓLO si CP-SAT devuelve OPTIMAL. Con límite de tiempo, FEASIBLE
significa "solución válida, mejor conocida, sin prueba" y se informa la cota `objective_bound`.
"""
from __future__ import annotations
import time
from collections import defaultdict
from ortools.sat.python import cp_model
from .models import Request, Result, Placement


def solve(req: Request) -> Result:
    t0 = time.perf_counter()
    notes: list[str] = []
    step = req.step
    courts = {c.id: c for c in req.courts}
    ms = {m.id: m for m in req.matches}
    if not ms:
        return Result(status="OPTIMAL", proven_optimal=True, makespan=0, objective=0.0, objective_bound=0.0)

    horizon = max(c.close for c in req.courts)
    model = cp_model.CpModel()
    S: dict[str, cp_model.IntVar] = {}
    P: dict[str, cp_model.IntVar] = {}
    B: dict[tuple[str, str], cp_model.IntVar] = {}
    court_iv: dict[str, list] = defaultdict(list)
    player_iv: dict[str, list] = defaultdict(list)

    for m in req.matches:
        compat = [c for c in req.courts if c.sport == m.sport and (m.fixed_court is None or c.id == m.fixed_court)]
        lo = max(m.earliest, min((c.open for c in compat), default=0))
        hi = horizon - m.duration
        if m.deadline is not None:
            hi = min(hi, m.deadline - m.duration)
        p = model.NewBoolVar(f"p_{m.id}")
        P[m.id] = p
        if m.fixed_start is not None:
            # Congelado: el solver NO lo mueve; debe estar presente y respetarse como ocupación.
            lo = hi = m.fixed_start
            model.Add(p == 1)
        if not compat or lo > hi:
            model.Add(p == 0)
            notes.append(f"{m.id}: sin cancha compatible o ventana vacía")
            lo, hi = 0, 0
        # rejilla: s = lo' + k*step (k entero) con lo' redondeado hacia arriba a la rejilla
        if m.fixed_start is not None:
            s = model.NewIntVar(lo, hi, f"s_{m.id}")
        else:
            k_lo = -(-lo // step)
            k_hi = max(k_lo, hi // step)
            k = model.NewIntVar(k_lo, k_hi, f"k_{m.id}")
            s = model.NewIntVar(k_lo * step, k_hi * step, f"s_{m.id}")
            model.Add(s == k * step)
        S[m.id] = s
        lits = []
        for c in compat:
            b = model.NewBoolVar(f"b_{m.id}_{c.id}")
            B[(m.id, c.id)] = b
            lits.append(b)
            iv = model.NewOptionalFixedSizeIntervalVar(s, m.duration, b, f"i_{m.id}_{c.id}")
            court_iv[c.id].append(iv)
            model.Add(s >= c.open).OnlyEnforceIf(b)
            model.Add(s + m.duration <= c.close).OnlyEnforceIf(b)
        if lits:
            model.Add(sum(lits) == p)
        for pl in set(m.players):
            player_iv[pl].append(model.NewOptionalFixedSizeIntervalVar(s, m.duration + m.rest, p, f"pl_{pl}_{m.id}"))

    for c in req.courts:
        for i, (a, b) in enumerate(c.blocked):
            if b > a:
                court_iv[c.id].append(model.NewFixedSizeIntervalVar(a, b - a, f"blk_{c.id}_{i}"))
        model.AddNoOverlap(court_iv[c.id])
    for ivs in player_iv.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)

    for m in req.matches:
        for a in m.after:
            model.AddImplication(P[m.id], P[a])
            model.Add(S[m.id] >= S[a] + ms[a].duration).OnlyEnforceIf(P[m.id])

    makespan = model.NewIntVar(0, horizon, "makespan")
    for m in req.matches:
        model.Add(makespan >= S[m.id] + m.duration).OnlyEnforceIf(P[m.id])
    big = horizon + 1
    model.Maximize(sum(big * m.priority * P[m.id] for m in req.matches) - makespan)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = req.time_limit_s
    solver.parameters.num_workers = req.workers
    solver.parameters.random_seed = req.seed
    st = solver.Solve(model)
    wall = time.perf_counter() - t0

    if st in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        pl: list[Placement] = []
        un: list[str] = []
        for m in req.matches:
            if solver.Value(P[m.id]):
                cid = next(c.id for c in req.courts if (m.id, c.id) in B and solver.Value(B[(m.id, c.id)]))
                pl.append(Placement(match_id=m.id, court_id=cid, start=solver.Value(S[m.id])))
            else:
                un.append(m.id)
        proven = st == cp_model.OPTIMAL
        if not proven:
            notes.append("Límite de tiempo alcanzado: solución válida pero NO probada óptima; ver objective_bound.")
        return Result(
            status="OPTIMAL" if proven else "FEASIBLE", proven_optimal=proven, placements=pl, unscheduled=un,
            makespan=solver.Value(makespan), objective=solver.ObjectiveValue(), objective_bound=solver.BestObjectiveBound(),
            wall_time_s=round(wall, 3), notes=notes,
        )
    if st == cp_model.INFEASIBLE:
        notes.append("Infactible: probablemente hay partidos congelados en conflicto entre sí.")
        return Result(status="INFEASIBLE", proven_optimal=False, wall_time_s=round(wall, 3), notes=notes, unscheduled=list(ms))
    return Result(status="UNKNOWN", proven_optimal=False, wall_time_s=round(wall, 3), notes=notes + ["Sin solución en el tiempo dado."], unscheduled=list(ms))
