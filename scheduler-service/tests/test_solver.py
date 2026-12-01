import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.models import Court, Match, Request
from app.solver import solve


def req(courts, matches, **kw):
    return Request(courts=courts, matches=matches, time_limit_s=5, workers=2, **kw)


def C(i, sport="PADEL", o=0, c=600, blocked=None):
    return Court(id=i, sport=sport, open=o, close=c, blocked=blocked or [])


def M(i, pl, d=60, r=15, **kw):
    return Match(id=i, sport=kw.pop("sport", "PADEL"), duration=d, rest=r, players=pl, **kw)


def check_valid(r, rq):
    byid = {m.id: m for m in rq.matches}
    for p in r.placements:
        for q in r.placements:
            if p.match_id >= q.match_id:
                continue
            a, b = byid[p.match_id], byid[q.match_id]
            if p.court_id == q.court_id:
                assert p.start + a.duration <= q.start or q.start + b.duration <= p.start, "choque de cancha"
            if set(a.players) & set(b.players):
                assert p.start + a.duration + a.rest <= q.start or q.start + b.duration + b.rest <= p.start, "choque/descanso jugador"


def test_all_fit_and_valid():
    rq = req([C("c1"), C("c2")], [M("a", ["p1", "p2"]), M("b", ["p3", "p4"]), M("c", ["p1", "p3"])])
    r = solve(rq)
    assert r.status == "OPTIMAL" and r.proven_optimal and not r.unscheduled
    check_valid(r, rq)
    assert r.makespan == 60 + 15 + 60  # c debe esperar descanso tras a/b


def test_rest_enforced_single_court():
    rq = req([C("c1")], [M("a", ["p1"]), M("b", ["p1"])])
    r = solve(rq)
    s = {p.match_id: p.start for p in r.placements}
    assert abs(s["a"] - s["b"]) >= 75


def test_dependency_order():
    rq = req([C("c1"), C("c2")], [M("a", ["p1"]), M("b", ["p2"], after=["a"])])
    r = solve(rq)
    s = {p.match_id: p.start for p in r.placements}
    assert s["b"] >= s["a"] + 60


def test_court_sport_and_blocked_window():
    rq = req([C("p", "PADEL", blocked=[(0, 120)]), C("b", "BEACH_TENNIS")], [M("a", ["p1"]), M("x", ["p2"], sport="BEACH_TENNIS")])
    r = solve(rq)
    by = {p.match_id: p for p in r.placements}
    assert by["a"].court_id == "p" and by["a"].start >= 120
    assert by["x"].court_id == "b"


def test_overload_sacrifices_low_priority_and_reports():
    # una cancha, 120 min útiles, 3 partidos de 60 → sólo caben 2; se sacrifica el de menor prioridad
    rq = req([C("c1", c=120)], [M("a", ["p1"], r=0, priority=5), M("b", ["p2"], r=0, priority=5), M("z", ["p3"], r=0, priority=1)])
    r = solve(rq)
    assert r.unscheduled == ["z"]
    assert r.proven_optimal


def test_frozen_match_respected():
    rq = req([C("c1")], [M("a", ["p1"], fixed_start=60, fixed_court="c1"), M("b", ["p2"])])
    r = solve(rq)
    s = {p.match_id: p.start for p in r.placements}
    assert s["a"] == 60
    assert s["b"] + 60 <= 60 or s["b"] >= 120


def test_frozen_conflict_is_infeasible_not_silent():
    rq = req([C("c1")], [M("a", ["p1"], fixed_start=0, fixed_court="c1"), M("b", ["p2"], fixed_start=30, fixed_court="c1")])
    r = solve(rq)
    assert r.status == "INFEASIBLE" and not r.proven_optimal


def test_deadline_respected():
    rq = req([C("c1")], [M("a", ["p1"], r=0), M("b", ["p2"], r=0, deadline=60, priority=9)])
    r = solve(rq)
    s = {p.match_id: p.start for p in r.placements}
    assert s["b"] == 0


def test_invalid_input_rejected():
    with pytest.raises(ValueError):
        Request(courts=[C("c1")], matches=[M("a", ["p1"], after=["nope"])])
    with pytest.raises(ValueError):
        Request(courts=[C("c1")], matches=[M("a", ["p1"]), M("a", ["p2"])])


def test_timelimit_never_claims_optimal_without_proof():
    ms = [M(f"m{i}", [f"p{i % 17}", f"p{(i * 7 + 3) % 17}"], d=45, r=20) for i in range(70)]
    rq = Request(courts=[C(f"c{i}", c=900) for i in range(4)], matches=ms, time_limit_s=0.3, workers=1)
    r = solve(rq)
    assert r.status in ("OPTIMAL", "FEASIBLE")
    assert r.proven_optimal == (r.status == "OPTIMAL")
    check_valid(r, rq)


def test_api_and_auth(monkeypatch):
    cl = TestClient(app)
    body = {"courts": [{"id": "c1", "sport": "PADEL", "open": 0, "close": 300}], "matches": [{"id": "a", "sport": "PADEL", "duration": 60, "players": ["p"]}], "time_limit_s": 3}
    assert cl.get("/health").json() == {"status": "ok"}
    assert cl.post("/solve", json=body).status_code == 200
    monkeypatch.setenv("SCHEDULER_TOKEN", "s3cret")
    assert cl.post("/solve", json=body).status_code == 401
    assert cl.post("/solve", json=body, headers={"Authorization": "Bearer s3cret"}).status_code == 200
    assert cl.post("/solve", json={"courts": [], "matches": [{"id": "a"}]}, headers={"Authorization": "Bearer s3cret"}).status_code == 422
