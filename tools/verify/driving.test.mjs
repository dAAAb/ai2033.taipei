import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSprint, gates, advance, radius, tick, height, flightTicks } from '../../3d/js/sprint.js';
import { resolutionController } from '../../3d/js/settings.js';
import city from '../../3d/data/city.json' with { type: 'json' };

test('the full course fits the actual runway and is reachable at top speed', () => {
  const run = newSprint();
  assert.equal(gates.length, 12);
  assert.ok(gates.at(-1).at < city.runway.L);
  for (const { offset, at } of gates) {
    assert.ok(Math.abs(offset) + radius <= city.runway.w / 2);
    assert.ok(Math.abs(offset - run.offset) / 29 + .15 < (at - run.distance) / 167);
    Object.assign(run, { offset, distance: at });
  }
});

test('a pass uses the position at the plane of the gate, not the frame endpoint', () => {
  const r = newSprint();
  assert.equal(advance(r, .05, 167, 1, 0), undefined);
  assert.equal(r.distance, 45);
  Object.assign(r, { countdown: 0, distance: gates[0].at - 1, offset: 1.7 });
  const cross = advance(r, .05, 160, -1, 3);
  assert.ok(r.offset > 2);
  assert.deepEqual(cross, { hit: true, perfect: true, points: 275 });
  assert.equal(advance(r, .05, 160, 0, 3), undefined);
  assert.equal(r.next, 1);
});

test('streak bonuses reset on a miss, the longest streak survives and scoring ends after gate 12', () => {
  const r = newSprint();
  r.countdown = 0;
  const points = gates.map(({ at, offset }, i) => {
    r.distance = at - 1;
    r.offset = offset + (i === 2 ? radius + 1 : radius);
    return advance(r, .02, 80, 0, 0).points;
  });
  assert.deepEqual(points, [100,120,0,100,120,140,160,180,200,220,240,260]);
  assert.equal(r.hits, 11);
  assert.equal(r.longest, 9);
  assert.equal(r.perfect, 0);
  assert.equal(r.score, 1840);
  assert.equal(advance(r, .05, 167, 1, 3), undefined);
  assert.equal(newSprint().score, 0);
});

test('adaptive scale ignores a short stall, stays bounded and recovers', () => {
  const adapt = resolutionController();
  function frames(count, dt) {
    let scale;
    for (let i=0; i<count; i++) scale = adapt(dt);
    return scale;
  }
  assert.equal(frames(80, 1/60), 1);
  assert.equal(frames(4, .1), 1);
  assert.equal(frames(240, 1/25), .7);
  assert.equal(frames(120, 1/60), .7);
  assert.equal(frames(900, 1/60), 1);
  frames(200, .1);
  assert.equal(adapt(0, true), 1);
});

test('hard mode requires altitude at the blue gates and permits one roll per jump', () => {
  const r = newSprint(true);
  r.countdown = 0;
  r.next = 1;
  r.offset = gates[1].offset;
  r.distance = gates[1].at - .1;
  assert.equal(advance(r,1/60,80,0,0).hit,false);
  r.next = 1;
  r.distance = gates[1].at - .1;
  r.air = flightTicks / 2;
  assert.equal(height(r.air),10000);
  assert.deepEqual(advance(r,1/60,80,0,0),{hit:true,perfect:true,points:350});
  r.air = 0;
  for (let i=1;i<flightTicks;i++) tick(r,-1,false,true);
  assert.equal(r.air,0);
  assert.equal(r.trace.filter(input=>input & 512).length,1);
  tick(r,1,false,true);
  assert.equal(r.trace.filter(input=>input & 512).length,2);
  assert.equal(r.spin,1);
});
