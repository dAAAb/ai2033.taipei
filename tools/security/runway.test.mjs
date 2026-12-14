import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {newSprint, tick, gates} from '../../3d/js/sprint.js';

const db = new PGlite();
before(async () => {
  await db.exec('create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$ select null::uuid $$;');
  await db.exec(readFileSync(new URL('../leaderboard/runway.sql', import.meta.url), 'utf8'));
  await db.exec('set role anon');
});
after(() => db.close());
const submit = (r, tag='ACE') => db.query('select public.runway_submit($1,$2,$3::integer[]) result', [r.hard,tag,r.trace]);
const leaders = hard => db.query('select public.runway_top($1) result', [hard]).then(r => r.rows[0].result);
function play(hard, boost) {
  const run = newSprint(hard);
  run.countdown = 0;
  for (let t=0; t<1850 && run.next<12; t++) {
    const gate = gates[run.next];
    const jump = gate.air && gate.at - run.distance <= run.speed * .035;
    tick(run, (run.offset - gate.offset) * .23, boost, jump);
  }
  assert.equal(run.next,12);
  assert.equal(run.hits,12);
  return run;
}
test('browser and database score a complete flight identically and keep tiers separate', async () => {
  for (const hard of [false,true]) {
    assert.deepEqual(await leaders(hard),[]);
    for (const boost of [false,true]) {
      const run = play(hard,boost);
      const {rows} = await submit(run);
      assert.equal(rows[0].result.points,run.score);
      assert.equal(rows[0].result.rank,1);
      assert.equal((await leaders(hard))[0].points,run.score);
      await assert.rejects(submit(run),/duplicate_run/);
    }
  }
});
test('prevent incomplete and impossible runs, disallowed tags and raw table access', async () => {
  const run = play(false,false);
  await assert.rejects(submit(run,'123'),/invalid_tag/);
  await assert.rejects(submit({...run,trace:run.trace.slice(1)}),/invalid_finish/);
  await assert.rejects(submit({...run,trace:[512,...run.trace.slice(1)]}),/invalid_jump/);
  await assert.rejects(submit({...run,hard:true,trace:[512,512,...run.trace.slice(2)]}),/invalid_jump/);
  await assert.rejects(db.query('select * from runway.scores'),/permission denied/);
});

test('score submissions use the input replay and keep local boards separate when offline', async t => {
  const {submitSprint, sprintBoard} = await import('../../3d/js/board.js');
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,v),
  }});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  });

  const hard = play(true,true);
  let sent;
  const network = t.mock.method(globalThis,'fetch',async (url,init) => {
    sent = {url,body:JSON.parse(init.body)};
    return Response.json({rank:1,points:hard.score});
  });
  assert.deepEqual(await submitSprint(hard,'TOP'),{shared:true,rank:1});
  assert.ok(sent.url.endsWith('/rpc/runway_submit'));
  assert.deepEqual(sent.body,{p_tag:'TOP',p_hard:true,p_inputs:hard.trace});
  network.mock.mockImplementation(async () => { throw new TypeError('offline'); });
  assert.deepEqual(await sprintBoard(false),{shared:false,rows:[]});
  assert.deepEqual((await sprintBoard(true)).rows,[{i:'TOP',points:hard.score,ticks:hard.trace.length}]);
  assert.equal((await submitSprint(play(false,false),'ACE')).shared,false);
  assert.equal((await sprintBoard(false)).rows[0].i,'ACE');
  assert.equal((await sprintBoard(true)).rows[0].i,'TOP');
});
