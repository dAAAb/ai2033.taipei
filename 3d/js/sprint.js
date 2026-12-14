// Distances in metres from the threshold. Positive offset is to the driver's right.
export const gates = [0, -10, 0, 12, 6, -13, -4, 14, -5, -15, 12, 0]
  .map((offset, i) => ({ offset, at: 240 + i * 200, air: i % 2 === 1 }));
export const radius = 7;
export const flightTicks = 72;
export const difficulty = hard => hard ? '困難' : '一般';

export function newSprint(hard = false) {
  return { hard, distance: 45, offset: 0, next: 0, hits: 0, perfect: 0, combo: 0,
    longest: 0, score: 0, countdown: 3, trace: [], carry: 0, air: 0, spin: 1,
    speed: 0, held: 0, steer: 0, boost: 0, jump: false };
}

// Height in mm. Integer arithmetic matches the replay in tools/leaderboard/runway.sql.
export const height = tick => Math.trunc(40000 * tick * (flightTicks - tick) / (flightTicks * flightTicks));

export function advance(run, dt, speed, steer, boost) {
  const gate = gates[run.next];
  if (!gate || run.countdown > 0) return;
  const from = Math.round(run.distance * 1000), left = Math.round(run.offset * 1000);
  const step = Math.round(speed * dt * 1000);
  const right = Math.max(-24000, Math.min(24000, left - Math.round(steer * 29000 * dt)));
  const startY = height(run.air);
  if (run.air > 0) run.air = (run.air + 1) % flightTicks;
  run.distance = (from + step) / 1000;
  run.offset = right / 1000;
  const toGate = gate.at * 1000 - from;
  if (step < toGate) return;
  // Score the intersection of the travelled segment with the gate, even at full boost.
  const dx = left + Math.trunc((right - left) * toGate / step) - gate.offset * 1000;
  const elevated = run.hard && gate.air;
  const dy = startY + Math.trunc((height(run.air) - startY) * toGate / step) - (elevated ? 10000 : 0);
  const error = dx*dx + dy*dy;
  const hit = error <= (radius * 1000) ** 2, perfect = error <= 2000 ** 2;
  run.next++;
  run.combo = hit ? run.combo + 1 : 0;
  run.longest = Math.max(run.longest, run.combo);
  if (hit) run.hits++;
  if (perfect) run.perfect++;
  const points = hit ? 100 + (perfect ? 100 : 0) + (run.combo - 1) * 20 + boost * 25 + (elevated ? 150 : 0) : 0;
  run.score += points;
  return { hit, perfect, points };
}

// The input stream is the only data sent to score a run. Never trust client totals.
// A fixed 60 Hz step keeps acceleration, steering and jumps independent of display refresh.
const caps = [1389,1944,2361,2778], acc = [10,15,18,21];
export function tick(run, steer, boost, jump) {
  if (run.countdown > 0 || run.next === gates.length) return;
  const axis = Math.round(Math.max(-1, Math.min(1, steer)) * 100);
  const launch = jump && run.hard && !run.air;
  run.trace.push(100 + axis + (boost ? 256 : 0) + (launch ? 512 : 0));
  run.held = boost ? run.held + 1 : 0;
  run.boost = run.held > 160 ? 3 : run.held > 95 ? 2 : run.held ? 1 : 0;
  const cap = caps[run.boost];
  run.speed = run.speed > cap ? Math.max(cap,run.speed - 28) : Math.min(cap,run.speed + acc[run.boost]);
  run.steer += Math.trunc((axis * 10 - run.steer) / 6);
  if (launch) {
    run.air = 1;
    run.spin = axis < 0 ? -1 : 1;
  }
  return advance(run, 1/60, run.speed * .06, Math.trunc(run.steer * 483 / 1000) * 60 / 29000, run.boost);
}
