/**
 * @file roundrobin.ts
 * @brief Todos-contra-todos (método del círculo), grupos con distribución serpentina,
 *        clasificaciones con desempate, Americano y Mexicano.
 */
import { mulberry32, seedFromString, shuffle } from './rng';
import type { BMatch } from './bracket';

export interface RRPairing {
  round: number;
  a: string;
  b: string;
}

/** Método del círculo. n impar => descanso (bye) implícito: no se genera partido con el fantasma. */
export function circleRounds(ids: readonly string[]): RRPairing[] {
  const list: (string | null)[] = [...ids];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const out: RRPairing[] = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      const x = list[i] as string | null;
      const y = list[n - 1 - i] as string | null;
      if (x && y) out.push({ round: r + 1, a: x, b: y });
    }
    const last = list.pop() as string | null;
    list.splice(1, 0, last);
  }
  return out;
}

/** Distribución serpentina por semilla en `groupCount` grupos (1→A, 2→B, …, luego vuelve). */
export function snakeGroups(entrants: readonly { id: string; seed?: number | null }[], groupCount: number, randomSeed: string | number): string[][] {
  const rnd = mulberry32(typeof randomSeed === 'number' ? randomSeed : seedFromString(randomSeed));
  const seeded = entrants.filter((e) => e.seed != null).sort((a, b) => (a.seed as number) - (b.seed as number));
  const rest = shuffle(entrants.filter((e) => e.seed == null), rnd);
  const ordered = [...seeded, ...rest];
  const groups: string[][] = Array.from({ length: groupCount }, () => []);
  ordered.forEach((e, i) => {
    const row = Math.floor(i / groupCount);
    const col = i % groupCount;
    const g = row % 2 === 0 ? col : groupCount - 1 - col;
    (groups[g] as string[]).push(e.id);
  });
  return groups;
}

export interface RRResult {
  a: string;
  b: string;
  setsA: number;
  setsB: number;
  gamesA: number;
  gamesB: number;
}

export interface StandingRow {
  id: string;
  played: number;
  won: number;
  lost: number;
  setsFor: number;
  setsAgainst: number;
  gamesFor: number;
  gamesAgainst: number;
  points: number;
  rank: number;
}

/**
 * Clasificación: puntos (victoria=pointsWin) → enfrentamiento directo (sólo si hay empate de 2)
 * → diferencia de sets → diferencia de juegos → juegos a favor → id (determinista).
 */
export function standings(ids: readonly string[], results: readonly RRResult[], pointsWin = 2): StandingRow[] {
  const rows = new Map<string, StandingRow>(ids.map((id) => [id, { id, played: 0, won: 0, lost: 0, setsFor: 0, setsAgainst: 0, gamesFor: 0, gamesAgainst: 0, points: 0, rank: 0 }]));
  for (const r of results) {
    const A = rows.get(r.a);
    const B = rows.get(r.b);
    if (!A || !B) continue;
    A.played++;
    B.played++;
    A.setsFor += r.setsA;
    A.setsAgainst += r.setsB;
    B.setsFor += r.setsB;
    B.setsAgainst += r.setsA;
    A.gamesFor += r.gamesA;
    A.gamesAgainst += r.gamesB;
    B.gamesFor += r.gamesB;
    B.gamesAgainst += r.gamesA;
    if (r.setsA > r.setsB) {
      A.won++;
      B.lost++;
      A.points += pointsWin;
    } else {
      B.won++;
      A.lost++;
      B.points += pointsWin;
    }
  }
  const h2h = (x: string, y: string): number => {
    const m = results.find((r) => (r.a === x && r.b === y) || (r.a === y && r.b === x));
    if (!m) return 0;
    const xWon = (m.a === x && m.setsA > m.setsB) || (m.b === x && m.setsB > m.setsA);
    return xWon ? 1 : -1;
  };
  const list = [...rows.values()];
  list.sort((p, q) => {
    if (q.points !== p.points) return q.points - p.points;
    const tied = list.filter((t) => t.points === p.points);
    if (tied.length === 2) {
      const h = h2h(q.id, p.id);
      if (h !== 0) return h;
    }
    const sd = q.setsFor - q.setsAgainst - (p.setsFor - p.setsAgainst);
    if (sd !== 0) return sd;
    const gd = q.gamesFor - q.gamesAgainst - (p.gamesFor - p.gamesAgainst);
    if (gd !== 0) return gd;
    if (q.gamesFor !== p.gamesFor) return q.gamesFor - p.gamesFor;
    return p.id < q.id ? -1 : 1;
  });
  list.forEach((r, i) => (r.rank = i + 1));
  return list;
}

export interface AmericanoMatch {
  round: number;
  teamA: [string, string];
  teamB: [string, string];
}

