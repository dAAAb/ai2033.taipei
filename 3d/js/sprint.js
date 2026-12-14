// Distances in metres from the runway threshold. Positive offset is to the driver's right.
export const gates = [0, -10, 0, 12, 6, -13, -4, 14, -5, -15, 12, 0]
  .map((offset, i) => ({ offset, at: 240 + i * 200 }));
export const radius = 7;

export function newSprint() {
  return { distance: 45, offset: 0, next: 0, hits: 0, perfect: 0, combo: 0, longest: 0, score: 0, countdown: 3 };
}

export function advance(run, dt, speed, steer, boost) {
  const gate = gates[run.next];
  if (!gate || run.countdown > 0) return;
  const from = run.distance, left = run.offset;
  run.distance += speed * dt;
  run.offset = Math.max(-24, Math.min(24, left - steer * 29 * dt));
  if (run.distance < gate.at) return;
  // Interpolate the crossing, not the end of a frame, even at full boost.
  const fraction = (gate.at - from) / (run.distance - from);
  const error = Math.abs(left + (run.offset - left) * fraction - gate.offset);
  const hit = error <= radius, perfect = error <= 2;
  run.next++;
  run.combo = hit ? run.combo + 1 : 0;
  run.longest = Math.max(run.longest, run.combo);
  if (hit) run.hits++;
  if (perfect) run.perfect++;
  const points = hit ? 100 + (perfect ? 100 : 0) + (run.combo - 1) * 20 + boost * 25 : 0;
  run.score += points;
  return { hit, perfect, points };
}
