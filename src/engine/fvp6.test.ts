import {it,expect} from 'vitest';
import {fvpResult,fvpGame,validateMatch,getRuleset,formatSets,type SetScore} from './scoring';
import {fvpStandings,fvpFixtures,fvpSnake,type FvpMatch} from './roundrobin';
const score=(...sets:SetScore[])=>({status:'VALIDADO' as const,sets});
const split=[{a:6,b:4},{a:4,b:6}];
const result=score(...split,{a:10,b:7,mtb:true});
const fixture=(a:string,b:string,x=0,y=0):FvpMatch=>({a,b,result:score({a:6,b:x},{a:6,b:y})});
const group=['A','B','C'];
const cycle=[fixture('A','B'),fixture('B','C'),fixture('C','A')];
it('FVP 4.3 · ejemplo oficial con el parcial original',()=>{
 const r=fvpResult('FVP75',result);
 expect(r).toMatchObject({setsA:2,setsB:1,gamesA:11,gamesB:10});
 expect(formatSets(r.sets)).toContain('[10-7]');
});
it('desempate extendido ganado por B',()=>expect(fvpResult('FVP60',score(...split,{a:11,b:13,mtb:true}))).toMatchObject({gamesB:11,gamesA:10,winner:'B'}));
it('rechaza margen insuficiente y final tardío',()=>{
 for(const a of [10,12])expect(()=>fvpResult('FVP75',score(...split,{a,b:9,mtb:true}))).toThrow();
});
it('rechaza marcador incompleto',()=>expect(()=>fvpResult('FVP75',score(split[0]))).toThrow());
it('Primera exige tercer set completo',()=>{
 expect(()=>fvpResult('FVP1',result)).toThrow();
 expect(fvpResult('FVP1',score(...split,{a:7,b:5}))).toMatchObject({pointMode:'STAR_POINT',gamesA:17,gamesB:15});
});
it('WO en ambos sentidos',()=>{
 for(const winner of ['A','B'] as const){
 const r=fvpResult('FVP75',{status:'WALKOVER',winner});
 expect(r.status).toBe('WALKOVER');expect(r.gamesA-r.gamesB).toBe(winner==='A'?12:-12);
 expect(r.setsA-r.setsB).toBe(winner==='A'?2:-2);
 }
});
it('oro y Star Point con dictamen de prueba',()=>{
 const deuce=['A','B','A','B','A','B'] as const;
 expect(fvpGame('FVP75',deuce).receiverChoosesSide).toBe(true);
 expect(fvpGame('FVP75',[...deuce,'B']).winner).toBe('B');
 expect(fvpGame('FVP1',deuce).requiresRuling).toBe(true);
 expect(()=>fvpGame('FVP1',[...deuce,'B'])).toThrow();
 expect(fvpGame('FVP1',[...deuce,'A','B','A'],{advantages:1,reference:'simulación'}).winner).toBe('A');
});
it('conserva la API personalizada y beach tennis',()=>{
 expect(validateMatch(getRuleset('bt-bo3-mtb'),result.sets).gamesA).toBe(10);
 expect(validateMatch(getRuleset('padel-bo3-mtb'),result.sets).gamesA).toBe(10);
});
it('dos grupos de tres, seis partidos, regeneración y B–A',()=>{
 const a=fvpFixtures(group),b=fvpFixtures(['D','E','F']);
 expect(a.length+b.length).toBe(6);
 const reversed={a:'B',b:'A',round:3};
 expect(fvpFixtures(group,[reversed])).toContain(reversed);
 expect(fvpFixtures(group,a)).toEqual(a);
 expect(()=>fvpFixtures(group,[...a,reversed])).toThrow();
});
it('serpentina y cupos asimétricos estables',()=>{
 const p=Array.from({length:12},(_,i)=>({id:String(i+1),points:12-i}));
 expect(fvpSnake(p,[3,3,3,3],'a').groups[0]).toEqual(['1','8','9']);
 const tied=p.map(x=>({...x,points:0}));
 const draw=fvpSnake(tied,[3,4,5],'b');
 expect(draw.groups.map(x=>x.length)).toEqual([3,4,5]);
 expect(draw).toEqual(fvpSnake([...tied].reverse(),[3,4,5],'b'));
});
it('un grupo sin cerrar no se oficializa',()=>expect(fvpStandings('FVP75',group,cycle.slice(0,2)).ready).toBe(false));
it('no admite cruces repetidos',()=>expect(()=>fvpStandings('FVP75',group,[...cycle,fixture('B','A')])).toThrow());
it('dos empatados, prevalece el duelo aunque tenga peor diferencial',()=>{
 const list=fvpStandings('FVP75',['D','C','B','A'],[fixture('A','B',4,4),fixture('A','C',4,4),fixture('D','A'),fixture('B','C'),fixture('B','D'),fixture('C','D')]);
 expect(list.rows.map(x=>x.id)).toEqual(['A','B','C','D']);
 expect(list.rows[0].criterion).toBe('Enfrentamiento directo');
});
it('triple empate por diferencia de sets',()=>{
 const r=fvpStandings('FVP75',group,[{a:'A',b:'B',result},...cycle.slice(1)]);
 expect(r.rows.map(x=>x.id)).toEqual(['B','C','A']);
 expect(r.rows[0].criterion).toBe('Diferencia de sets');
});
it('triple empate por diferencia de games',()=>{
 const r=fvpStandings('FVP75',group,[fixture('A','B'),fixture('B','C',2,2),fixture('C','A',3,3)]);
 expect(r.rows.map(x=>x.id)).toEqual(['A','C','B']);
 expect(r.rows[0].criterion).toBe('Diferencia de games');
});
it('el coeficiente separa dos diferencias iguales dentro de un triple empate',()=>{
 const win=(a:string,b:string,d:number):FvpMatch=>({a,b,result:score({a:7,b:5},{a:6,b:d})});
 const r=fvpStandings('FVP75',group,[fixture('A','B',3,3),win('B','C',1),win('C','A',3)]);
 expect(r.rows.map(x=>x.id)).toEqual(['B','A','C']);
 expect(r.rows[0].criterion).toBe('Coeficiente de games');
});
it('empate idéntico sin orden artificial y sorteo con acta',()=>{
 const r=fvpStandings('FVP75',group,cycle);
 expect(r.ready).toBe(false);expect(r.rows.map(x=>x.rank)).toEqual([1,1,1]);
 const draw={order:['C','A','B'],reference:'ACTA-PRUEBA'};
 expect(fvpStandings('FVP75',group,cycle,[draw]).rows.map(x=>x.id)).toEqual(draw.order);
 expect(()=>fvpStandings('FVP75',group,cycle,[{...draw,order:['A','A','B']}])).toThrow();
});
