-- Runway v2. The game's anonymous browser role uses two RPCs only.
create schema if not exists runway;
revoke all on schema runway from public, anon, authenticated;
grant usage on schema runway to anon;
create table runway.scores (
  id bigint generated always as identity primary key,
  hard boolean not null,
  initials text not null check (initials ~ '^[A-Z]{3}$'),
  points int not null check (points between 1 and 5520),
  ticks int not null,
  replay_hash text not null,
  client text not null,
  created_at timestamptz not null default now(),
  unique (hard, client, replay_hash)
);
alter table runway.scores enable row level security;
revoke all on runway.scores from public, anon, authenticated;
revoke all on sequence runway.scores_id_seq from public, anon, authenticated;
create index runway_rank on runway.scores (hard, points desc, ticks, id);
create index runway_client on runway.scores (client, created_at desc);

-- Replay the 60 Hz controls with integer millimetres. Only completed runs count.
create function runway.replay(hard boolean, inputs integer[]) returns integer
language plpgsql immutable set search_path = '' as $$
declare
  lane int[] := array[0,-10,0,12,6,-13,-4,14,-5,-15,12,0];
  caps int[] := array[1389,1944,2361,2778];
  accel int[] := array[10,15,18,21];
  x int := 0; nx int; z int := 45000; to_gate int; speed int := 0;
  axis int := 0; held int := 0; boost int; air int := 0; y0 int; y1 int;
  dx int; dy int; err int; flying boolean; input int;
  gate int := 1; combo int := 0; score int := 0;
begin
  if hard is null or inputs is null or array_ndims(inputs) is distinct from 1
     or cardinality(inputs) not between 860 and 1850 then raise exception 'invalid_run'; end if;
  foreach input in array inputs loop
    if gate > 12 or input is null or input not between 0 and 968 or (input & 255) > 200 then
      raise exception 'invalid_input';
    end if;
    held := case when (input & 256) > 0 then held + 1 else 0 end;
    boost := case when held > 160 then 3 when held > 95 then 2 when held > 0 then 1 else 0 end;
    speed := case when speed > caps[boost+1] then greatest(caps[boost+1], speed-28)
                  else least(caps[boost+1], speed+accel[boost+1]) end;
    axis := axis + (((input & 255) - 100)*10-axis)/6;
    if (input & 512) > 0 then
      if not hard or air > 0 then raise exception 'invalid_jump'; end if;
      air := 1;
    end if;
    nx := greatest(-24000, least(24000,x - axis*483/1000));
    y0 := 40000*air*(72-air)/5184;
    if air > 0 then air := (air+1)%72; end if;
    y1 := 40000*air*(72-air)/5184;
    to_gate := 240000 + (gate-1)*200000 - z;
    if to_gate <= speed then
      flying := hard and gate%2 = 0;
      dx := x + (nx-x)*to_gate/speed - lane[gate]*1000;
      dy := y0 + (y1-y0)*to_gate/speed - case when flying then 10000 else 0 end;
      err := dx*dx + dy*dy;
      if err <= 49000000 then
        score := score + 100 + combo*20 + boost*25
                 + case when err <= 4000000 then 100 else 0 end
                 + case when flying then 150 else 0 end;
        combo := combo + 1;
      else combo := 0; end if;
      gate := gate + 1;
    end if;
    x := nx; z := z + speed;
  end loop;
  if gate <> 13 or score = 0 then raise exception 'invalid_finish'; end if;
  return score;
end $$;

create function runway.leaders(mode boolean) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('i', initials, 'points', points, 'ticks', ticks)
      order by points desc, ticks, id), '[]'::jsonb)
  from (select id, initials, points, ticks from runway.scores
        where hard = mode and auth.uid() is null and current_setting('role') = 'anon'
        order by points desc, ticks, id limit 20) s
$$;

create function runway.record(mode boolean, tag text, inputs integer[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  client_key text := md5(coalesce(split_part(nullif(current_setting('request.headers',true),'')::jsonb->>'x-forwarded-for',',',1),'unknown'));
  earned int; place int; entry bigint; duration int := cardinality(inputs);
begin
  if auth.uid() is not null or current_setting('role') <> 'anon' then raise exception 'denied'; end if;
  if tag is null or tag !~ '^[A-Z]{3}$' or tag = any(string_to_array(
    'ASS CUM COK CNT DIC DIK FAG FCK FUC FUK FUQ FKU JIZ KKK KYS NGR NIG SEX SHT TIT VAG XXX CNM NMB TMD MLB GAN',' '))
    then raise exception 'invalid_tag'; end if;
  perform pg_advisory_xact_lock(hashtextextended(client_key, 933));
  if (select count(*) from runway.scores where client = client_key and created_at > now() - interval '1 minute') >= 6
    then raise exception 'slow_down'; end if;
  earned := runway.replay(mode,inputs);
  insert into runway.scores(hard,initials,points,ticks,replay_hash,client)
    values(mode,tag,earned,duration,md5(inputs::text),client_key)
    on conflict do nothing returning id into entry;
  if entry is null then raise exception 'duplicate_run'; end if;
  select count(*) + 1 into place from runway.scores
    where hard = mode and (-points,ticks,id) < (-earned,duration,entry);
  return jsonb_build_object('rank',place,'points',earned);
end $$;

create function public.runway_top(p_hard boolean) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select runway.leaders(p_hard)
$$;
create function public.runway_submit(p_hard boolean, p_tag text, p_inputs integer[]) returns jsonb
language sql security invoker set search_path = '' as $$
  select runway.record(p_hard,p_tag,p_inputs)
$$;
revoke execute on all functions in schema runway from public, anon, authenticated;
revoke execute on function public.runway_top(boolean), public.runway_submit(boolean,text,integer[]) from public, anon, authenticated;
grant execute on function runway.leaders(boolean), runway.record(boolean,text,integer[]),
  public.runway_top(boolean), public.runway_submit(boolean,text,integer[]) to anon;
notify pgrst, 'reload schema';
