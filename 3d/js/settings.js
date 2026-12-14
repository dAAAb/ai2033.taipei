// Auto mode starts at native resolution, then adapts in discrete steps.
// Only sustained slow/fast frames count, with a cooldown after reallocating buffers.
export function resolutionController() {
  let slow = 0, fast = 0, cooldown = 1, scale = 1;
  return (dt, reset = false) => {
    if (reset) scale = 1;
    else if (cooldown > 0) { cooldown -= dt; return scale; }
    else {
      slow = dt > 1 / 38 ? slow + dt : Math.max(0, slow - dt * 2);
      fast = dt < 1 / 55 ? fast + dt : 0;
      if (slow > 1.2 && scale > 0.71) scale -= 0.15;
      else if (fast > 5 && scale < 1) scale += 0.15;
      else return scale;
    }
    slow = fast = 0;
    cooldown = 2;
    return scale;
  };
}

export function readSetting(key, fallback) {
  try { return JSON.parse(localStorage.getItem('taipei.' + key)) ?? fallback; }
  catch { return fallback; }
}
export function saveSetting(key, value) {
  try { localStorage.setItem('taipei.' + key, JSON.stringify(value)); } catch { /* private browsing */ }
}

// Very short synthesized arcade cues. The audio context only starts on a user gesture.
let audio;
export function unlockAudio() {
  if (!window.AudioContext) return;
  audio ??= new AudioContext();
  if (audio.state === 'suspended') audio.resume().catch(() => {});
}
export function chime(...notes) {
  if (!audio || !document.getElementById('audioOn').checked) return;
  notes.forEach((hz, i) => {
    const osc = audio.createOscillator(), gain = audio.createGain();
    const t = audio.currentTime + 0.08 * i;
    osc.type = 'triangle';
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.23);
  });
}
