-- RAYOCERO COURTS · 006 · Rulesets por defecto (EDITABLES; verificar contra reglamento FIP/ITF vigente)
insert into rulesets(id,name,sport,sets_to_win,games_per_set,tiebreak_at,tiebreak_to,decider,advantage) values
 ('padel-bo3','Pádel · mejor de 3 sets','PADEL',2,6,6,7,'SET','AD'),
 ('padel-bo3-mtb','Pádel · 2 sets + súper tie-break a 10','PADEL',2,6,6,7,'MATCH_TIEBREAK','GOLDEN'),
 ('padel-set9','Pádel · 1 set a 9 games','PADEL',1,9,8,7,'SET','AD'),
 ('bt-bo3','Beach tennis · mejor de 3 sets (a 6)','BEACH_TENNIS',2,6,6,7,'SET','GOLDEN'),
 ('bt-set9','Beach tennis · 1 set a 9','BEACH_TENNIS',1,9,8,7,'SET','GOLDEN'),
 ('bt-bo3-mtb','Beach tennis · 2 sets + súper tie-break a 10','BEACH_TENNIS',2,6,6,7,'MATCH_TIEBREAK','GOLDEN')
on conflict (id) do nothing;