/**
 * Americano: cada ronda cambia de compañero. Método del círculo sobre jugadores:
 * en cada ronda se forman parejas (i, n-1-i) y se enfrentan entre sí de dos en dos.
 * Con n múltiplo de 4, todos juegan todas las rondas; n=4k+2 deja 2 jugadores descansando.
 */
export function americanoRounds(players: readonly string[]): { matches: AmericanoMatch[]; resting: Record<number, string[]> } {
  const matches: AmericanoMatch[] = [];
  const resting: Record<number, string[]> = {};
  const list = [...players];
  if (list.length < 4) return { matches, resting };
  const even = list.length % 2 === 0 ? list : [...list, '__REST__'];
  const n = even.length;
  const ring = [...even];
  for (let r = 0; r < n - 1; r++) {
    const teams: [string, string][] = [];
    const rest: string[] = [];
    for (let i = 0; i < n / 2; i++) {
      const x = ring[i] as string;
      const y = ring[n - 1 - i] as string;
      if (x === '__REST__' || y === '__REST__') rest.push(x === '__REST__' ? y : x);
      else teams.push([x, y]);
    }
    // sobrantes de equipos incompletos descansan
    if (teams.length % 2 === 1) {
      const lastTeam = teams.pop() as [string, string];
      rest.push(...lastTeam);
    }
    for (let t = 0; t + 1 < teams.length; t += 2) matches.push({ round: r + 1, teamA: teams[t] as [string, string], teamB: teams[t + 1] as [string, string] });
    if (rest.length) resting[r + 1] = rest;
    const last = ring.pop() as string;
    ring.splice(1, 0, last);
  }
  return { matches, resting };
}

/** Mexicano: ronda siguiente según clasificación individual: 1º+4º vs 2º+3º por cada bloque de 4. */
export function mexicanoNextRound(standingOrder: readonly string[]): { teamA: [string, string]; teamB: [string, string] }[] {
  const out: { teamA: [string, string]; teamB: [string, string] }[] = [];
  for (let i = 0; i + 3 < standingOrder.length; i += 4) {
    const [p1, p2, p3, p4] = standingOrder.slice(i, i + 4) as [string, string, string, string];
    out.push({ teamA: [p1, p4], teamB: [p2, p3] });
  }
  return out;
}

/** Partidos de liga / grupo como BMatch (draw 'RR'): ambos participantes conocidos desde el inicio. */
export function rrMatches(ids: readonly string[], prefix: string, groupId: string | null = null): (BMatch & { groupId: string | null })[] {
  const pairings = circleRounds(ids);
  const perRound = new Map<number, number>();
  return pairings.map((p) => {
    const i = perRound.get(p.round) ?? 0;
    perRound.set(p.round, i + 1);
    return {
      id: `${prefix}-RR${groupId ? '-' + groupId : ''}-R${p.round}-${i}`,
      draw: 'RR' as const,
      round: p.round,
      roundName: `${groupId ? 'Grupo ' + groupId + ' · ' : ''}Jornada ${p.round}`,
      index: i,
      a: p.a,
      b: p.b,
      baseA: p.a,
      baseB: p.b,
      aFirst: false,
      bFirst: false,
      winner: null,
      loser: null,
      status: 'READY' as const,
      groupId,
    };
  });
}

// FVP 4.1–4.4, página 4. La clasificación histórica conserva su API.
import { fvpResult, type FvpScoreInput, type FvpMode } from './scoring';
export type FvpMatch = {a:string;b:string;result:FvpScoreInput};
export function fvpFixtureKey(a:string,b:string) {
  if(!a.trim()||!b.trim()||a===b)throw new Error('El cruce requiere dos parejas distintas.');
  return JSON.stringify([a,b].sort());
}
function checkEntries(ids:readonly string[]){
  if(ids.length<2||ids.some(id=>!id.trim())||new Set(ids).size!==ids.length)
    throw new Error('Revisa las parejas del grupo.');
}
export function fvpFixtures(ids:readonly string[], existing:readonly RRPairing[]=[]){
  checkEntries(ids);
  const seen=new Map<string,RRPairing>();
  for(const row of existing){
    const key=fvpFixtureKey(row.a,row.b);
    if(!ids.includes(row.a)||!ids.includes(row.b)||seen.has(key))throw new Error('Cruce duplicado o fuera del grupo. Revisa antes de regenerar.');
    seen.set(key,row);
  }
  return circleRounds(ids).map(row=>seen.get(fvpFixtureKey(row.a,row.b))??row);
}

