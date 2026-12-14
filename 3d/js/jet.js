// The exploration jet is separate from the competitive, fixed-tick runway replay.
const GRAVITY = 48;
const BURN = 1.25;
const LIFT = 60;
const MAX_FLIGHT = 6;
export function canFly(s) {
  return s.mode === 'drive' && !s.race && !s.sprint && s.yearTarget === 1 &&
    Math.round(2026 + 7*s.year) === 2033;
}
export function launch(s) {
  if (!canFly(s) || s.paused || s.jet) return false;
  const c = s.car;
  s.jet = {
    y:0, vy:LIFT, elapsed:0, held:true, spin:c.steer < 0 ? -1 : 1,
    safeX:c.x, safeZ:c.z, floor:0,
  };
  c.v = Math.max(c.v,38);
  return true;
}

// Only a continuous press extends the first burn. A second press cannot restart it.
// Integrate the powered and coasting portions separately, including on a slow frame.
function fly(j,dt) {
  const burn = j.held ? Math.max(0,Math.min(dt,BURN-j.elapsed)) : 0;
  const coast = dt-burn;
  j.y += j.vy*dt - .5*GRAVITY*coast*coast;
  j.vy -= GRAVITY*coast;
  j.elapsed += dt;
}

// Called once per short horizontal movement, so a high-speed taxi cannot skip a wall.
// Skim a roof or water until clear. If pinned there, recover on the last safe street.
export function moveJet(j,c,nx,nz,dt,clearance) {
  fly(j,dt);
  const floor = clearance(nx,nz);
  if (floor > j.y && floor > j.floor) {
    c.v = 0;
  } else {
    c.x = nx; c.z = nz;
    j.floor = floor;
    if (!floor) { j.safeX = nx; j.safeZ = nz; }
  }
  if (j.y <= j.floor && j.vy < 0) {
    if (!j.floor) return 'land';
    j.y = j.floor; j.vy = 0;
  }
  if (j.elapsed >= MAX_FLIGHT) return 'recover';
  return 'air';
}