export function fvpSnake(pairs:readonly {id:string;points:number}[],sizes:readonly number[],seed:string) {
  checkEntries(pairs.map(x=>x.id));
  if(!seed.trim()||sizes.some(s=>!Number.isSafeInteger(s)||s<2)||sizes.reduce((a,b)=>a+b,0)!==pairs.length||
    pairs.some(p=>!Number.isFinite(p.points)||p.points<0))throw new Error('Revisa puntajes, semilla y cupos de los grupos.');
  const random=mulberry32(seedFromString(seed));
  const bands=new Map<number,string[]>();
  for(const {points,id} of pairs)bands.set(points,[...(bands.get(points)??[]),id]);
  const order=[...bands.keys()].sort((a,b)=>b-a).flatMap(p=>shuffle(bands.get(p)!.sort(),random));
  const groups=sizes.map(()=>[] as string[]);
  let cursor=0;
  for(let row=0;cursor<order.length;row++){
    for(let i=0;i<sizes.length;i++){
      const idx=row%2?sizes.length-i-1:i;
      if(groups[idx].length<sizes[idx])groups[idx].push(order[cursor++]);
    }
  }
  return {seed,order,groups};
}

export type FvpRow=StandingRow & {criterion:string;ratio:number|null;pending:boolean};
export function fvpStandings(mode:FvpMode,ids:readonly string[],matches:readonly FvpMatch[],
  draws:readonly {order:readonly string[];reference:string}[]=[]){
  checkEntries(ids);
  const winners=new Map<string,string>();
  const rows:FvpRow[]=ids.map(id=>({id,played:0,won:0,lost:0,setsFor:0,setsAgainst:0,gamesFor:0,gamesAgainst:0,
    points:0,rank:0,criterion:'Victorias',ratio:null,pending:false}));
  const byId=new Map(rows.map(row=>[row.id,row]));
  for(const {a,b,result} of matches){
    const key=fvpFixtureKey(a,b);
    const left=byId.get(a),right=byId.get(b);
    if(!left||!right||winners.has(key))throw new Error('Resultado duplicado o ajeno al grupo.');
    const s=fvpResult(mode,result);
    winners.set(key,s.winner==='A'?a:b);
    for(const row of [left,right]){
      row.played++;
      if(row.id===winners.get(key))row.won++;else row.lost++;
      row.points=row.won;
      row.setsFor+=row===left?s.setsA:s.setsB;
      row.setsAgainst+=row===left?s.setsB:s.setsA;
      row.gamesFor+=row===left?s.gamesA:s.gamesB;
      row.gamesAgainst+=row===left?s.gamesB:s.gamesA;
      row.ratio=row.gamesFor/(row.gamesFor+row.gamesAgainst);
    }
  }
  const finished=matches.length===ids.length*(ids.length-1)/2;
  const order:FvpRow[]=[];
  const used=new Set<number>();
  function place(group:FvpRow[],criterion:string,shared=false){
    const start=order.length+1;
    for(const x of group){
      x.criterion=criterion;x.rank=shared?start:order.length+1;x.pending=shared;order.push(x);
    }
  }
  function triple(group:FvpRow[],stage:number):void{
    if(stage===3){
      const i=draws.findIndex(d=>d.order.length===group.length&&group.every(x=>d.order.includes(x.id)));
      if(i<0){place(group,'Sorteo público pendiente',true);return;}
      if(!draws[i].reference.trim())throw new Error('Falta el acta del sorteo.');
      used.add(i);
      place(draws[i].order.map(id=>byId.get(id)!),'Sorteo público · '+draws[i].reference);
      return;
    }
    const compare=(a:FvpRow,b:FvpRow)=>stage===0?(b.setsFor-b.setsAgainst)-(a.setsFor-a.setsAgainst)
      :stage===1?(b.gamesFor-b.gamesAgainst)-(a.gamesFor-a.gamesAgainst)
      :b.gamesFor*a.gamesAgainst-a.gamesFor*b.gamesAgainst;
    const sorted=[...group].sort(compare);
    for(let i=0;i<sorted.length;){
      let j=i+1;
      while(j<sorted.length&&compare(sorted[i],sorted[j])===0)j++;
      if(j===i+1)place([sorted[i]],['Diferencia de sets','Diferencia de games','Coeficiente de games'][stage]);
      else triple(sorted.slice(i,j),stage+1);
      i=j;
    }
  }
  for(const wins of [...new Set(rows.map(x=>x.won))].sort((a,b)=>b-a)){
    const block=rows.filter(x=>x.won===wins);
    if(block.length===1)place(block,'Victorias');
    else if(!finished)place(block,'Grupo en juego',true);
    else if(block.length===2){
      const [x,y]=block;
      place(winners.get(fvpFixtureKey(x.id,y.id))===x.id?[x,y]:[y,x],'Enfrentamiento directo');
    }else if(block.length===3)triple(block,0);
    else place(block,'Dictamen arbitral pendiente',true);
  }
  if(used.size!==draws.length)throw new Error('El acta de sorteo no corresponde al empate actual.');
  return {rows:order,finished,ready:finished&&!order.some(x=>x.pending)};
}
