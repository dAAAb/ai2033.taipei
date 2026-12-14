// 臺北 2033 — GTA-style immersive 3D Taipei: drive a taxi to Songshan Airport and watch it become the Taipei AI Park.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  U, flatToPts, ringsOf, flatPolys, ribbons, pointInRing, signedArea, patchBuildingMaterial, patchRoadMaterial, waterMaterial,
  buildBuildings, makeTreeGeometries, makePlane, makeTaxi, makeTaipei101, makeGrandHotel, makeFerrisWheel, mergeGeometries,
} from './city.js';
import { PHOTO, PHOTO_CREDIT, SIGN, MISSIONS, CHECKPOINTS, FINALE, STATS, TOUR, RACE } from './content.js';
import { resolutionController, readSetting, saveSetting, chime, unlockAudio } from './settings.js';
import { newSprint, gates, radius, tick, height, flightTicks, difficulty } from './sprint.js';
import { aerialRoads, atmosphere, canopy, mountainRange, pavers, treeShade } from './landscape.js';
import { canFly, launch, moveJet } from './jet.js';
import { parkPlan, visitors } from './park.js';
import * as board from './board.js';

const $ = (id) => document.getElementById(id);
// GA4 events (assets/js/ga.js): counts only, never the player's initials
const track = (name, p) => { try { window.gtag && window.gtag('event', name, p); } catch {} };
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const forceLow = new URLSearchParams(location.search).get('low') === '1';
const LOW = forceLow || isTouch || Math.min(screen.width, screen.height) < 700;
const QUALITY = { pixelRatio: Math.min(devicePixelRatio, LOW ? 1.25 : 1.75), shadows: !LOW, bloom: !LOW, trees: LOW ? 2600 : 5200, cars: LOW ? 120 : 260, buildings: LOW ? 26000 : 60000 };

// ---------------- renderer / scene ----------------
const canvas = $('c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW, powerPreference: 'high-performance' });
} catch (e) {
  $('loadText').textContent = '您的瀏覽器不支援 WebGL，請改用最新版 Chrome / Safari。';
  throw e;
}
renderer.setPixelRatio(QUALITY.pixelRatio);
// phones (iOS in-app browsers especially) can drop the WebGL context when the app goes to the background:
// say what happened and offer a reload instead of leaving a black screen
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  if ($('ctxLost')) return;
  const n = document.createElement('button'); n.id = 'ctxLost'; n.className = 'ctx-lost';
  n.textContent = '畫面中斷了（手機切換 App 時偶爾會這樣）・點這裡重新載入';
  n.onclick = () => location.reload(); document.body.appendChild(n);
});
canvas.addEventListener('webglcontextrestored', () => { const n = $('ctxLost'); if (n) n.remove(); });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = QUALITY.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.environment = makeEnvironment();
function makeEnvironment() {
  const generator = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
  const target = generator.fromScene(room, 0.04);
  room.dispose(); generator.dispose();
  return target.texture;
}
scene.environmentIntensity = 0.55;
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 1.5, 26000);
// phones in portrait see a very narrow slice at 60°; open the lens up so roads and checkpoints stay in view
let baseFov = 60, fovKick = 0;   // fovKick: extra lens angle while boosting
const fitFov = () => { const a = innerWidth / innerHeight; camera.aspect = a; baseFov = a >= 1 ? 60 : Math.min(78, 60 + (1 - a) * 34); camera.fov = baseFov + fovKick; camera.updateProjectionMatrix(); };
fitFov();
camera.position.set(0, 600, 1200);
scene.fog = new THREE.Fog(0xcfd8e3, 1500, 9000);

const sky = new Sky(); sky.scale.setScalar(40000); scene.add(sky);
atmosphere(sky, U);
const sun = new THREE.Vector3();
const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x6b5a40, 1.1); scene.add(hemi);
const dir = new THREE.DirectionalLight(0xffe2b0, 2.4); dir.castShadow = QUALITY.shadows;
dir.shadow.mapSize.set(2048, 2048); Object.assign(dir.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 10, far: 3000 });
dir.shadow.bias = -0.0004; dir.shadow.normalBias = 0.6;
scene.add(dir, dir.target);
const stars = (() => {
  const g = new THREE.BufferGeometry(); const p = [];
  for (let i = 0; i < 2500; i++) { const a = Math.random() * Math.PI * 2, b = Math.random() * 0.45 + 0.05; p.push(Math.cos(a) * Math.cos(b) * 18000, Math.sin(b) * 18000, Math.sin(a) * Math.cos(b) * 18000); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const s = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 22, sizeAttenuation: true, transparent: true, opacity: 0, fog: false }));
  scene.add(s); return s;
})();

let composer = null, bloom = null;
if (QUALITY.bloom) {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.6, 0.86);
  // one NaN pixel would be blurred into big black squares by the bloom mips: sanitize what enters it
  const hp = bloom.materialHighPassFilter;
  hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );',
    'vec4 texel = texture2D( tDiffuse, vUv ); texel = min( max( texel, vec4( 0.0 ) ), vec4( 64.0 ) );');
  hp.needsUpdate = true;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
}

// ---------------- state ----------------
const S = {
  D: null, year: 0, yearTarget: 0, tod: 0, todTarget: 0, timeMode: 0, // 0 golden, 1 night, 2 day
  mode: 'intro', // intro | drive | drone | tour | cutscene
  mission: 0, cpIndex: 0, finished: false,
  keys: {}, joy: { x: 0, y: 0 }, up: 0, down: 0, boost: false,
  jet: null,
  car: { x: 0, z: 0, h: 0, v: 0, steer: 0 },
  drone: { pos: new THREE.Vector3(), yaw: 0, pitch: -0.5 },
  cam: { yaw: 0, pitch: 0.195, dist: 10.5, drag: false, lx: 0, ly: 0, userYawT: 0 },
  money: 0, moneyTarget: 0,
  race: null, // 2033 外送王 run in progress
  bst: { lv: 0, t: 0, fx: 0, shake: 0, flash: 0, kick: 0 }, // boost stage, time in stage, effect level 0-1, shake, flash, nose kick
  shakeOff: new THREE.Vector3(),
};
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();

// ---------------- load ----------------
function setLoad(p, t) { $('loadBar').style.width = Math.round(Math.min(1, p) * 100) + '%'; if (t) $('loadText').textContent = t; }
async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(res.status + ' ' + url);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !total) return res.json();
  const reader = res.body.getReader(); const chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; setLoad(0.05 + 0.45 * Math.min(1, got / total), `下載臺北地圖 ${(got / 1e6).toFixed(1)} MB`); }
  const all = new Uint8Array(got); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(all));
}
const frame = () => new Promise(r => requestAnimationFrame(r));

// world containers
const world = new THREE.Group(); scene.add(world);
const airport = new THREE.Group(); world.add(airport);
const future = new THREE.Group(); world.add(future); future.visible = false;
let buildings, footprintGrid, roadGrid, waterRings = [], roadLines = [], trafficRoads = [];
let trees, treeData = [], towers, homes, towerData = [], homeData = [], aiTower, beacons = [];
let planes = [], taxi, car2026, labelsList = [], checkpointMesh, cpBeam, ferris, t101;
const hills = new THREE.Group();
let terrain, updateRoads, pavement, plainMap, tiledMap, lawns;
let minimapImgs = [null, null];
const R = {}; // runway frame

async function build() {
  setLoad(0.03, '下載臺北地圖…');
  const D = S.D = await fetchJSON('data/city.json');
  Object.assign(R, D.runway);
  const sc = D.scale;
  setLoad(0.5, '鋪設地面與河流…'); await frame();

  // ground
  const gTex = makeGroundTexture();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000, 100, 100), new THREE.MeshLambertMaterial({ color: 0xe2ddd2, map: gTex }));
  gTex.repeat.set(600, 600);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; world.add(ground);
  pavement = ground.material; plainMap = gTex;
  world.add(hills);
  addMountains();

  // green
  const greenCols = [0x86ad5c, 0x4f7f3d, 0x9cc46e, 0x7fb069];
  const gr = D.green.map(g => flatToPts(g.c, sc));
  const greenGeo = flatPolys(gr, 0.03, (c, k) => c.setHex(greenCols[D.green[k].k] || greenCols[0]).offsetHSL(0, 0, (Math.random() - 0.5) * 0.04));
  const greenMesh = new THREE.Mesh(greenGeo, new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
  lawns = greenMesh.material; greenMesh.receiveShadow = true; world.add(greenMesh);
  // scattered trees on wooded / park land
  const forestTrees = [];
  D.green.forEach((g, k) => {
    const r = gr[k]; const area = Math.abs(signedArea(r));
    const n = Math.min(400, Math.floor(area / (g.k === 1 ? 260 : 900)));
    let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (const p of r) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
    for (let i = 0, tries = 0; i < n && tries < n * 4; tries++) {
      const x = minx + Math.random() * (maxx - minx), z = minz + Math.random() * (maxz - minz);
      if (pointInRing(x, z, r)) { forestTrees.push([x, z, 5 + Math.random() * 8, g.k === 1 ? 1 : Math.random() < 0.5 ? 0 : 1]); i++; }
    }
  });

  // water
  waterRings = D.water.map(w => flatToPts(w, sc));
  _wet = waterRings.map(r => ({ r, minx: Math.min(...r.map(p => p[0])), maxx: Math.max(...r.map(p => p[0])), minz: Math.min(...r.map(p => p[1])), maxz: Math.max(...r.map(p => p[1])) }));
  const waterMesh = new THREE.Mesh(flatPolys(waterRings, 0.05, c => c.set(0xffffff)), waterMaterial());
  waterMesh.material.polygonOffset = true; waterMesh.material.polygonOffsetFactor = -1; waterMesh.material.polygonOffsetUnits = -4;
  waterMesh.renderOrder = -32; world.add(waterMesh);

  setLoad(0.58, '畫出大街小巷…'); await frame();
  // roads
  const RW = [22, 18, 16, 13, 10, 8, 8, 8, 7, 7, 7, 5, 5, 4];
  const RC = [0x2f3237, 0x33363b, 0x36393e, 0x3c3f44, 0x45484d, 0x33363b, 0x33363b, 0x36393e, 0x3c3f44, 0x55585c, 0x55585c, 0x6a6c6f, 0x8a8478, 0x6c6e71];
  const rl = ringsOf(D.roads.c, D.roads.o, sc);
  const ground_i = [], elev_i = [];
  rl.forEach((l, i) => (D.roads.e[i] ? elev_i : ground_i).push(i));
  roadLines = rl.map((l, i) => ({ pts: l, w: RW[D.roads.k[i]], k: D.roads.k[i], e: D.roads.e[i], n: D.roads.n[i] }));
  const roadMat = patchRoadMaterial(new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -12 }));
  // draw minor roads first so majors win
  const order = ground_i.slice().sort((a, b) => D.roads.k[b] - D.roads.k[a]);
  const rgeo = ribbons(order.map(i => rl[i]), (k) => 0.08 + (13 - D.roads.k[order[k]]) * 0.004, (k) => RW[D.roads.k[order[k]]], (c, k) => c.setHex(RC[D.roads.k[order[k]]]));
  const roadMesh = new THREE.Mesh(rgeo, roadMat); roadMesh.receiveShadow = true; world.add(roadMesh);
  // No atlas allocation for players who stay at street level.
  updateRoads = (alt, night) => {
    if (alt < 330) return;
    updateRoads = aerialRoads(world, roadMesh, order, roadLines, RC, D.bounds, LOW ? 1536 : 3072);
    updateRoads(alt,night);
  };
  // elevated expressways with pillars
  if (elev_i.length) {
    const eg = ribbons(elev_i.map(i => rl[i]), 11, (k) => RW[D.roads.k[elev_i[k]]], (c) => c.setHex(0x3a3d42));
    const em = new THREE.Mesh(eg, patchRoadMaterial(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    em.castShadow = true; em.receiveShadow = true; world.add(em);
    const side = ribbons(elev_i.map(i => rl[i]), 10.2, (k) => RW[D.roads.k[elev_i[k]]] + 1.2, (c) => c.setHex(0x9a9c9f));
    world.add(new THREE.Mesh(side, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    const pil = []; for (const i of elev_i) { const l = rl[i]; let acc = 0; for (let j = 1; j < l.length; j++) { const d = Math.hypot(l[j][0] - l[j - 1][0], l[j][1] - l[j - 1][1]); acc += d; if (acc > 45) { acc = 0; pil.push(l[j]); } } }
    const pm = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.4, 1.6, 10.5, 8).translate(0, 5.25, 0), new THREE.MeshLambertMaterial({ color: 0xa8a9ab }), pil.length);
    pil.forEach((p, i) => pm.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p[0], 0, p[1]))); pm.castShadow = true; world.add(pm);
  }
  // rail (elevated Wenhu line etc.)
  const railEl = D.rail.filter(r => r.e).map(r => flatToPts(r.c, sc));
  const railGr = D.rail.filter(r => !r.e).map(r => flatToPts(r.c, sc));
  if (railEl.length) {
    const g = ribbons(railEl, 9, () => 7, c => c.setHex(0xc9c6bd));
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })); m.castShadow = true; world.add(m);
    const pil = []; for (const l of railEl) { let acc = 0; for (let j = 1; j < l.length; j++) { acc += Math.hypot(l[j][0] - l[j - 1][0], l[j][1] - l[j - 1][1]); if (acc > 30) { acc = 0; pil.push(l[j]); } } }
    const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 9, 2).translate(0, 4.5, 0), new THREE.MeshLambertMaterial({ color: 0xbab7ae }), pil.length);
    pil.forEach((p, i) => pm.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p[0], 0, p[1]))); world.add(pm);
  }
  if (railGr.length) world.add(new THREE.Mesh(ribbons(railGr, 0.1, () => 6, c => c.setHex(0x6b5d50)), new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -14 })));

  setLoad(0.66, `蓋 ${D.buildings.h.length.toLocaleString()} 棟房子…`); await frame();
  buildings = buildBuildings(D, QUALITY.buildings);
  world.add(buildings.group);
  footprintGrid = makeGrid(buildings.footprints);
  roadGrid = makeRoadGrid(roadLines.filter(r => !r.e));

  setLoad(0.78, '布置松山機場…'); await frame();
  buildAirport(D);
  airport.traverse(o => { if (o.material) o.renderOrder = -16; });
  setLoad(0.84, '種下 110 公頃的樹…'); await frame();
  buildFuture(D);
  buildTrees(forestTrees);
  await frame();
  buildStreetTrees();
  buildSigns();
  setLoad(0.9, '放上地標與車流…'); await frame();
  buildLandmarks(D);
  buildTraffic();
  buildPlayer(D);
  buildGuides();
  buildBoostFx();
  buildLabels(D);
  await frame();
  minimapImgs[0] = drawMinimap(D, 0);
  await frame();
  minimapImgs[1] = drawMinimap(D, 1);
  applyStyle();
  S.ready = true;
  document.querySelector('.load').style.visibility = 'hidden';
  $('btnSprint').disabled = false;
  if (!$('boardView').hidden) $('bvRace').hidden = false;
  $('btnStart').disabled = false; $('btnTour').disabled = false; $('btnRace').disabled = false;
  if (/[?&]race\b/.test(location.search)) startRace();
  else {
    const mode = new URLSearchParams(location.search).get('sprint');
    if (mode === 'select') chooseSprint();
    else if (mode !== null) startSprint(mode === 'hard');
    else if (new URLSearchParams(location.search).get('year') === '2033') startGame(false,true);
  }
}

function makeGroundTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#c4beb1'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) { const v = 170 + Math.random() * 40 | 0; g.fillStyle = `rgba(${v},${v - 4},${v - 12},.35)`; g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}

function addMountains() {
  // Yangmingshan to the north, Neihu hills NE, Four Beasts SE, Guanyin far NW – stylised low-poly backdrop
  const m = new THREE.MeshLambertMaterial({ color: 0x5f7d55, flatShading: true });
  const far = new THREE.MeshLambertMaterial({ color: 0x6f8aa0, flatShading: true, fog: true });
  const add = (x, z, r, h, mat = m, seg = 9) => {
    const g = new THREE.ConeGeometry(r, h, seg, 3); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { if (p.getY(i) > -h / 2 + 1 && p.getY(i) < h / 2 - 1) { p.setX(i, p.getX(i) * (0.8 + Math.random() * 0.4)); p.setZ(i, p.getZ(i) * (0.8 + Math.random() * 0.4)); p.setY(i, p.getY(i) + (Math.random() - 0.5) * h * 0.12); } }
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat); mesh.position.set(x, h / 2 - 2, z); hills.add(mesh);
  };
  for (let i = 0; i < 14; i++) add(-6000 + i * 1100 + Math.random() * 500, -10500 - Math.random() * 3000, 2600 + Math.random() * 1400, 900 + Math.random() * 500, far);
  add(-2000, -12500, 4200, 1100, far, 12);   // 七星山 / 大屯山 silhouette
  [[4200, -3600, 900, 260], [5200, -3000, 700, 220], [3600, -4200, 800, 300], [6200, -2400, 900, 250], [-3200, -1600, 520, 120], [-2600, -2200, 600, 160],
   [3900, 4800, 700, 280], [4700, 4300, 650, 240], [5600, 5200, 900, 330]].forEach(([x, z, r, h]) => add(x, z, r, h));
  for (let i = 0; i < 12; i++) { const a = Math.PI * 0.15 + i * 0.13; add(Math.cos(a) * 13000 + 3000, Math.sin(a) * 9000 + 4000, 2200, 700 + Math.random() * 300, far); }
}

// ---------------- airport ----------------
function buildAirport(D) {
  const sc = D.scale;
  const ad = flatToPts(D.aerodrome, sc);
  const grass = new THREE.Mesh(flatPolys([ad], 0.035, c => c.setHex(0x8fae66)), new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3 }));
  grass.receiveShadow = true; airport.add(grass);
  const aprons = D.aero.apron.map(a => flatToPts(a, sc));
  if (aprons.length) { const m = new THREE.Mesh(flatPolys(aprons, 0.06, c => c.setHex(0xa9aaa6)), new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 })); m.receiveShadow = true; airport.add(m); }
  const tw = D.aero.taxiway.map(t => flatToPts(t.line, sc));
  if (tw.length) { const m = new THREE.Mesh(ribbons(tw, 0.07, k => D.aero.taxiway[k].w, c => c.setHex(0x55575a)), new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8 })); m.receiveShadow = true; airport.add(m); }
  // runway from the derived centre line (robust whether OSM mapped it as area or line)
  const rwLine = [[R.a[0], R.a[1]], [R.b[0], R.b[1]]];
  const rw = new THREE.Mesh(ribbons([rwLine], 0.08, () => R.w || 60, c => c.setHex(0x2c2e31)), patchRoadMaterial(new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -10 }), true));
  rw.receiveShadow = true; airport.add(rw);
  // runway threshold bars & approach lights
  const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(30, 0.2, 2.2), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }), 24);
  let bi = 0; const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -R.ang);
  for (const end of [-1, 1]) for (let i = 0; i < 12; i++) {
    const s = end * (R.L / 2 - 30), t = -26 + i * 4.7;
    const x = R.c[0] + s * R.u[0] + t * R.n[0], z = R.c[1] + s * R.u[1] + t * R.n[1];
    m4.compose(new THREE.Vector3(x, 0.12, z), q, new THREE.Vector3(1, 1, 1)); bars.setMatrixAt(bi++, m4);
  }
  airport.add(bars);
  const lightsGeo = new THREE.SphereGeometry(0.9, 6, 4);
  const lights = new THREE.InstancedMesh(lightsGeo, new THREE.MeshBasicMaterial({ color: 0xfff1a0 }), 140);
  let li = 0;
  for (let i = 0; i < 70 && li < 140; i++) for (const side of [-1, 1]) {
    const s = -R.L / 2 + (i / 69) * R.L, t = side * ((R.w || 60) / 2 + 2);
    m4.makeTranslation(R.c[0] + s * R.u[0] + t * R.n[0], 1, R.c[1] + s * R.u[1] + t * R.n[1]); lights.setMatrixAt(li++, m4);
  }
  airport.add(lights);
  // parked planes
  let stands = D.aero.stands.filter((_, i) => i % 2 === 0).slice(0, 18);
  if (stands.length < 4 && aprons.length) {
    stands = []; const a = aprons.slice().sort((p, q) => Math.abs(signedArea(q)) - Math.abs(signedArea(p)))[0];
    let cx = 0, cz = 0; a.forEach(p => { cx += p[0]; cz += p[1]; }); cx /= a.length; cz /= a.length;
    for (let i = -3; i <= 3; i++) stands.push([cx + R.u[0] * i * 70, cz + R.u[1] * i * 70]);
  }
  // Bake the plane parts once, then draw the whole apron as one instanced mesh.
  const base = makePlane(), parts = [];
  for (const mesh of base.children) {
    mesh.updateMatrix();
    const geom = mesh.geometry.clone().applyMatrix4(mesh.matrix);
    const colors = new Float32Array(geom.attributes.position.count * 3);
    for (let i=0; i<colors.length; i+=3) mesh.material.color.toArray(colors, i);
    geom.setAttribute('color',new THREE.BufferAttribute(colors,3));
    parts.push(geom);
  }
  const planeGeo = mergeGeometries(parts);
  const parked = new THREE.InstancedMesh(planeGeo,new THREE.MeshLambertMaterial({vertexColors:true}),stands.length);
  parked.castShadow = true; airport.add(parked);
  stands.forEach(([x, z, a], i) => {
    const p = new THREE.Object3D(); p.position.set(x, 3, z);
    p.rotation.y = a !== undefined ? -Math.atan2(Math.cos(a), Math.sin(a)) : -R.ang + Math.PI / 2 + (Math.random() - 0.5) * 0.3;
    p.scale.setScalar(0.95 + Math.random() * 0.15);
    p.updateMatrix(); parked.setMatrixAt(i, p.matrix);
  });
  // moving planes: one taking off, one landing
  for (let i = 0; i < 2; i++) { const p = new THREE.Mesh(planeGeo,new THREE.MeshLambertMaterial({vertexColors:true})); p.castShadow = true; p.userData.phase = i * 0.5; scene.add(p); planes.push(p); }
}

// ---------------- 2033 future content ----------------
function buildFuture(D) {
  const F = D.future;
  const plan = future.userData.plan = parkPlan(future,D);
  const {spine,paths,corridors} = plan;
  future.userData.corridors = corridors;
  // promenade lamps (glow at night)
  const lampPts = []; for (let i = 1; i < spine.length; i++) { const a = spine[i - 1], b = spine[i]; const d = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let s = 0; s < d; s += 40) lampPts.push([a[0] + (b[0] - a[0]) * s / d, a[1] + (b[1] - a[1]) * s / d]); }
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff0c8, emissive: 0xffd27a, emissiveIntensity: 0.2 });
  const lamps = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.3, 6, 6).translate(0, 3, 0), lampMat, lampPts.length * 2);
  let li = 0; for (const p of lampPts) for (const s of [-1, 1]) lamps.setMatrixAt(li++, new THREE.Matrix4().makeTranslation(p[0] + R.n[0] * s * 13, 0, p[1] + R.n[1] * s * 13));
  future.add(lamps); future.userData.lampMat = lampMat;

  // AI towers (instanced boxes with glass windows) and living cluster (warmer, green roofs)
  towerData = F.towers; homeData = F.homes;
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mkInst = (data, colors, glass) => {
    const mat = patchBuildingMaterial(glass ? new THREE.MeshStandardMaterial({ roughness: 0.18, metalness: 0.35 }) : new THREE.MeshLambertMaterial(), { instanced: true, glass });
    const geo = box.clone(); const aI = new Float32Array(data.length * 3);
    data.forEach((d, i) => { aI[i * 3] = Math.random(); aI[i * 3 + 1] = Math.random() * 10; });
    geo.setAttribute('aI', new THREE.InstancedBufferAttribute(aI, 3));
    const mesh = new THREE.InstancedMesh(geo, mat, data.length);
    const c = new THREE.Color();
    data.forEach((d, i) => { c.setHex(colors[d[5] % colors.length]); mesh.setColorAt(i, c); });
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    future.add(mesh); return mesh;
  };
  towers = mkInst(towerData, [0xb8d4e6, 0x9cc0d8, 0xcfe0ea, 0x8fb0c8], true);
  homes = mkInst(homeData, [0xf0e6d2, 0xe5d3b8, 0xdfe6dc, 0xf3efe6], false);
  // roof gardens on homes
  const roofG = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.6, 1).translate(0, 0.3, 0), new THREE.MeshLambertMaterial({ color: 0x5fae55 }), homeData.length);
  roofG.frustumCulled = false; future.add(roofG); future.userData.roofG = roofG;
  // golden crowns on towers
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0xffb300, emissiveIntensity: 0.6, metalness: 0.6, roughness: 0.3 });
  const crowns = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), crownMat, towerData.length);
  crowns.frustumCulled = false; future.add(crowns); future.userData.crowns = crowns; future.userData.crownMat = crownMat;

  // landmark AI tower: twisted stack + gold ring + light beam
  aiTower = new THREE.Group();
  const glass = new THREE.MeshStandardMaterial({ color: 0xa9cbe0, roughness: 0.12, metalness: 0.55, emissive: 0x0a2440, emissiveIntensity: 0.25 });
  for (let i = 0; i < 26; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(46 - i * 0.9, 11.2, 46 - i * 0.9), glass); s.position.y = i * 11.5 + 5.6; s.rotation.y = i * 0.06; s.castShadow = true; aiTower.add(s);
  }
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0xffc000, emissiveIntensity: 1.2, metalness: 0.8, roughness: 0.2 });
  for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(34 - i * 6, 1.4, 8, 60), ringMat); r.rotation.x = Math.PI / 2; r.position.y = 300 + i * 18; aiTower.add(r); }
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 3.5, 80, 8), ringMat); spire.position.y = 340; aiTower.add(spire);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(6, 18, 1400, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  beam.position.y = 1080; aiTower.add(beam); aiTower.userData.beam = beam; aiTower.userData.rings = aiTower.children.filter(c => c.geometry && c.geometry.type === 'TorusGeometry');
  aiTower.position.set(F.landmark[0], 0, F.landmark[1]); aiTower.rotation.y = -R.ang;
  future.add(aiTower);

  // XY stations
  const stMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x58d8ff, emissiveIntensity: 0.6 });
  F.stations.forEach(([x, z]) => { const s = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 9, 24), stMat); s.position.set(x, 4.5, z); future.add(s); });
  // park visitors and drones
  const ppl = visitors(360);
  const walks = (paths.length ? paths : [spine]).map(path => {
    const length = path.slice(1).reduce((sum,p,i) => sum+Math.hypot(p[0]-path[i][0],p[1]-path[i][1]),0);
    return {path,length};
  });
  ppl.userData.data = []; const pc = new THREE.Color();
  for (let i=0; i<ppl.count; i++) {
    const {path,length} = walks[i%walks.length];
    const speed = (Math.random()<.5 ? -1 : 1) * (.9+Math.random()*.8);
    const tint = pc.setHSL(Math.random(),.43,.62).clone();
    ppl.userData.data.push({path,s:Math.random(),v:speed/length,off:(Math.random()-.5)*3.6,tint});
  }
  future.add(ppl); future.userData.people = ppl;
  const drones = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 0.5, 2.4), new THREE.MeshStandardMaterial({ color: 0x222831, emissive: 0x58d8ff, emissiveIntensity: 0.8 }), 40);
  drones.frustumCulled = false; future.add(drones); future.userData.drones = drones;

  // collisions for new buildings
  future.userData.footprints = towerData.concat(homeData).map(d => rectFootprint(d));
}
function rectFootprint([x, z, w, d, height]) {
  const ca = Math.cos(R.ang), sa = Math.sin(R.ang);
  const r = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([a, b]) => [x + a * ca - b * sa, z + a * sa + b * ca]);
  return { r, kind: 'f', h:height+2.3, minx: Math.min(...r.map(p => p[0])), maxx: Math.max(...r.map(p => p[0])), minz: Math.min(...r.map(p => p[1])), maxz: Math.max(...r.map(p => p[1])) };
}

function buildTrees(forest) {
  const F = S.D.future;
  // Static trees first so 2026 skips the entire future park with three instance counts.
  const park = F.trees.filter(([x,z]) => !nearCorridor(x,z,15)).slice(0,QUALITY.trees);
  future.userData.parkTrees = park;
  const all = forest.slice(0, LOW ? 2500 : 6000).map(t => [...t, 0]).concat(park.map(t => [...t, 1]));
  treeData = all;
  const { trunk, crownA, crownB } = makeTreeGeometries();
  const tM = new THREE.MeshLambertMaterial({ color: 0x6b4a2e });
  const cM = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const nA = all.filter(t => t[3] !== 1).length, nB = all.length - nA;
  trees = {
    trunk: new THREE.InstancedMesh(trunk, tM, all.length),
    a: new THREE.InstancedMesh(crownA, cM, Math.max(1, nA)),
    b: new THREE.InstancedMesh(crownB, cM.clone(), Math.max(1, nB)),
  };
  trees.a.material.vertexColors = true;
  const c = new THREE.Color();
  let ia = 0, ib = 0;
  all.forEach((t, i) => {
    t.slot = t[3] === 1 ? ['b', ib++] : ['a', ia++];
    if (!t[4]) { trees.trunk.staticCount = i+1; trees.a.staticCount = ia; trees.b.staticCount = ib; }
    trees[t.slot[0]].setColorAt(t.slot[1], c.setHSL(0.26 + Math.random() * 0.08, 0.45 + Math.random() * 0.2, 0.28 + Math.random() * 0.12));
  });
  for (const k of ['trunk', 'a', 'b']) { trees[k].castShadow = true; trees[k].frustumCulled = false; world.add(trees[k]); }
  updateTrees(0);
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
function updateTrees(t) {
  const leaves = future.userData.leaves;
  const detailed = !!U.uReal.value && !!leaves;
  if (leaves) leaves.count = detailed && t > .25 ? leaves.instanceMatrix.count : 0;
  for (const mesh of Object.values(trees)) {
    mesh.count = t <= .25 || (detailed && mesh !== trees.trunk) ? mesh.staticCount || 0 : mesh.instanceMatrix.count;
  }
  treeData.forEach((d, i) => {
    if (!d[4] && trees.trunk.instanceMatrix.version > 0) return;
    const fut = d[4] === 1;
    const k = fut ? THREE.MathUtils.smoothstep(t, 0.25 + (i % 97) / 97 * 0.5, 0.5 + (i % 97) / 97 * 0.5) : 1;
    const sc = d[2] / 8 * Math.max(0.001, k);   // never 0: instanced normals are divided by the squared scale
    _p.set(d[0], fut ? 0.15 : 0.05, d[1]); _q.setFromAxisAngle(_s.set(0, 1, 0), i); _s.set(sc, sc, sc);
    _m.compose(_p, _q, _s);
    trees.trunk.setMatrixAt(i, _m); trees[d.slot[0]].setMatrixAt(d.slot[1], _m);
    if (detailed && fut) leaves.setMatrixAt(i-trees.trunk.staticCount, _m);
  });
  if (detailed) leaves.instanceMatrix.needsUpdate = true;
  trees.trunk.instanceMatrix.needsUpdate = trees.a.instanceMatrix.needsUpdate = trees.b.instanceMatrix.needsUpdate = true;
}

// ---------------- street trees ----------------
// 行道樹 on both sidewalks of every arterial road, kept off buildings, water and side streets (so each crossing
// gets its gap). That is tens of thousands of trees, so they sit in a grid and only those around the view are drawn.
const STREET = { cell: 200, radius: LOW ? 750 : 1150, cap: LOW ? 3500 : 8000 };
let street = null;
// open ground for street furniture: off every building (2026 and 2033), the water and 2033's park avenues
let _wet = null, _fut = null;
function openGround(x, z) {
  for (const f of footprintGrid.g.get(Math.floor(x / footprintGrid.cell) + ',' + Math.floor(z / footprintGrid.cell)) || []) {
    if (x > f.minx - 1.5 && x < f.maxx + 1.5 && z > f.minz - 1.5 && z < f.maxz + 1.5 && pointInRing(x, z, f.r)) return false;
  }
  if (!_fut) {   // one box around everything 2033 adds, so most of the city skips those checks
    _fut = { minx: Infinity, maxx: -Infinity, minz: Infinity, maxz: -Infinity };
    const grow = (x, z) => { _fut.minx = Math.min(_fut.minx, x - 15); _fut.maxx = Math.max(_fut.maxx, x + 15); _fut.minz = Math.min(_fut.minz, z - 15); _fut.maxz = Math.max(_fut.maxz, z + 15); };
    for (const f of future.userData.footprints || []) { grow(f.minx, f.minz); grow(f.maxx, f.maxz); }
    if (future.userData.corridors) for (const sg of corridorSegs()) { grow(...sg.a); grow(...sg.b); }
  }
  if (x > _fut.minx && x < _fut.maxx && z > _fut.minz && z < _fut.maxz) {
    for (const f of future.userData.footprints || []) { if (x > f.minx - 1.5 && x < f.maxx + 1.5 && z > f.minz - 1.5 && z < f.maxz + 1.5 && pointInRing(x, z, f.r)) return false; }
    for (const s of future.userData.corridors ? corridorSegs() : []) {
      const [ax, az] = s.a, dx = s.b[0] - ax, dz = s.b[1] - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < s.w / 2 + 2) return false;
    }
  }

  return !_wet.some(w => x > w.minx && x < w.maxx && z > w.minz && z < w.maxz && pointInRing(x, z, w.r));
}
// Position street lights on a subset of the same safe verges as the trees.
// Both the pole and the luminous head share the street-tree patch's update cadence.
function streetLights() {
  const pole = new THREE.CylinderGeometry(.085,.145,8,6,1,true).translate(0,4,0);
  const arm = new THREE.BoxGeometry(.13,.15,3.3).translate(0,8,1.6);
  const post = new THREE.InstancedMesh(mergeGeometries([pole,arm]), new THREE.MeshLambertMaterial({color:0x485566}), 650);
  const lamp = new THREE.InstancedMesh(new THREE.BoxGeometry(.48,.2,1.45).translate(0,7.9,3.1),
    new THREE.MeshStandardMaterial({ color:0xffefc6, emissive:0xffbc68 }),650);
  post.frustumCulled = lamp.frustumCulled = false;
  world.add(post,lamp);
  return { post, lamp };
}

// Follow the centreline through the bends on 敦化北路 and around the terminal loop.
// These are control points on city.json's ground roads, expressed in map metres.
const approach = [[-213,1168],[-148.5,1021],[-132.5,986.5],[-92,898],[-92,852],[-83.5,841],
  [-51.5,821.5],[-36,817],[30,814.5],[76.5,813.5],[96.5,812],[111.5,802],[119,780],[116,722.5],[115,697],[104,688]];
let guides;
function buildGuides() {
  const shape = new THREE.Shape();
  shape.moveTo(-1.45,-.9); shape.lineTo(0,.1); shape.lineTo(1.45,-.9);
  shape.lineTo(1.45,-.16); shape.lineTo(0,.84); shape.lineTo(-1.45,-.16);
  const geometry = new THREE.ShapeGeometry(shape).rotateX(Math.PI/2);
  const mat = new THREE.MeshBasicMaterial({ color:0xffcc21, side:THREE.DoubleSide, transparent:true, opacity:.87, toneMapped:false, depthWrite:false });
  guides = new THREE.InstancedMesh(geometry,mat,64);
  const path = new THREE.CurvePath();
  for (let i=1; i<approach.length; i++) {
    path.add(new THREE.LineCurve(new THREE.Vector2(...approach[i-1]),new THREE.Vector2(...approach[i])));
  }
  let count=0;
  for (let d=18; d<path.getLength()-20; d+=16) {
    const p = path.getPoint(d/path.getLength()), dir = path.getPoint((d+2)/path.getLength()).sub(p);
    guides.setMatrixAt(count++,new THREE.Matrix4().makeRotationY(Math.atan2(dir.x,dir.y)).setPosition(p.x,.23,p.y));
  }
  guides.count=count;
  scene.add(guides);
}

function buildStreetTrees() {
  const gap = { 1: 14, 2: 13, 3: 16, 4: 21 };   // metres between trees: trunk, primary, secondary, tertiary roads
  const clear = (x, z) => !onRoad(x, z) && openGround(x, z);
  const grid = new Map();
  for (const r of roadLines) {
    const sp = gap[r.k]; if (!sp || r.e) continue;
    const off = r.w / 2 + 3.2;
    let next = sp / 2, walked = 0;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
      for (; next < walked + L; next += sp) {
        const f = (next - walked) / L, x = a[0] + dx * f, z = a[1] + dz * f;
        for (const s of [-off, off]) {
          const tx = x - dz / L * s, tz = z + dx / L * s;
          if (!clear(tx, tz)) continue;
          const k = Math.floor(tx / STREET.cell) + ',' + Math.floor(tz / STREET.cell);
          if (!grid.has(k)) grid.set(k, []);
          // x, z, size, turn, crown colour: mostly camphor / banyan greens, and about one in four a 台灣欒樹 in its autumn yellow or rust
          const rnd = Math.random();
          grid.get(k).push([tx, tz, 1 + Math.random() * 0.4, Math.random() * 6.28, rnd < 0.14 ? 3 : rnd < 0.24 ? 4 : Math.floor(Math.random() * 3), Math.atan2(x-tx,z-tz), Math.floor(next/sp)%3 === 1]);
        }
      }
      walked += L;
    }
  }
  const { trunk, crownA } = makeTreeGeometries();
  street = {
    grid, cx: Infinity, cz: Infinity, ...streetLights(),
    trunk: new THREE.InstancedMesh(trunk, new THREE.MeshLambertMaterial({ color: 0x5e4129 }), STREET.cap),
    crown: new THREE.InstancedMesh(crownA, new THREE.MeshLambertMaterial({ vertexColors: true }), STREET.cap),
    cols: [0x3f6f35, 0x4d7f3a, 0x5d8c42, 0xc9a332, 0xa8613a].map(c => new THREE.Color(c)),
  };
  street.crown.setColorAt(0, street.cols[0]);   // create the colour buffer before the first draw compiles the shader
  for (const m of [street.trunk, street.crown]) { m.count = 0; m.castShadow = true; m.frustumCulled = false; world.add(m); }
}
// ---------------- signs ----------------
// 「我反毒!!」 on T霸 (tall roadside boards that reach out over the kerb, readable from both directions) and on
// rooftop signs facing the main roads, spread around the delivery course so every run passes a few.
function buildSigns() {
  const tex = new THREE.TextureLoader().load(SIGN.src, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; });
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const faceMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const frameMat = new THREE.MeshLambertMaterial({ color: 0x4c5158 });
  const focus = [RACE.start, ...RACE.stops.map(st => st.at)];
  const dist = (x, z) => Math.min(...focus.map(p => Math.hypot(p[0] - x, p[1] - z)));
  const placed = [];
  const apart = (x, z, d) => placed.every(p => Math.hypot(p[0] - x, p[1] - z) > d);
  // a board: two faces back to back in a frame, its local +z facing along `yaw`
  const board = (w) => {
    const h = w * SIGN.aspect, g = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, h + 0.8, 0.6), frameMat); frame.castShadow = true; g.add(frame);
    for (const side of [1, -1]) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), faceMat);
      f.position.z = side * 0.32; if (side < 0) f.rotation.y = Math.PI; g.add(f);
    }
    return g;
  };

  // T霸: kerbside spots on trunk / primary / secondary roads, nearest the course first
  const W = 24, H = W * SIGN.aspect, cands = [];
  for (const r of roadLines) {
    if (r.e || r.k < 1 || r.k > 3) continue;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 30) continue;
      const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      for (const side of [-1, 1]) {
        const nx = -uz * side, nz = ux * side, off = r.w / 2 + 6;   // outward from the road
        const px = mx + nx * off, pz = mz + nz * off, d = dist(px, pz);
        if (d < 1600) cands.push({ px, pz, nx, nz, ux, uz, d });
      }
    }
  }
  cands.sort((p, q) => p.d - q.d);
  let nT = 0;
  for (const c of cands) {
    if (nT >= (LOW ? 5 : 8)) break;
    if (!apart(c.px, c.pz, 420) || onRoad(c.px, c.pz) || !openGround(c.px, c.pz)) continue;
    // the board runs from 14 m over the road to 10 m behind the pole: keep that outer part clear of buildings
    if (![4, 7, 10].every(k => openGround(c.px + c.nx * k, c.pz + c.nz * k))) continue;
    const t = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, 18, 10).translate(0, 9, 0), frameMat); pole.castShadow = true; t.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(W * 0.7, 0.8, 0.8).translate(0, 17.6, 0), frameMat); t.add(arm);
    const bd = board(W); bd.position.set(0, 18 + H / 2, 0); t.add(bd);
    // local x runs across the road (board edge to edge), local z along it (the faces look up and down the road)
    t.rotation.y = Math.atan2(c.ux, c.uz);
    const lx = Math.cos(t.rotation.y), lz = -Math.sin(t.rotation.y);   // where local +x points
    const shift = (c.nx * lx + c.nz * lz) * -2;                       // centre the board 2 m towards the road
    bd.position.x = shift; arm.position.x = shift;
    t.position.set(c.px, 0, c.pz); world.add(t);
    placed.push([c.px, c.pz, c.ux, c.uz, 'T']); nT++;
  }

  // rooftop signs: mid-rise buildings right on a main road, the board turned to face it
  const roofs = [];
  for (const f of buildings.footprints) {
    if (f.f === 1 || f.h < 14 || f.h > 75) continue;
    const bw = Math.min(f.maxx - f.minx, f.maxz - f.minz); if (bw < 16) continue;
    const cx = (f.minx + f.maxx) / 2, cz = (f.minz + f.maxz) / 2; if (!pointInRing(cx, cz, f.r)) continue;
    const d = dist(cx, cz); if (d > 1600) continue;
    roofs.push({ f, cx, cz, bw, d });
  }
  roofs.sort((p, q) => p.d - q.d);
  let nR = 0;
  for (const c of roofs) {
    if (nR >= (LOW ? 6 : 10)) break;
    if (!apart(c.cx, c.cz, 320)) continue;
    // nearest main-road point within 70 m
    let best = null, bd2 = 70;
    const cell = roadGrid.cell, gx = Math.floor(c.cx / cell), gz = Math.floor(c.cz / cell);
    for (let i = gx - 1; i <= gx + 1; i++) for (let j = gz - 1; j <= gz + 1; j++) for (const sg of roadGrid.g.get(i + ',' + j) || []) {
      if (sg.w < 10) continue;
      const [ax, az] = sg.a, dx = sg.b[0] - ax, dz = sg.b[1] - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((c.cx - ax) * dx + (c.cz - az) * dz) / l2));
      const qx = ax + dx * t, qz = az + dz * t, dd = Math.hypot(c.cx - qx, c.cz - qz);
      if (dd < bd2) { bd2 = dd; best = [qx, qz]; }
    }
    if (!best) continue;
    const w = THREE.MathUtils.clamp(c.bw * 0.85, 14, 22), h = w * SIGN.aspect;
    const g = new THREE.Group();
    const bd = board(w); bd.position.y = c.f.h + 2.2 + h / 2; g.add(bd);
    for (const sx of [-0.35, 0.35]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2.6, 0.5).translate(sx * w, c.f.h + 1.3, 0), frameMat); g.add(leg); }
    g.rotation.y = Math.atan2(best[0] - c.cx, best[1] - c.cz);
    g.position.set(c.cx, 0, c.cz); world.add(g);
    { const l = Math.hypot(best[0] - c.cx, best[1] - c.cz) || 1; placed.push([c.cx, c.cz, (best[0] - c.cx) / l, (best[1] - c.cz) / l, 'R', c.f.h]); } nR++;
  }
  S.signs = { tbars: nT, roofs: nR, spots: placed };
}
const _fw = new THREE.Vector3();
function updateStreetTrees() {
  if (!street) return;
  // centre the drawn patch a little ahead of the camera, and refill it whenever that centre moves 60 m
  camera.getWorldDirection(_fw);
  const h = Math.hypot(_fw.x, _fw.z), lead = h > 0.05 ? STREET.radius * 0.45 / h : 0;
  const cx = camera.position.x + _fw.x * lead, cz = camera.position.z + _fw.z * lead;
  const detail = U.uReal.value && camera.position.y < 200;
  if (street.detail === detail && Math.hypot(cx - street.cx, cz - street.cz) < 60) return;
  street.detail = detail;
  street.cx = cx; street.cz = cz;
  const C = STREET.cell, Rr = STREET.radius, cells = [];
  for (let gx = Math.floor((cx - Rr) / C); gx <= Math.floor((cx + Rr) / C); gx++) {
    for (let gz = Math.floor((cz - Rr) / C); gz <= Math.floor((cz + Rr) / C); gz++) {
      const list = street.grid.get(gx + ',' + gz); if (!list) continue;
      const d = Math.hypot((gx + 0.5) * C - cx, (gz + 0.5) * C - cz);
      if (d < Rr + C * 0.71) cells.push([d, list]);
    }
  }
  cells.sort((a, b) => a[0] - b[0]);   // nearest first, so the cap only ever drops the far edge
  let n = 0, lights = 0, leaves = 0, simple = 0;
  for (const [, list] of cells) {
    for (const t of list) {
      if (n >= STREET.cap) break;
      if (t[6] && lights < 650) {
        _m.makeRotationY(t[5]).setPosition(t[0] + Math.sin(t[5])*2,0,t[1] + Math.cos(t[5])*2);
        street.post.setMatrixAt(lights,_m); street.lamp.setMatrixAt(lights++,_m);
      }
      _m.compose(_p.set(t[0], 0.05, t[1]), _q.setFromAxisAngle(_s.set(0, 1, 0), t[3]), _s.set(t[2], t[2], t[2]));
      street.trunk.setMatrixAt(n, _m);
      const close = detail && leaves < street.leaves.instanceMatrix.count &&
        (t[0]-camera.position.x)**2 + (t[1]-camera.position.z)**2 < 240**2;
      const crown = close ? street.leaves : street.crown, idx = close ? leaves++ : simple++;
      if (close) street.shade.setMatrixAt(idx,_m);
      crown.setMatrixAt(idx, _m);
      crown.setColorAt(idx,street.cols[t[4]]);
      n++;
    }
  }
  street.post.count = street.lamp.count = lights;
  street.post.instanceMatrix.needsUpdate = street.lamp.instanceMatrix.needsUpdate = true;
  street.trunk.count = n;
  street.crown.count = simple;
  if (street.leaves) {
    street.shade.count = street.leaves.count = leaves;
    street.shade.instanceMatrix.needsUpdate = true;
    street.leaves.instanceMatrix.needsUpdate = street.leaves.instanceColor.needsUpdate = true;
  }
  street.trunk.instanceMatrix.needsUpdate = street.crown.instanceMatrix.needsUpdate = true;
  if (street.crown.instanceColor) street.crown.instanceColor.needsUpdate = true;
}
function updateFutureBuildings(t) {
  const ca = -R.ang;
  _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ca);
  const g = (i, n) => THREE.MathUtils.smoothstep(t, 0.3 + (i / n) * 0.35, 0.65 + (i / n) * 0.35);
  towerData.forEach((d, i) => {
    const k = g(i, towerData.length); const h = Math.max(0.01, d[4] * k);
    _m.compose(_p.set(d[0], 0, d[1]), _q, _s.set(d[2], h, d[3])); towers.setMatrixAt(i, _m);
    _m.compose(_p.set(d[0], h, d[1]), _q, _s.set(d[2] * 0.82, 2.2 * k + 0.01, d[3] * 0.82)); future.userData.crowns.setMatrixAt(i, _m);
  });
  homeData.forEach((d, i) => {
    const k = g(i, homeData.length); const h = Math.max(0.01, d[4] * k);
    _m.compose(_p.set(d[0], 0, d[1]), _q, _s.set(d[2], h, d[3])); homes.setMatrixAt(i, _m);
    _m.compose(_p.set(d[0], h, d[1]), _q, _s.set(d[2] * 0.92, Math.max(0.01, k), d[3] * 0.92)); future.userData.roofG.setMatrixAt(i, _m);
  });
  towers.instanceMatrix.needsUpdate = homes.instanceMatrix.needsUpdate = future.userData.crowns.instanceMatrix.needsUpdate = future.userData.roofG.instanceMatrix.needsUpdate = true;
  const tk = THREE.MathUtils.smoothstep(t, 0.4, 1);
  aiTower.scale.set(1, Math.max(0.001, tk), 1);
}

// ---------------- landmarks ----------------
function buildLandmarks(D) {
  const L = D.landmarks;
  t101 = makeTaipei101(); t101.position.set(L.taipei101[0], 0, L.taipei101[1]); world.add(t101);
  const gh = makeGrandHotel(); gh.position.set(L.grandHotel[0], 40, L.grandHotel[1]); gh.rotation.y = 0.15; world.add(gh);
  const hill = new THREE.Mesh(new THREE.ConeGeometry(260, 60, 10), new THREE.MeshLambertMaterial({ color: 0x55803f, flatShading: true })); hill.position.set(L.grandHotel[0], 10, L.grandHotel[1] + 30); world.add(hill);
  ferris = makeFerrisWheel(); ferris.position.set(L.miramar[0], 30, L.miramar[1]); ferris.rotation.y = 0.4; world.add(ferris);
  // billboards with the mayor's photo along the drive to the airport
  const tex = new THREE.TextureLoader().load(PHOTO.portrait, (t) => { t.colorSpace = THREE.SRGBColorSpace; drawBillboards(t.image); });
  function drawBillboards(img) {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 1024, 512); grd.addColorStop(0, '#0d1a33'); grd.addColorStop(1, '#3a2600'); g.fillStyle = grd; g.fillRect(0, 0, 1024, 512);
    const s = Math.max(400 / img.width, 512 / img.height); g.drawImage(img, 0, 0, img.width, img.height * 0.8, 0, 0, 400, 512 * 0.98);
    g.fillStyle = '#ffc83d'; g.font = '900 78px "Noto Sans TC", sans-serif'; g.fillText('AI黃金世紀', 430, 150);
    g.fillStyle = '#fff'; g.font = '900 64px "Noto Sans TC", sans-serif'; g.fillText('從臺北開始', 430, 240);
    g.font = '700 40px "Noto Sans TC", sans-serif'; g.fillStyle = '#ffe9a6'; g.fillText('臺北AI園區 300 公頃', 430, 330); g.fillText('中央公園 110 公頃', 430, 390);
    g.fillStyle = 'rgba(255,255,255,.6)'; g.font = '500 24px "Noto Sans TC", sans-serif'; g.fillText('非官方粉絲看板・照片 Wikimedia Commons', 430, 470);
    const t2 = new THREE.CanvasTexture(c); t2.colorSpace = THREE.SRGBColorSpace; t2.anisotropy = 4;
    billboardSpots().forEach(([x, z, yaw]) => {
      const b = new THREE.Group();
      const face = new THREE.Mesh(new THREE.PlaneGeometry(32, 16), new THREE.MeshBasicMaterial({ map: t2, side: THREE.DoubleSide, toneMapped: false }));
      face.position.y = 22; b.add(face);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.9, 22, 8).translate(0, 7, 0), new THREE.MeshLambertMaterial({ color: 0x777b80 })); b.add(pole);
      b.position.set(x, 0, z); b.rotation.y = yaw; world.add(b);
    });
  }
}
function billboardSpots() {
  // along the start road towards the terminal, plus one in the future park
  const out = [];
  const st = S.startPath || [];
  for (const f of [0.25, 0.6, 0.85]) {
    if (st.length < 2) break;
    const i = Math.floor(f * (st.length - 1)); const a = st[i], b = st[Math.min(st.length - 1, i + 1)];
    const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    out.push([a[0] + Math.cos(yaw) * 22, a[1] - Math.sin(yaw) * 22, yaw + Math.PI]);
  }
  return out;
}

// ---------------- traffic ----------------
let carsMesh, cabsMesh, carState = [];
function buildTraffic() {
  trafficRoads = roadLines.filter(r => r.k <= 4 && !r.e && r.pts.length >= 2).map(r => {
    const cum = [0]; for (let i = 1; i < r.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]));
    return { ...r, cum, len: cum[cum.length - 1] };
  }).filter(r => r.len > 120);
  const n = QUALITY.cars;
  carsMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.9, 1.1, 4.4).translate(0, 0.85, 0), new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.3 }), n);
  cabsMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.7, 0.6, 2.3).translate(0, 1.7, -0.2), new THREE.MeshStandardMaterial({ color: 0x1b2633, roughness: 0.1, metalness: 0.6 }), n);
  const c = new THREE.Color(); const palette = [0xffc400, 0xffc400, 0xffc400, 0xf4f4f4, 0x222222, 0x9aa3ad, 0xb3261e, 0x1f4e8c, 0xf4f4f4, 0x555c66];
  for (let i = 0; i < n; i++) {
    const road = trafficRoads[Math.floor(Math.random() * trafficRoads.length)];
    carState.push({ road, s: Math.random() * road.len, dirn: Math.random() < 0.5 ? 1 : -1, v: 9 + Math.random() * 7, lane: 0.25 + Math.random() * 0.2 });
    carsMesh.setColorAt(i, c.setHex(palette[i % palette.length]));
  }
  carsMesh.castShadow = true; carsMesh.frustumCulled = cabsMesh.frustumCulled = false;
  world.add(carsMesh, cabsMesh);
}
function roadPoint(r, s, out) {
  s = Math.max(0, Math.min(r.len - 0.01, s));
  let i = 1; while (i < r.cum.length - 1 && r.cum[i] < s) i++;
  const a = r.pts[i - 1], b = r.pts[i], f = (s - r.cum[i - 1]) / Math.max(0.01, r.cum[i] - r.cum[i - 1]);
  out.x = a[0] + (b[0] - a[0]) * f; out.z = a[1] + (b[1] - a[1]) * f; out.dx = b[0] - a[0]; out.dz = b[1] - a[1];
  const l = Math.hypot(out.dx, out.dz) || 1; out.dx /= l; out.dz /= l; return out;
}
const _rp = {};
function updateTraffic(dt) {
  const fut = S.year > 0.5;
  for (let i = 0; i < carState.length; i++) {
    const c = carState[i];
    c.s += c.v * c.dirn * dt;
    if (c.s > c.road.len || c.s < 0) { c.road = trafficRoads[Math.floor(Math.random() * trafficRoads.length)]; c.dirn = Math.random() < 0.5 ? 1 : -1; c.s = c.dirn > 0 ? 0 : c.road.len; }
    roadPoint(c.road, c.s, _rp);
    const dx = _rp.dx * c.dirn, dz = _rp.dz * c.dirn;
    const off = c.road.w * c.lane;
    const x = _rp.x - dz * off, z = _rp.z + dx * off;
    const yaw = Math.atan2(dx, dz);
    _q.setFromAxisAngle(_s.set(0, 1, 0), yaw);
    _m.compose(_p.set(x, 0.15, z), _q, _s.set(1, 1, 1));
    carsMesh.setMatrixAt(i, _m); cabsMesh.setMatrixAt(i, _m);
  }
  carsMesh.instanceMatrix.needsUpdate = cabsMesh.instanceMatrix.needsUpdate = true;
}

// ---------------- player ----------------
const START_DIST = 500;   // metres between the taxi's start and the terminal checkpoint
function buildPlayer(D) {
  taxi = makeTaxi(); scene.add(taxi);
  // start on 敦化北路 heading north to the terminal, else south of the airport
  const idx = D.roadNames.indexOf('敦化北路');
  let start = null, path = [];
  if (idx >= 0) {
    const segs = roadLines.filter(r => r.n === idx);
    const pts = segs.flatMap(r => r.pts);
    if (pts.length) {
      pts.sort((a, b) => b[1] - a[1]);           // southernmost first (z grows to the south)
      const southMost = pts[0]; const north = pts[pts.length - 1];
      // about half a kilometre short of the terminal on the road's axis, so 2033 is a short drive away
      const k = Math.min(1, START_DIST / Math.hypot(southMost[0] - north[0], southMost[1] - north[1]));
      const target = [north[0] + (southMost[0] - north[0]) * k, north[1] + (southMost[1] - north[1]) * k];
      // snap to the nearest real road vertex and face along the road towards the airport
      let bi = 0, bd2 = Infinity;
      pts.forEach((p, i) => { const d = (p[0] - target[0]) ** 2 + (p[1] - target[1]) ** 2; if (d < bd2) { bd2 = d; bi = i; } });
      start = pts[bi];
      // face along the start vertex's own polyline, in whichever direction runs north
      const seg = segs.find(r => r.pts.includes(start));
      let ahead = null;
      if (seg) {
        const P = seg.pts, j = P.indexOf(start);
        for (const st of [1, -1]) {
          let k = j + st;
          while (k >= 0 && k < P.length && Math.hypot(P[k][0] - start[0], P[k][1] - start[1]) < 30) k += st;
          k = Math.max(0, Math.min(P.length - 1, k));
          if (k !== j && (!ahead || P[k][1] < ahead[1])) ahead = P[k];
        }
        if (ahead && ahead[1] > start[1]) ahead = [2 * start[0] - ahead[0], 2 * start[1] - ahead[1]];   // only a southern neighbour: mirror it
      }
      if (!ahead) ahead = pts.slice(bi + 1).find(p => p[1] < start[1] - 60) || north;   // pts are sorted south -> north
      S.startHeading = Math.atan2(ahead[0] - start[0], ahead[1] - start[1]);
      path = pts.filter((p, i) => i % 3 === 0);
    }
  }
  if (!start) { const s = 0, t = 900; start = [R.c[0] + s * R.u[0] + t * R.n[0], R.c[1] + s * R.u[1] + t * R.n[1]]; }
  S.startPath = path.filter(p => p[1] <= start[1]);   // the stretch actually driven (billboards go here)
  S.car.x = start[0]; S.car.z = start[1]; S.car.h = S.startHeading ?? Math.PI; // facing north (-z) along the road
  S.start = start.slice();
  // terminal target: closest aerodrome-ish point near the end of 敦化北路, fallback south edge centre
  const ad = flatToPts(D.aerodrome, D.scale);
  let best = null, bd = Infinity;
  const ref = path.length ? path[path.length - 1] : [R.c[0] + R.n[0] * 300, R.c[1] + R.n[1] * 300];
  for (const p of ad) { const d = Math.hypot(p[0] - ref[0], p[1] - ref[1]); if (d < bd) { bd = d; best = p; } }
  S.terminal = path.length ? path[path.length - 1] : (best || ref);
  // checkpoint marker
  const cpMat = new THREE.MeshBasicMaterial({ color: 0xffcc00, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  checkpointMesh = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 6, 40, 1, true), cpMat); checkpointMesh.position.y = 3;
  cpBeam = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 400, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
  cpBeam.position.y = 200; checkpointMesh.add(cpBeam);
  scene.add(checkpointMesh); checkpointMesh.visible = false;
}

// ---------------- labels ----------------
function addLabel(text, x, y, z, cls = '', opts = {}) {
  const el = document.createElement('div'); el.className = 'lbl ' + cls; el.textContent = text; $('labels').appendChild(el);
  const pri = { cp: 5, zone: 4, metro: 3, small: 1 }[cls] ?? 2;
  const L = { el, pos: new THREE.Vector3(x, y, z), max: opts.max ?? 5000, min: opts.min ?? 0, when: opts.when ?? 'both', vis: false, pri };
  labelsList.push(L); return L;
}
function buildLabels(D) {
  const F = D.future, sc = D.scale;
  const cen = (flat) => { const p = flatToPts(flat, sc); let x = 0, z = 0; p.forEach(q => { x += q[0]; z += q[1]; }); return [x / p.length, z / p.length]; };
  const pc = cen(F.park), ac = cen(F.ai), lc = cen(F.live);
  S.zoneCentres = { park: pc, ai: [F.landmark[0], F.landmark[1]], live: lc, metro: F.stations[0], river: null, renewal: null };
  const pl = [R.c[0] - R.u[0] * R.L * 0.3 + R.n[0] * (R.tPark - 300), R.c[1] - R.u[1] * R.L * 0.3 + R.n[1] * (R.tPark - 300)];
  addLabel('🌳 110公頃 中央公園', pl[0], 50, pl[1], 'zone', { when: 'future', max: 9000 });
  addLabel('🤖 100公頃 AI產業聚落', F.landmark[0], 420, F.landmark[1], 'zone', { when: 'future', max: 12000 });
  addLabel('🏡 90公頃 國際永續生活聚落', lc[0], 110, lc[1], 'zone', { when: 'future', max: 9000 });
  addLabel('✈️ 松山機場（2026）', R.c[0], 80, R.c[1], 'zone', { when: 'past', max: 12000 });
  F.stations.forEach(([x, z], i) => addLabel(i === 0 ? 'Ⓜ XY軸捷運 松機站' : 'Ⓜ XY軸捷運', x, 30, z, 'metro', { when: 'future', max: 4000 }));
  F.corridors.forEach(c => addLabel(c.n, c.c[0] * 0.5 / sc * sc + c.c[2] * 0.5, 20, c.c[1] * 0.5 + c.c[3] * 0.5, 'small', { when: 'future', max: 3500 }));
  const L = D.landmarks;
  addLabel('台北101', L.taipei101[0], 560, L.taipei101[1], '', { max: 20000 });
  addLabel('圓山大飯店', L.grandHotel[0], 130, L.grandHotel[1], 'small', { max: 6000 });
  addLabel('美麗華摩天輪', L.miramar[0], 150, L.miramar[1], 'small', { max: 6000 });
  // direction beacons to the other tech parks (outside the map)
  const P = (lat, lon) => [(lon - D.origin[1]) * 111320 * Math.cos(D.origin[0] * Math.PI / 180), (D.origin[0] - lat) * 110574];
  [['⬆ 北士科・輝達', P(25.098, 121.523)], ['➡ 內湖科技園區', P(25.0805, 121.5745)], ['➡ 南港軟體園區', P(25.058, 121.600)]].forEach(([n, p]) => addLabel(n, p[0], 90, p[1], 'small', { max: 9000 }));
  // stations & neighbourhoods from OSM
  D.labels.filter(l => l.k === 'station').slice(0, 40).forEach(l => addLabel('Ⓜ ' + l.n.replace(/站$/, '') + '站', l.x, 22, l.z, 'small', { max: 1600 }));
  D.labels.filter(l => ['suburb', 'quarter'].includes(l.k)).slice(0, 20).forEach(l => addLabel(l.n, l.x, 60, l.z, 'small', { min: 600, max: 7000 }));
  // river point (north bank near 大直) and renewal point (west approach)
  const river = waterRings.length ? nearestWaterPoint(pc) : [pc[0], pc[1] - 400];
  S.zoneCentres.river = river;
  S.zoneCentres.renewal = [R.c[0] - R.u[0] * (R.L / 2 + 700), R.c[1] - R.u[1] * (R.L / 2 + 700)];
  S.cpLabel = addLabel('★ 檢查點', 0, 40, 0, 'cp', { max: 99999 }); S.cpLabel.hidden = true; S.cpLabel.vis = false;
}
function nearestWaterPoint(p) {
  let best = null, bd = Infinity;
  for (const r of waterRings) for (const q of r) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = q; } }
  if (!best) return [p[0], p[1] - 400];
  // step back onto land towards the park
  const dx = p[0] - best[0], dz = p[1] - best[1], l = Math.hypot(dx, dz) || 1;
  return [best[0] + dx / l * 40, best[1] + dz / l * 40];
}
function updateLabels() {
  const w = innerWidth, h = innerHeight, fut = S.year > 0.5;
  const cand = [];
  let edge = null;
  for (const L of labelsList) {
    if (L.hidden) { if (L.vis) { L.el.style.display = 'none'; L.vis = false; } continue; }
    if (L === S.cpLabel) {
      tmpV.copy(L.pos).project(camera);
      const x = (tmpV.x * 0.5 + 0.5) * w, y = (-tmpV.y * 0.5 + 0.5) * h;
      // only float it over the world inside the area the HUD panels leave free
      if (tmpV.z < 1 && x > Math.min(120,w*.29) && x < w - Math.min(120,w*.29) && y > h * 0.2 + 40 && y < h * 0.72) {
        if (L.el.classList.contains('edge')) { L.el.classList.remove('edge'); L.w = 0; }
        cand.push({ L, d: camera.position.distanceTo(L.pos), x, y });
      } else edge = L;
      continue;
    }
    const okWhen = L.when === 'both' || (L.when === 'future') === fut;
    const d = camera.position.distanceTo(L.pos);
    let ok = okWhen && d < L.max && d > L.min;
    if (S.mode === 'drive' && (d > 950 || L.pri < 2 || S.race || S.mission === 0)) ok = false;
    if (ok) {
      tmpV.copy(L.pos).project(camera);
      ok = tmpV.z < 1 && Math.abs(tmpV.x) < 1.05 && Math.abs(tmpV.y) < 1.05;
      if (ok) cand.push({ L, d, x: (tmpV.x * 0.5 + 0.5) * w, y: (-tmpV.y * 0.5 + 0.5) * h });
    }
    if (!ok && L.vis) { L.el.style.display = 'none'; L.vis = false; }
  }
  // most important first, then nearest; skip labels that would overlap one already placed
  cand.sort((a, b) => b.L.pri - a.L.pri || a.d - b.d);
  const placed = [];
  let shown = 0;
  if (edge) placed.push(pinToEdge(edge, w, h));
  for (const c of cand) {
    const L = c.L;
    if (!L.w) { L.el.style.display = 'block'; L.w = L.el.offsetWidth; L.h = L.el.offsetHeight; L.vis = true; }
    const sc = THREE.MathUtils.clamp(1400 / c.d, 0.6, 1.15);
    const bw = L.w * sc, bh = L.h * sc, x0 = c.x - bw / 2, y0 = c.y - bh - 8 * sc;
    const hit = (L !== S.cpLabel && (x0 < 2 || x0 + bw > w - 2 || y0 < 4)) || shown >= 22 || placed.some(r => x0 < r[2] + 6 && x0 + bw > r[0] - 6 && y0 < r[3] + 4 && y0 + bh > r[1] - 4);
    if (hit) { if (L.vis) { L.el.style.display = 'none'; L.vis = false; } continue; }
    placed.push([x0, y0, x0 + bw, y0 + bh]); shown++;
    L.el.style.transform = `translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px) translate(-50%,-100%) scale(${sc.toFixed(3)})`;
    if (!L.vis) { L.el.style.display = 'block'; L.vis = true; }
  }
}

// off-screen checkpoint: slide the marker along the screen edge in the target's direction, arrow pointing at it
function pinToEdge(L, w, h) {
  if (!L.el.classList.contains('edge')) { L.el.classList.add('edge'); L.w = 0; }
  if (!L.vis) { L.el.style.display = 'block'; L.vis = true; }
  if (!L.w) { L.w = L.el.offsetWidth; L.h = L.el.offsetHeight; }
  tmpV.copy(L.pos).applyMatrix4(camera.matrixWorldInverse);       // camera space: x right, y up, -z ahead
  let dx = tmpV.x, dy = -tmpV.y;
  if (tmpV.z > 0) dy = Math.max(dy, 0) + 0.2;                       // behind us: keep it on the lower edge
  const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
  const top = h * 0.2, bot = h * 0.72, cx = w / 2, cy = (top + bot) / 2;
  const hx = w / 2 - L.w / 2 - 10, hy = (bot - top) / 2;
  const t = Math.min(hx / Math.max(Math.abs(dx), 1e-3), hy / Math.max(Math.abs(dy), 1e-3));
  const x = cx + dx * t, y = cy + dy * t;
  L.el.style.setProperty('--a', Math.atan2(dy, dx).toFixed(3) + 'rad');
  L.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`;
  return [x - L.w / 2, y - L.h / 2, x + L.w / 2, y + L.h / 2];
}

// ---------------- collisions ----------------
function makeGrid(items, cell = 60) {
  const g = new Map();
  items.forEach((f, i) => {
    for (let x = Math.floor(f.minx / cell); x <= Math.floor(f.maxx / cell); x++)
      for (let z = Math.floor(f.minz / cell); z <= Math.floor(f.maxz / cell); z++) {
        const k = x + ',' + z; if (!g.has(k)) g.set(k, []); g.get(k).push(f);
      }
  });
  return { g, cell };
}
function makeRoadGrid(lines, cell = 60) {
  const g = new Map();
  lines.forEach(r => { for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i];
    const seg = { a, b, w: r.w };
    for (let x = Math.floor(Math.min(a[0], b[0]) / cell); x <= Math.floor(Math.max(a[0], b[0]) / cell); x++)
      for (let z = Math.floor(Math.min(a[1], b[1]) / cell); z <= Math.floor(Math.max(a[1], b[1]) / cell); z++) {
        const k = x + ',' + z; if (!g.has(k)) g.set(k, []); g.get(k).push(seg);
      }
  } });
  return { g, cell };
}
function onRoad(x, z) {
  const k = Math.floor(x / roadGrid.cell) + ',' + Math.floor(z / roadGrid.cell);
  const list = roadGrid.g.get(k) || [];
  const fut = S.year > 0.5;
  const segs = fut && future.userData.corridors ? list.concat(corridorSegs()) : list;
  for (const s of segs) {
    const [ax, az] = s.a, [bx, bz] = s.b; const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    if (Math.hypot(x - ax - dx * t, z - az - dz * t) < s.w / 2 + 2) return true;
  }
  return false;
}
let _corrSegs = null;
function corridorSegs() { if (!_corrSegs) { _corrSegs = []; future.userData.corridors.forEach(l => { for (let i = 1; i < l.length; i++) _corrSegs.push({ a: l[i - 1], b: l[i], w: 24 }); }); } return _corrSegs; }
function nearCorridor(x,z,margin) {
  return corridorSegs().some(({a,b}) => {
    const dx=b[0]-a[0], dz=b[1]-a[1];
    const u=THREE.MathUtils.clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz),0,1);
    return Math.hypot(x-a[0]-dx*u,z-a[1]-dz*u) < margin;
  });
}
// Exploration also needs vertical clearance over the landmark, stations and new ponds.
// Keep the competition's existing driveable area and scoring unchanged.
function flightClearance(x,z) {
  const [ax,az] = S.D.future.landmark;
  if ((x-ax)**2+(z-az)**2 < 29**2) return 382;
  const h = clearanceAt(x,z);
  if (h) return h;
  if (S.D.future.stations.some(([u,v])=>(x-u)**2+(z-v)**2 < 15**2)) return 11;
  if (future.userData.plan.lakes.some(r=>pointInRing(x,z,r)) && !nearCorridor(x,z,13.5)) return 1.5;
  return 0;
}
function blocked(x,z) { return clearanceAt(x,z) > 0; }
function clearanceAt(x,z) {
  let floor = 0;
  const fut = S.year > 0.5;
  const k = Math.floor(x / footprintGrid.cell) + ',' + Math.floor(z / footprintGrid.cell);
  for (const f of footprintGrid.g.get(k) || []) {
    if (fut && f.f === 1) continue;           // airport buildings are gone in 2033
    if (x < f.minx - 1 || x > f.maxx + 1 || z < f.minz - 1 || z > f.maxz + 1) continue;
    if (pointInRing(x, z, f.r)) {
      const growth = fut && f.f === 2 ? f.growth : 0;
      floor = Math.max(floor,f.h*(1+growth)+1);
    }
  }
  if (fut) for (const f of future.userData.footprints) {
    if (x > f.minx && x < f.maxx && z > f.minz && z < f.maxz && pointInRing(x,z,f.r)) floor = Math.max(floor,f.h+1);
  }
  if (floor) return floor;
  for (const w of _wet) { if (x >= w.minx && x <= w.maxx && z >= w.minz && z <= w.maxz && pointInRing(x, z, w.r)) return onRoad(x,z) ? 0 : 1.5; }
  return 0;
}

// ---------------- input ----------------
addEventListener('keydown', (e) => {
  if ($('chooseSprint').open || $('settings').open || $('sprintResult').open || e.target.tagName === 'INPUT') return;
  if (!$('help').hidden) { if (['Escape', 'KeyH'].includes(e.code)) $('helpOk').click(); return; }
  if (!$('boardView').hidden) { if (['Escape', 'Enter', 'KeyB'].includes(e.code)) { e.preventDefault(); closeBoardView(); } return; }
  if (!$('raceEnd').hidden) { initialsKey(e); return; }
  if (!$('legUp').hidden) { legUpKey(e); return; }
  if (S.mode === 'intro' || S.paused || S.race?.phase === 'done') return;
  if (e.code === 'Escape') { e.preventDefault(); if (!e.repeat) openSettings(); return; }
  if (e.code === 'Space' && (S.sprint?.hard || canFly(S))) { e.preventDefault(); if (!e.repeat) jump(); return; }
  if (e.code === 'Space' && e.target.matches('button:focus-visible')) return;
  S.keys[e.code] = true;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat || (S.sprint && !['KeyN','KeyH'].includes(e.code))) return;
  if (e.code === 'KeyG' && !S.race) startRace();
  if (e.code === 'KeyY') toggleYear();
  if (e.code === 'KeyF') toggleMode();
  if (e.code === 'KeyN') cycleTime();
  if (e.code === 'KeyT') startTour();
  if (e.code === 'KeyH') showHelp();
  if (e.code === 'KeyB') openBoardView();
  if (e.code === 'KeyR') resetCar();
});
addEventListener('keyup', (e) => { S.keys[e.code] = false; if (e.code === 'Space') releaseJet(); });
canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && e.target !== canvas) return; S.cam.drag = true; S.cam.lx = e.clientX; S.cam.ly = e.clientY; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!S.cam.drag) return;
  const dx = e.clientX - S.cam.lx, dy = e.clientY - S.cam.ly; S.cam.lx = e.clientX; S.cam.ly = e.clientY;
  if (S.mode === 'drone') { S.drone.yaw -= dx * 0.004; S.drone.pitch = THREE.MathUtils.clamp(S.drone.pitch - dy * 0.004, -1.45, 0.4); }
  else { S.cam.yaw -= dx * 0.006; S.cam.pitch = THREE.MathUtils.clamp(S.cam.pitch + dy * 0.004, 0.05, 1.3); S.cam.userYawT = 2.5; }
});
canvas.addEventListener('lostpointercapture', () => { S.cam.drag = false; });
canvas.addEventListener('wheel', (e) => { S.cam.dist = THREE.MathUtils.clamp(S.cam.dist * (1 + Math.sign(e.deltaY) * 0.1), 7, 90); if (S.mode === 'drone') S.drone.pos.y = THREE.MathUtils.clamp(S.drone.pos.y * (1 + Math.sign(e.deltaY) * 0.1), 8, 3000); }, { passive: true });
// joystick
(() => {
  const stick = $('stick'), knob = $('knob'); let id = null, cx = 0, cy = 0;
  stick.addEventListener('pointerdown', (e) => { id = e.pointerId; const r = stick.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; stick.setPointerCapture(id); move(e); });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
  const end = () => { id = null; S.joy.x = S.joy.y = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
  function move(e) { let dx = e.clientX - cx, dy = e.clientY - cy; const l = Math.hypot(dx, dy), m = 55; if (l > m) { dx *= m / l; dy *= m / l; } S.joy.x = dx / m; S.joy.y = -dy / m; knob.style.transform = `translate(${dx}px,${dy}px)`; }
  const hold = (el, key) => { el.addEventListener('pointerdown', () => S[key] = 1); for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, () => S[key] = 0); };
  hold($('tUp'), 'up'); hold($('tDown'), 'down'); hold($('tBoost'), 'boost');
})();

// Settings share the same pause path on touchscreen and keyboard.
const adapt = resolutionController();
const quality = $('quality'), calm = $('calm'), audioOn = $('audioOn');
quality.value = forceLow ? 'low' : readSetting('quality', 'auto');
if (!quality.value) quality.value = 'auto';
calm.checked = readSetting('calm', matchMedia('(prefers-reduced-motion: reduce)').matches);
audioOn.checked = readSetting('sound', false);
function setSound() {
  $('sound').setAttribute('aria-pressed', String(audioOn.checked));
  $('sound').querySelector('span').textContent = audioOn.checked ? '音效開' : '音效關';
}
setSound();
audioOn.onchange = () => {
  saveSetting('sound', audioOn.checked);
  setSound();
  if (audioOn.checked) { unlockAudio(); chime(523, 784); }
};
$('sound').onclick = () => { audioOn.checked = !audioOn.checked; audioOn.onchange(); };
calm.onchange = () => saveSetting('calm', calm.checked);

let dirty = true;
const styleSelect = $('visualStyle');
const styleParam = new URLSearchParams(location.search).get('style');
styleSelect.value = (styleParam || readSetting('visualStyle', 'classic')) === 'real' ? 'real' : 'classic';
function applyStyle() {
  const real = styleSelect.value === 'real';
  U.uReal.value = Number(real);
  $('menuStyle').setAttribute('aria-pressed',String(real));
  $('menuStyle').querySelector('span').textContent = real ? '擬真開' : '擬真關';
  $('menuStyle').setAttribute('aria-label',real ? '已選擬真，切換到經典風格' : '已選經典，切換到擬真風格');
  if (!street) return;
  if (real && !terrain) {
    terrain = mountainRange();
    world.add(terrain);
    tiledMap = pavers();
    const cap = LOW ? 140 : 420;
    const m = street.leaves = canopy(cap);
    street.shade = treeShade(cap);
    street.shade.frustumCulled = false;
    street.shade.count = 0;
    world.add(street.shade);
    m.setColorAt(0,street.cols[0]);
    m.castShadow = true;
    m.frustumCulled = false;
    m.count = 0;
    world.add(m);
    const park = future.userData.parkTrees;
    future.userData.plan.detail(park,tiledMap);
    const top = new THREE.PlaneGeometry(4,4).rotateX(-Math.PI/2).translate(0,4.2,0);
    const leaves = future.userData.leaves = new THREE.InstancedMesh(
      mergeGeometries([m.geometry,top]),m.material,park.length);
    const colours = [0x587931,0x355f44,0x4c753e,0x7b8c49,0x698043].map(hex=>new THREE.Color(hex));
    park.forEach((_,i)=>leaves.setColorAt(i,colours[i%colours.length]));
    leaves.castShadow = true; leaves.frustumCulled = false;
    future.add(leaves);
  }
  updateTrees(S.year);
  const crown = future.userData.crownMat;
  crown.color.set(real ? 0x849197 : 0xffd34d);
  crown.emissive.set(real ? 0x222019 : 0xffb300);
  future.userData.roofG.material.color.set(real ? 0x496a37 : 0x5fae55);
  towers.material.roughness = real ? .32 : .18;
  towers.material.metalness = real ? .48 : .35;
  hills.visible = !real;
  if (terrain) terrain.visible = real;
  pavement.map = real ? tiledMap : plainMap;
  pavement.color.set(real ? 0xccd2d6 : 0xe2ddd2);
  lawns.color.set(real ? 0x9bb0bf : 0xffffff);
  street.cx = Infinity;
  dirty = true;
}
applyStyle();
$('menuStyle').onclick = () => {
  styleSelect.value = styleSelect.value === 'real' ? 'classic' : 'real';
  styleSelect.onchange();
};
styleSelect.onchange = () => {
  saveSetting('visualStyle', styleSelect.value);
  if (styleParam) {
    const url = new URL(location.href);
    url.searchParams.delete('style');
    history.replaceState(null,'',url);
  }
  applyStyle();
};
function fitRenderer(scale) {
  const low = quality.value === 'low', high = quality.value === 'high';
  const cap = low ? 1 : high ? 2 : QUALITY.pixelRatio;
  const ratio = Math.min(devicePixelRatio, cap, Math.sqrt((high ? 4200000 : low ? 900000 : 2600000) / (innerWidth * innerHeight))) * scale;
  if (renderer.getPixelRatio() !== ratio) {
    renderer.setPixelRatio(ratio);
    if (composer) composer.setPixelRatio(ratio);
  }
  dirty = true;
}
function applyQuality() {
  dir.castShadow = renderer.shadowMap.enabled = quality.value === 'high' || (quality.value === 'auto' && QUALITY.shadows);
  fitRenderer(adapt(0, true));
}
applyQuality();
quality.onchange = () => { saveSetting('quality', quality.value); applyQuality(); };

function clearInput() {
  releaseJet();
  S.keys = {}; S.up = S.down = S.joy.x = S.joy.y = 0;
  S.boost = S.cam.drag = false;
  if (S.sprint) S.sprint.jump = false;
  $('knob').style.transform = '';
}
function openSettings() {
  if (S.paused || $('settings').open || S.race?.phase === 'done') return;
  clearInput();
  S.paused = true;
  $('recover').hidden = S.mode !== 'drive' || !!S.race || !!S.sprint;
  $('backMenu').hidden = S.mode === 'intro';
  $('settings').showModal();
}
$('recover').onclick = () => { resetCar(); $('settings').close(); };
$('settings').onclose = () => { S.paused = false; clearInput(); };
$('options').onclick = $('tbOptions').onclick = openSettings;
$('menuRank').onclick = () => openBoardView();
addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && S.ready && S.mode !== 'intro' && !S.paused) openSettings();
});

// ---------------- UI wiring ----------------
// Shared line icons keep the touch controls legible when text labels collapse.
const icons = {
  flag: 'M5 22V3Q9 1 13 3T21 3V14Q17 16 13 14T5 14M5 8Q9 6 13 8T21 8M13 3V14',
  trophy: 'M6 3H18V8Q18 15 12 15T6 8ZM6 5H2Q2 11 7 11M18 5H22Q22 11 17 11M12 15V20M7 21H17',
  year: 'M3 11a9 9 0 1 1 2 7M3 5V11H9M12 7V12L16 14',
  drone: 'M7 7 17 17M17 7 7 17M5 9a4 4 0 1 1 4-4M15 5a4 4 0 1 1 4 4M19 15a4 4 0 1 1-4 4M9 19a4 4 0 1 1-4-4',
  car: 'M4 10 6 5H18L20 10M3 18V21M21 18V21M2 11H22V18H2ZM6 14H8M16 14H18',
  moon: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
  sun: 'M7 12A5 5 0 1 0 17 12 5 5 0 1 0 7 12M12 1V4M12 20V23M1 12H4M20 12H23M4 4 6 6M18 18 20 20M4 20 6 18M18 6 20 4',
  dusk: 'M2 17H22M5 21H19M6 15A6 6 0 0 1 18 15M12 2V6M4 6 6 8M20 6 18 8',
  tour: 'M3 12A9 9 0 1 0 21 12 9 9 0 1 0 3 12M10 8 16 12 10 16Z',
  help: 'M3 12A9 9 0 1 0 21 12 9 9 0 1 0 3 12M9 9C9 5 16 5 15 10Q15 11 12 13V14M12 17V17.2',
  settings: 'M3 6H8M12 6H21M3 17H13M17 17H21M7.5 6A2.5 2.5 0 1 0 12.5 6 2.5 2.5 0 1 0 7.5 6M12.5 17A2.5 2.5 0 1 0 17.5 17 2.5 2.5 0 1 0 12.5 17',
  close: 'M5 5 19 19M5 19 19 5',
};
function toolIcon(id, icon, label) {
  const button = $(id);
  button.querySelector('path').setAttribute('d', icons[icon]);
  if (label) button.querySelector('b').textContent = label;
  button.setAttribute('aria-label', label || button.title);
}
for (const button of document.querySelectorAll('.tb')) toolIcon(button.id,button.dataset.icon);


$('btnStart').onclick = () => startGame(false);
$('btnTour').onclick = () => startGame(true);
$('btnRace').onclick = () => startRace();
$('tbRace').onclick = () => (S.race ? leaveRace() : startRace());
$('tbYear').onclick = () => toggleYear();
$('tbMode').onclick = () => toggleMode();
$('tbTime').onclick = () => cycleTime();
$('tbTour').onclick = () => startTour();
$('tbHelp').onclick = () => showHelp();
$('helpOk').onclick = () => { $('help').hidden = true; S.paused = false; clearInput(); };
$('cardOk').onclick = () => closeCard();
$('fFree').onclick = () => { $('finale').hidden = true; S.paused = false; setMission(2); };
function showHelp() { clearInput(); S.paused = true; $('help').hidden = false; $('helpOk').focus({ preventScroll:true }); }

function startGame(tour,park = false) {
  if (audioOn.checked) unlockAudio();
  $('intro').hidden = true; $('hud').hidden = false; if (isTouch) $('touch').hidden = false;
  S.mode = 'drive';
  setTime(0);
  if (park) { enterPark(); return; }
  if (blocked(S.car.x, S.car.z)) resetCar();
  const c = S.car; camera.position.set(c.x - Math.sin(c.h) * 60, 40, c.z - Math.cos(c.h) * 60); // swoop in from above
  setMission(0);
  if (tour) startTour(); else toast(isTouch ? '左手轉向，右手按 ↑ 前進，按住 ⚡ 加速' : 'WASD 或方向鍵開車　按住 Shift 加速', 3200);
}
function toast(t, ms = 3500) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => el.hidden = true, ms); }
function banner(a, b, ms = 3200) { const el = $('banner'); $('b1').textContent = a; $('b2').textContent = b || ''; el.hidden = false; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; clearTimeout(el._t); el._t = setTimeout(() => el.hidden = true, ms); }

function setMission(i) {
  S.mission = i; const M = MISSIONS[i];
  $('mTitle').textContent = M.title; $('mHint').textContent = M.hint;
  const prog = $('mProg'); prog.innerHTML = '';
  if (i === 1) for (let k = 0; k < CHECKPOINTS.length; k++) { const d = document.createElement('i'); if (k < S.cpIndex) d.className = 'on'; prog.appendChild(d); }
  updateCheckpoint();
}
function currentTarget() {
  if (S.sprint) return null;
  if (S.race) { const st = RACE.stops[S.race.stop]; return st ? { x: st.at[0], z: st.at[1], label: `${st.icon} ${st.to}` } : null; }
  if (S.mission === 0) return { x: S.terminal[0], z: S.terminal[1], label: '松山機場航廈' };
  if (S.mission === 1 && S.cpIndex < CHECKPOINTS.length) { const cp = CHECKPOINTS[S.cpIndex]; const p = S.zoneCentres[cp.key]; return { x: p[0], z: p[1], label: cp.label }; }
  return null;
}
function updateCheckpoint() {
  const t = currentTarget();
  checkpointMesh.visible = !!t;
  if (S.cpLabel) { S.cpLabel.hidden = !t; if (!t) { S.cpLabel.el.style.display = 'none'; S.cpLabel.vis = false; } }
  if (!t) return;
  checkpointMesh.position.set(t.x, 3, t.z);
  S.cpLabel.pos.set(t.x, 30, t.z); S.cpLabel.el.textContent = '★ ' + t.label; S.cpLabel.w = 0;
}
function checkMission() {
  if (S.race) return;   // deliveries are checked by updateRace
  const t = currentTarget(); if (!t) return;
  const px = S.mode === 'drone' ? S.drone.pos.x : S.car.x, pz = S.mode === 'drone' ? S.drone.pos.z : S.car.z;
  const r = S.mode === 'drone' ? 90 : 30;
  if (Math.hypot(px - t.x, pz - t.z) > r) return;
  if (S.mission === 0) { checkpointMesh.visible = false; transformCutscene(); }
  else if (S.mission === 1) {
    const cp = CHECKPOINTS[S.cpIndex];
    S.cpIndex++;
    openCard(cp);
  }
}
function openCard(cp) {
  chime(523,659,784); clearInput();
  S.paused = true;
  $('cardKicker').textContent = `檢查點 ${S.cpIndex} / ${CHECKPOINTS.length}`;
  $('cardBig').textContent = cp.big; $('cardTitle').textContent = cp.title; $('cardText').innerHTML = cp.body;
  const wrap = $('cardPhotoWrap'), card = $('card').querySelector('.card');
  if (cp.photo) { $('cardPhoto').src = PHOTO[cp.photo]; $('cardPhoto').alt = '臺北市長蔣萬安'; $('cardCredit').innerHTML = PHOTO_CREDIT[cp.photo] || ''; wrap.classList.remove('none'); card.classList.remove('nophoto'); }
  else { wrap.classList.add('none'); card.classList.add('nophoto'); }
  $('card').hidden = false; $('cardOk').focus({ preventScroll:true });
}
function closeCard() {
  $('card').hidden = true; S.paused = false;
  if (S.mission === 1) {
    if (S.cpIndex >= CHECKPOINTS.length) { finale(); return; }
    setMission(1); banner('通過！', `下一站：${CHECKPOINTS[S.cpIndex].label}`, 2200);
  }
}
function finale() {
  S.finished = true;
  banner('任務完成！', 'AI黃金世紀，從臺北開始', 3000);
  setTimeout(() => {
    $('fTitle').textContent = FINALE.title; $('fSub').textContent = FINALE.sub; $('fBody').textContent = FINALE.body; $('fNote').textContent = FINALE.note;
    if (!S.race && S.mode !== 'intro') { S.paused = true; $('finale').hidden = false; }
  }, 2600);
  setMission(2);
}

// year / time / mode
function toggleYear() { if (raceLock()) return; setYear(S.yearTarget > 0.5 ? 0 : 1); }
function setYear(y) {
  endJet(true);
  S.yearTarget = y; future.visible = true;
  if (y && S.mission === 0) setMission(1);
  else if (!y && S.mission === 1) setMission(0);
  banner(y ? '2033' : '2026', y ? '松山機場 → 臺北AI園區' : '回到現在：松山機場', 2200);
}
function cycleTime() { setTime((S.timeMode + 1) % 3); }
function setTime(m) {
  S.timeMode = m; S.todTarget = m === 1 ? 1 : 0;
  toolIcon('tbTime', ['moon','sun','dusk'][m], ['夜晚','白天','黃昏'][m]);
}
function toggleMode() {
  if (raceLock()) return;
  endJet(true);
  if (S.mode === 'tour') endTour();
  if (S.mode === 'drive') {
    S.mode = 'drone'; S.drone.pos.set(S.car.x - Math.sin(S.car.h) * 45, 180, S.car.z - Math.cos(S.car.h) * 45); S.drone.yaw = S.car.h + Math.PI; S.drone.pitch = -0.7;
    S.blend = 0; S.blendFrom = camera.position.clone(); S.blendQ = camera.quaternion.clone();
    toolIcon('tbMode', 'car', '開車'); toast('空拍模式：WASD 移動、E/Q 升降、拖曳轉視角');
  } else {
    S.mode = 'drive'; toolIcon('tbMode', 'drone', '空拍'); S.look = null;
    if (blocked(S.car.x, S.car.z)) resetCar();
  }
}
function resetCar() {
  if (S.race || S.sprint) return;   // no teleports mid-race
  endJet(true);
  // put the car on the nearest major-road point that is not inside a building
  let best = null, bd = Infinity;
  for (const r of trafficRoads) for (const p of r.pts) { const d = Math.hypot(p[0] - S.car.x, p[1] - S.car.z); if (d < bd && !blocked(p[0], p[1])) { bd = d; best = p; } }
  if (best) { S.car.x = best[0]; S.car.z = best[1]; S.car.v = 0; }
}

// ---------------- cutscene: 2026 -> 2033 ----------------
function transformCutscene() {
  endJet(true);
  S.mode = 'cutscene'; S.cs = { t: 0 };
  $('mTitle').textContent = '時光機啟動'; $('mHint').textContent = '2026 → 2033：松山機場遷移，臺北AI園區誕生';
  banner('如果松山機場遷移……', '', 2600);
}
function updateCutscene(dt) {
  const cs = S.cs; cs.t += dt;
  const ang = cs.t * 0.12 + 0.6;
  const rad = 2600 - Math.min(cs.t, 10) * 60, hgt = 1300 - Math.min(cs.t, 10) * 40;
  camera.position.set(R.c[0] + Math.cos(ang) * rad, hgt, R.c[1] + Math.sin(ang) * rad);
  camera.lookAt(R.c[0], 0, R.c[1]);
  if (cs.t > 2.5 && S.yearTarget < 1) { S.yearTarget = 1; future.visible = true; banner('2033', '300 公頃 臺北AI園區', 3000); }
  if (cs.t > 13) {
    enterPark();
  }
}
function enterPark() {
  S.mode = 'drive'; S.cpIndex = 0; S.look = null;
  S.year = S.yearTarget = 1; S._futInit = false;
  // Face north along the middle cross-river boulevard, with a clear launch path.
  const [[x,z],[bx,bz]] = future.userData.corridors[1];
  const startZ = 230;
  Object.assign(S.car,{x:x+(bx-x)*(startZ-z)/(bz-z),z:startZ,h:Math.atan2(x-bx,z-bz),v:0,steer:0});
  if (blocked(S.car.x,S.car.z)) resetCar();
  S.cam.yaw = S.cam.userYawT = 0;
  camera.position.set(S.car.x,14,S.car.z+34);
  toolIcon('tbMode','drone','空拍');
  setMission(1);
  clearInput();
}

// ---------------- tour ----------------
function startTour() {
  if (!S.D || raceLock()) return;
  if (S.mode === 'tour') { endTour(); return; }
  if (S.mode !== 'tour') { S.prevMode = S.mode; S.prevYear = S.yearTarget; }
  endJet(true);
  S.mode = 'tour'; S.tour = { t: 0 };
  toolIcon('tbTour','close','結束導覽');
  S.yearTarget = 0; $('caption').hidden = false; toast('再按一次「導覽」即可離開', 2500);
}
function endTour() {
  toolIcon('tbTour','tour','導覽');
  S.mode = S.prevMode && S.prevMode !== 'tour' && S.prevMode !== 'cutscene' && S.prevMode !== 'intro' ? S.prevMode : 'drive';
  if (S.mission === 0 && S.prevYear !== undefined) S.yearTarget = S.prevYear;
  $('caption').hidden = true;
}
function updateTour(dt) {
  const T = S.tour; T.t += dt;
  const t = T.t;
  let cap = TOUR[0].cap; for (const k of TOUR) if (t >= k.t) cap = k.cap; $('caption').textContent = cap;
  if (t > 9 && S.yearTarget < 1) { S.yearTarget = 1; future.visible = true; }
  const zc = S.zoneCentres;
  const keys = [
    [0, [R.c[0] - 2600, 1500, R.c[1] + 1900], [R.c[0], 0, R.c[1]]],
    [9, [R.c[0] + 1800, 1100, R.c[1] + 2200], [R.c[0], 0, R.c[1]]],
    [16, [zc.park[0] - 900, 380, zc.park[1] + 300], [zc.park[0], 0, zc.park[1]]],
    [24, [zc.ai[0] + 500, 260, zc.ai[1] + 520], [zc.ai[0], 150, zc.ai[1]]],
    [32, [zc.live[0] + 600, 220, zc.live[1] + 450], [zc.live[0], 30, zc.live[1]]],
    [40, [R.c[0], 2600, R.c[1] + 2400], [R.c[0], 0, R.c[1] - 600]],
    [48, [R.c[0] - 1600, 900, R.c[1] + 1400], [zc.ai[0], 200, zc.ai[1]]],
    [58, [R.c[0] - 1600, 900, R.c[1] + 1400], [zc.ai[0], 200, zc.ai[1]]],
  ];
  let i = 0; while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1]; const f = THREE.MathUtils.smootherstep(t, a[0], b[0]);
  camera.position.set(...a[1].map((v, k) => v + (b[1][k] - v) * f));
  tmpV.set(...a[2].map((v, k) => v + (b[2][k] - v) * f)); camera.lookAt(tmpV);
  if (t > 60) { endTour(); banner('導覽結束', '換你親自開車探索吧！', 2500); }
}

// ---------------- boost: hold Shift / ⚡ to climb three stages ----------------
// Ⅰ 加速 → Ⅱ 衝刺 → Ⅲ 極速. A stage opens once the button has been held long enough and the taxi is close to the
// current top speed. Each one widens the lens, adds manga speed lines, wind streaks and exhaust flames;
// reaching Ⅲ breaks the "sound barrier" with a flash and a shock ring.
// The map is real Taipei in metres, but the taxi is a toy at 1:6: the speedometer shows the world speed ÷ 6, so
// the city never reads more than 100 km/h while an order still takes only a few seconds. Distances in the
// result are the real ones on the map (× 1).
const SPEED_SCALE = 6;
const kmh = (v) => Math.round(Math.abs(v) * 3.6 / SPEED_SCALE);   // world m/s -> speedometer km/h
const BOOST = {
  kmh: [50, 70, 85, 100],  // speedometer top speed per stage
  max: [50, 70, 85, 100].map(k => k * SPEED_SCALE / 3.6),   // the same in world m/s (83 / 117 / 142 / 167; the leaderboard allows 172)
  acc: [36, 52, 64, 75],   // throttle acceleration per stage, world m/s²
  hold: [0, 0.6, 0.8],     // seconds in a stage before the next can open
  word: ['', '加速！', '衝刺！！', '極速！！！'],
  tag: ['BOOST', 'BOOST Ⅰ', 'BOOST Ⅱ', 'BOOST MAX'],
  col: [0xffffff, 0xffa53d, 0x46c8ff, 0xc56bff],
};
const fx = { streaks: null, sd: [], flames: [], ring: null, ringT: 0, cv: $('fx'), g: null, w: 0, h: 0, on: false, meter: '' };
const _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3(), _bp = new THREE.Vector3();
const glow = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
function buildBoostFx() {
  taxi.rotation.order = 'YXZ';   // so the nose kick pitches about the taxi's own axis
  // wind streaks: thin bright sticks rushing past the sides and over the roof
  const N = 40;
  fx.streaks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 0.04, 1), glow(0xeaf6ff, 0), N);
  fx.streaks.frustumCulled = false; fx.streaks.visible = false;
  fx.sd = Array.from({ length: N }, () => streakSpawn({}, true));
  taxi.add(fx.streaks);
  // twin exhaust flames: a cone in the stage colour around a white core, pointing backwards
  const cone = (r) => new THREE.ConeGeometry(r, 1, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
  for (const x of [-0.45, 0.45]) {
    const outer = new THREE.Mesh(cone(0.17), glow(0xffa53d, 0.85)), core = new THREE.Mesh(cone(0.075), glow(0xffffff, 0.95));
    outer.position.set(x, 0.42, -2.27); core.position.copy(outer.position);
    outer.visible = core.visible = false; taxi.add(outer, core); fx.flames.push([outer, core]);
  }
  // shock ring for stage Ⅲ
  fx.ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 56), glow(0xffffff, 0)); fx.ring.visible = false; scene.add(fx.ring);
}
function streakSpawn(s, anywhere) {
  const r = Math.random();
  if (r < 0.8) { s.x = (r < 0.4 ? -1 : 1) * (1.05 + Math.random() * 0.75); s.y = 0.35 + Math.random() * 1.65; }
  else { s.x = (Math.random() - 0.5) * 1.6; s.y = 1.95 + Math.random() * 0.6; }   // over the roof
  s.z = anywhere ? -9 + Math.random() * 13 : 2.5 + Math.random() * 3;
  s.len = 0.5 + Math.random() * 1.1;
  return s;
}
function boostUp(n) {
  chime(320 + n * 100, 475 + n * 100);
  const B = S.bst; B.lv = n; B.t = 0; B.kick = 1;
  B.shake = Math.max(B.shake, [0, 0.25, 0.55, 1][n]);
  if (n === 3 && !calm.checked) {
    B.flash = 1; fx.ringT = 0.7; fx.ring.visible = true;
    fx.ring.rotation.set(0, S.car.h, 0);
  }
  if (S.sprint || calm.checked) return;
  const el = $('boostPop');
  el.className = 'lv' + n; el.querySelector('b').textContent = BOOST.word[n]; el.querySelector('small').textContent = BOOST.tag[n];
  el.hidden = false; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(el._t); el._t = setTimeout(() => el.hidden = true, 950);
  try { if (navigator.vibrate) navigator.vibrate([0, 20, 45, [60, 40, 90]][n]); } catch { /* not allowed */ }
}
function updateBoostFx(dt) {
  const B = S.bst, c = S.car, driving = S.mode === 'drive' && !S.paused && $('intro').hidden;
  if (!driving && B.lv) { B.lv = 0; B.t = 0; }
  if (!driving) S.shakeOff.set(0, 0, 0);
  const target = B.lv / 3;
  B.fx += (target - B.fx) * Math.min(1, dt * (target > B.fx ? 6 : 2.2));
  B.shake *= Math.pow(0.03, dt); B.flash *= Math.pow(0.0015, dt); B.kick *= Math.pow(0.012, dt);
  const sp = Math.abs(c.v);
  // the lens opens with the stage (and a little with plain speed)
  const want = driving && !calm.checked ? Math.min(B.fx * 14 + Math.min(1, sp / BOOST.max[3]) * 4, 92 - baseFov) : 0;   // portrait phones start wide: cap at 92°
  fovKick += (want - fovKick) * Math.min(1, dt * 4);
  const fov = baseFov + fovKick;
  if (Math.abs(camera.fov - fov) > 0.02) { camera.fov = fov; camera.updateProjectionMatrix(); }
  // taxi body: nose lifts on each stage, a buzz at full speed
  taxi.rotation.x = driving && !calm.checked ? -B.kick * 0.065 - (B.lv === 3 ? Math.random() * 0.006 : 0) : 0;
  // wind streaks, faster and longer with the stage
  const sv = B.fx > 0.02 && driving;
  fx.streaks.visible = sv;
  if (sv) {
    fx.streaks.material.opacity = 0.25 + B.fx * 0.55;
    const flow = Math.max(sp, 60) * 0.5 * (1.1 + B.fx * 0.6);
    fx.sd.forEach((s, i) => {
      const L = s.len * (1 + B.fx * 3.5);
      s.z -= flow * dt;
      if (s.z + L < -9) streakSpawn(s, false);
      _bp.set(s.x, s.y, s.z + L / 2); _bs.set(1, 1, L);
      fx.streaks.setMatrixAt(i, _bm.compose(_bp, _bq, _bs));
    });
    fx.streaks.instanceMatrix.needsUpdate = true;
  }
  // exhaust: longer, wider and hotter per stage, flickering
  for (const [o, core] of fx.flames) {
    o.visible = core.visible = driving && B.lv > 0 && B.fx > 0.05;
    if (!o.visible) continue;
    const L = (0.45 + B.lv * 0.6) * (0.7 + Math.random() * 0.6), w = 1 + B.lv * 0.3;
    o.scale.set(w, w, L); core.scale.set(1, 1, L * 0.62); o.material.color.setHex(BOOST.col[B.lv]);
  }
  // stage Ⅲ shock ring: spreads out behind the taxi
  if (fx.ringT > 0) {
    fx.ringT -= dt; const k = 1 - Math.max(0, fx.ringT) / 0.7;
    fx.ring.position.set(c.x - Math.sin(c.h) * k * 9, taxi.position.y+.9, c.z - Math.cos(c.h) * k * 9);
    fx.ring.scale.setScalar(1.6 + k * 15); fx.ring.material.opacity = (1 - k) * 0.85;
    if (fx.ringT <= 0) fx.ring.visible = false;
  }
  if (!calm.checked) drawSpeedLines(B); else { fx.cv.hidden = true; fx.on = false; }
  // HUD: three-bar meter, ⚡ button glow, speedometer colour
  const prog = B.lv > 0 && B.lv < 3 ? Math.min(1, B.t / BOOST.hold[B.lv]) * Math.min(1, c.v / (BOOST.max[B.lv] * 0.9)) : 0;
  const key = `${driving ? B.lv : -1}|${Math.round(prog * 20)}`;
  if (key !== fx.meter) {
    fx.meter = key;
    const m = $('boostMeter'); m.hidden = !driving; m.className = `panel lv${B.lv}`;
    $('bmTag').textContent = BOOST.tag[B.lv];
    m.querySelectorAll('i').forEach((el, j) => el.style.setProperty('--p', j < B.lv ? 1 : j === B.lv ? prog : 0));
    $('tBoost').className = `tbtn lv${B.lv}`; $('speedo').className = `panel lv${B.lv}`;
  }
}
// manga speed lines over the whole screen: white streaks from stage Ⅰ, black focus lines and a vignette from Ⅱ
function drawSpeedLines(B) {
  const cv = fx.cv, active = B.fx > 0.02 || B.flash > 0.02;
  if (!active) { if (fx.on) { fx.g.clearRect(0, 0, fx.w, fx.h); cv.hidden = true; fx.on = false; } return; }
  const g = fx.g || (fx.g = cv.getContext('2d')), W = innerWidth, H = innerHeight;
  if (fx.w !== W || fx.h !== H) { cv.width = fx.w = W; cv.height = fx.h = H; }
  if (!fx.on) { cv.hidden = false; fx.on = true; }
  g.clearRect(0, 0, W, H);
  const e = B.fx, cx = W / 2, cy = H * 0.45, R = Math.hypot(W, H) / 2 + 30, inner = R * (0.8 - e * 0.38);
  if (e > 0.4) {
    const gr = g.createRadialGradient(cx, cy, R * 0.3, cx, cy, R);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(0,0,0,${((e - 0.4) * 0.6).toFixed(3)})`);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
  const lines = (n, r0, r1, w0, w1, style) => {
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const ri = r0 + Math.random() * r1, w = w0 + Math.random() * w1, px = -sa * w / 2, py = ca * w / 2;
      g.moveTo(cx + ca * ri, cy + sa * ri); g.lineTo(cx + ca * R + px, cy + sa * R + py); g.lineTo(cx + ca * R - px, cy + sa * R - py); g.closePath();
    }
    g.fillStyle = style; g.fill();
  };
  lines(Math.round(16 + e * 70), inner, R * 0.25, 1, 2 + e * 5, `rgba(255,255,255,${(0.2 + e * 0.4).toFixed(3)})`);
  if (e > 0.45) lines(Math.round((e - 0.45) * 170), inner * 1.04, R * 0.3, 1.5, 3 + e * 9, `rgba(8,8,12,${Math.min(0.85, (e - 0.45) * 1.6).toFixed(3)})`);
  if (B.flash > 0.02) { g.fillStyle = `rgba(255,255,255,${(B.flash * 0.7).toFixed(3)})`; g.fillRect(0, 0, W, H); }
}

// ---------------- 2033 外送王: timed five-order delivery race ----------------
// Every order has its own board (任務榜) and the whole run has the total board (總榜). An order that makes its
// board pauses the clock and offers to register now or keep going and register everything at the end.
const SITE = 'https://ai2033.taipei/3d/';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const NST = RACE.stops.length;
// a shared link can carry the sender's run: ?race&vs=ABC.83450
const RACE_VS = (() => { const m = /[?&]vs=([A-Z]{3})\.(\d{5,7})\b/.exec(location.search); return m ? { i: m[1], ms: +m[2] } : null; })();
const fmtTime = (ms) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}`;
const fmtSec = (ms) => `${(ms / 1000).toFixed(2)} 秒`;
const legMs = (r, k) => r.splits[k - 1] - (k > 1 ? r.splits[k - 2] : 0);   // order k (1-based) on its own
const boardName = (leg) => (leg === 0 ? '總榜' : `第 ${leg} 單任務榜`);
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
function raceLock() {
  if (!S.race || S.race.phase === 'done') return false;
  toast('比賽中不能用這個功能，先把餐送完吧 🛵', 1800); return true;
}
function startRace() {
  if (!S.ready || S.sprint) return;
  endJet(true);
  track('race_start');
  ['card', 'help', 'finale', 'raceEnd', 'legUp'].forEach(id => $(id).hidden = true); S.paused = false; S.keys = {};
  if (S.mode === 'tour') endTour();
  if (audioOn.checked) unlockAudio();
  $('intro').hidden = true; $('hud').hidden = false; if (isTouch) $('touch').hidden = false;
  S.mode = 'drive'; toolIcon('tbMode', 'drone', '空拍'); $('caption').hidden = true;
  // the race runs in 2033: jump there
  S.yearTarget = S.year = 1; future.visible = true; S._futInit = false;
  const [x, z] = RACE.start, f = RACE.stops[0].at, c = S.car;
  c.x = x; c.z = z; c.v = 0; c.steer = 0; c.h = Math.atan2(f[0] - x, f[1] - z);
  S.cam.yaw = 0; S.cam.userYawT = 0; S.look = null;
  camera.position.set(x - Math.sin(c.h) * 40, 26, z - Math.cos(c.h) * 40);
  const prev = S.race ? S.race.prevMission : S.mission;
  const r = S.race = { phase: 'count', t: -3.4, stop: 0, splits: [], trace: [], next: 0, shown: null, vs: RACE_VS, prevMission: prev, pend: [], boards: null };
  board.boards(RACE.id, NST).then(b => { r.boards = b; seenBoards = b; });
  $('mTimer').hidden = false; $('mTime').textContent = fmtTime(0); $('mLeg').textContent = ''; $('mTimer').classList.remove('done');
  $('mPeek').hidden = true;
  toolIcon('tbRace', 'close', '退出比賽');
  document.body.classList.add('racing');
  showRaceStop();
}
function showRaceStop() {
  const r = S.race, st = RACE.stops[r.stop];
  $('mTitle').textContent = `🏁 ${RACE.title}・第 ${Math.min(r.stop + 1, NST)}/${NST} 單`;
  $('mHint').textContent = st ? `${st.icon} ${st.item} → ${st.to}（${st.note}）` : '全部送達！';
  const prog = $('mProg'); prog.innerHTML = '';
  RACE.stops.forEach((_, k) => { const d = document.createElement('i'); if (k < r.stop) d.className = r.pend.includes(k + 1) ? 'on rec' : 'on'; prog.appendChild(d); });
  updateCheckpoint();
}
const countdownLine = (r) => {
  const b = r.boards || seenBoards, top = b && b.total[0];
  return top ? `${b.shared ? '全台' : '這台裝置'}第一：${top.i} ${fmtTime(top.ms)}・🏆 看排行榜` : `${NST} 單外送，每單都有任務榜`;
};
function updateRace(dt) {
  const r = S.race;
  if (r.phase === 'count') {
    r.t += dt;
    const n = Math.ceil(-r.t);
    if (n !== r.shown && n >= 1 && n <= 3) { r.shown = n; banner(String(n), n === 3 ? (r.vs ? `挑戰 ${r.vs.i} 的 ${fmtTime(r.vs.ms)}` : countdownLine(r)) : '', 950); }
    if (r.t >= 0) { r.phase = 'run'; r.t = 0; banner('GO!', '🛵 出發送餐！', 1100); }
    return;
  }
  if (r.phase !== 'run') return;
  r.t += dt;
  const ms = Math.round(r.t * 1000), c = S.car;
  if (ms >= r.next) { r.trace.push([ms, Math.round(c.x), Math.round(c.z)]); r.next += 500; }   // route sample every 0.5 s for the leaderboard check
  $('mTime').textContent = fmtTime(ms);
  $('mLeg').textContent = `本單 ${((ms - (r.splits[r.stop - 1] || 0)) / 1000).toFixed(1)}`;
  if (r.peekT && ms > r.peekT) { $('mPeek').hidden = true; r.peekT = 0; }
  const st = RACE.stops[r.stop];
  if (Math.hypot(c.x - st.at[0], c.z - st.at[1]) <= RACE.radius) delivered(ms);
  else if (ms > 15 * 60 * 1000) { leaveRace(true); toast('超過 15 分鐘，外送賽結束', 2600); }
}
function delivered(ms) {
  chime(523,659,784);
  const r = S.race, c = S.car;
  r.splits.push(ms); r.trace.push([ms, Math.round(c.x), Math.round(c.z)]);
  $('mPeek').hidden = true; r.peekT = 0;
  r.stop++;
  const k = r.stop, lms = legMs(r, k), rows = r.boards ? r.boards.legs[k - 1] : [];
  const place = board.placeOf(rows, lms), makes = place <= board.TOP;
  if (makes) r.pend.push(k);
  showRaceStop();
  if (k >= NST) { finishRace(ms); return; }
  if (makes) openLegUp(k, lms, rows, place);
  else {   // not a record: a quick look at that order's board, and keep driving
    const st = RACE.stops[k - 1], nx = RACE.stops[k];
    $('mPeek').innerHTML = `<b>${st.icon} 第 ${k} 單 ${fmtSec(lms)}</b>・任務榜第 ${board.TOP} 名 ${fmtSec(rows[board.TOP - 1].ms)}<ol>${rows.slice(0, 3).map(x => `<li>${x.i} ${fmtSec(x.ms)}</li>`).join('')}</ol>`;
    $('mPeek').hidden = false; r.peekT = ms + 4500;
    toast(`${st.icon} 送達！下一單：${nx.icon} ${nx.item} → ${nx.to}`, 2200);
  }
}
// an order made its board: clock stops, register now or keep going
function openLegUp(k, lms, rows, place) {
  const r = S.race, st = RACE.stops[k - 1], nx = RACE.stops[k];
  S.paused = true; S.keys = {};
  $('luKicker').textContent = `第 ${k} 單・${st.icon} ${st.item} → ${st.to}`;
  $('luTime').textContent = fmtSec(lms);
  $('luRank').textContent = `🏆 ${r.boards && r.boards.shared ? '全台' : '這台裝置'}任務榜第 ${place} 名${place === 1 ? '・新紀錄！' : ''}`;
  $('luBoard').innerHTML = boardRows(rows, { i: '你', ms: lms, me: true }, 5);
  $('luGo').textContent = `▶ 繼續送第 ${k + 1} 單（${nx.icon} ${nx.item}）`;
  $('luNote').textContent = '計時已暫停。繼續的話，全部送完再把這張任務榜和總榜一起登錄。';
  $('legUp').hidden = false;
}
function continueRace() {
  $('legUp').hidden = true; S.paused = false; S.keys = {};
  const nx = RACE.stops[S.race.stop]; toast(`下一單：${nx.icon} ${nx.item} → ${nx.to}`, 2000);
}
function registerNow() { $('legUp').hidden = true; S.paused = false; endRun(false); }
function finishRace(ms) {
  S.race.ms = ms;
  $('mTime').textContent = fmtTime(ms);
  banner('全部送達！', fmtTime(ms), 2200);
  track('race_finish', { seconds: Math.round(ms / 100) / 10 });
  endRun(true);
}
// the run stops here (all orders, or registering early / leaving with records): show the result screen
function endRun(full) {
  const r = S.race; r.phase = 'done'; r.full = full; r.submitted = false;
  $('mTimer').classList.add('done'); $('mLeg').textContent = ''; $('mPeek').hidden = true;
  updateCheckpoint();
  setTimeout(() => { if (S.race === r) openRaceEnd(); }, full ? 1700 : 200);
}
function leaveRace(force) {
  const r = S.race; if (!r) return;
  // leaving mid-run with orders that made their boards: offer to register them first
  if (!force && r.phase === 'run' && r.pend.length) { $('legUp').hidden = true; S.paused = false; endRun(false); return; }
  S.race = null; S.paused = false; document.body.classList.remove('racing');
  ['raceEnd', 'legUp'].forEach(id => $(id).hidden = true);
  $('mTimer').hidden = true; $('mPeek').hidden = true; toolIcon('tbRace', 'flag', '外送賽');
  S.cpIndex = Math.min(S.cpIndex, CHECKPOINTS.length - 1);
  setMission(r.prevMission === 0 ? 1 : r.prevMission);   // the race left us in 2033, so the airport mission is done
}

// result screen: time, orders, arcade-style initials, boards, share
const INIT = { s: 'AAA', k: 0 };
function boardRows(rows, me, n = board.TOP) {
  const list = rows.slice();
  if (me) { list.push(me); list.sort((a, b) => a.ms - b.ms || (a === me ? 1 : b === me ? -1 : 0)); }   // ties go after earlier runs
  const row = (x, rank) => `<li class="${x.me ? 'me' : ''}"><span class="rk">${rank}</span><b>${esc(x.i)}</b><span class="t">${x.ms >= 60000 ? fmtTime(x.ms) : fmtSec(x.ms)}</span></li>`;
  let html = list.slice(0, n).map((x, j) => row(x, j + 1)).join('');
  const at = me ? list.indexOf(me) : -1;
  if (at >= n) html += row(me, me.rank || at + 1);
  return html || '<li class="empty">還沒有人上榜，搶第一！</li>';
}
// how far the taxi really went on the map (real Taipei metres, not the 1:6 speedometer)
function driven(r) {
  let m = 0; for (let k = 1; k < r.trace.length; k++) m += Math.hypot(r.trace[k][1] - r.trace[k - 1][1], r.trace[k][2] - r.trace[k - 1][2]);
  return m >= 1000 ? `🚕 在臺北開了 ${(m / 1000).toFixed(2)} 公里` : `🚕 在臺北開了 ${Math.round(m)} 公尺`;
}
function regLegs(r) { return (r.full ? [0] : []).concat(r.pend); }
function openRaceEnd() {
  S.paused = true; clearInput();
  const r = S.race, done = r.splits.length;
  if (r.full) {
    const pb = board.personalBest(RACE.id), isPb = !pb || r.ms < pb;
    if (isPb) board.savePersonalBest(RACE.id, r.ms);
    const notes = [isPb ? (pb ? `🎉 個人新紀錄！比之前快 ${((pb - r.ms) / 1000).toFixed(2)} 秒` : '🎉 第一次完賽！') : `個人最佳 ${fmtTime(pb)}`];
    if (r.vs) notes.push(r.ms < r.vs.ms ? `🏆 你贏了 ${r.vs.i}（${fmtTime(r.vs.ms)}）！` : `差 ${r.vs.i} ${((r.ms - r.vs.ms) / 1000).toFixed(2)} 秒，再一次？`);
    notes.push(driven(r));
    $('reKicker').textContent = '🏁 2033 外送王・全部送達';
    $('reTime').textContent = fmtTime(r.ms);
    $('reNote').textContent = notes.join('　');
  } else {
    $('reKicker').textContent = `🏁 2033 外送王・送了 ${done} 單`;
    $('reTime').textContent = fmtTime(r.splits[done - 1]);
    $('reNote').textContent = `${driven(r)}　中途登錄只會上任務榜；全部送完才會上總榜。`;
  }
  $('reSplits').innerHTML = r.splits.map((_, j) => {
    const st = RACE.stops[j], rec = r.pend.includes(j + 1);
    return `<li class="${rec ? 'rec' : ''}"><span>${st.icon} ${st.item} → ${st.to}</span><b>${rec ? '🏆 ' : ''}${fmtSec(legMs(r, j + 1))}</b></li>`;
  }).join('');
  const legs = regLegs(r);
  $('reWhat').textContent = legs.length ? `將登錄：${legs.map(boardName).join('、')}` : '';
  INIT.s = board.lastInitials(); INIT.k = 0; drawInitials();
  $('reEntry').hidden = !legs.length; $('reSubmit').disabled = false; $('reMsg').textContent = legs.length ? '' : '這次沒有破任何一張榜，再跑一次吧！';
  $('reRank').textContent = ''; $('reShareRow').hidden = true;
  r.tab = r.full ? 0 : (r.pend[0] || 0); r.mine = {};
  $('raceEnd').hidden = false;
  drawTabs(); refreshBoards();
}
function drawTabs() {
  const r = S.race;
  $('reTabs').innerHTML = [0, ...RACE.stops.map((_, k) => k + 1)].map(leg =>
    `<button data-leg="${leg}" class="${leg === r.tab ? 'on' : ''}${regLegs(r).includes(leg) ? ' rec' : ''}">${leg === 0 ? '總榜' : `${RACE.stops[leg - 1].icon} ${leg}`}</button>`).join('');
  $('reTabs').querySelectorAll('button').forEach(b => b.onclick = () => { r.tab = +b.dataset.leg; drawTabs(); drawBoard(); });
}
function drawBoard() {
  const r = S.race, b = r.boards; if (!b) { $('reBoard').innerHTML = '<li class="empty">載入排行榜中…</li>'; return; }
  const leg = r.tab, rows = leg === 0 ? b.total : b.legs[leg - 1], st = RACE.stops[leg - 1];
  $('reAll').href = leg ? `../rank/?leg=${leg}` : '../rank/';
  $('reBoardTitle').textContent = `🏆 ${b.shared ? '全台' : '這台裝置'}・${leg === 0 ? '總榜（5 單全送完）' : `第 ${leg} 單 ${st.icon} ${st.item}`}`;
  const mine = r.mine[leg];
  if (mine != null) {   // registered: highlight the entry on the refreshed board (or add it below with its rank)
    let hit = false;
    const list = rows.map(x => (!hit && x.i === r.who && x.ms === mine ? (hit = true, { ...x, me: true }) : x));
    $('reBoard').innerHTML = boardRows(list, hit ? null : { i: r.who, ms: mine, me: true, rank: r.ranks && r.ranks[leg] && r.ranks[leg].rank });
    return;
  }
  // not registered yet: show where this run would land
  const me = !r.submitted && regLegs(r).includes(leg) ? { i: '你', ms: leg === 0 ? r.ms : legMs(r, leg), me: true } : null;
  $('reBoard').innerHTML = boardRows(rows, me);
}
async function refreshBoards() {
  const r = S.race; drawBoard();
  const b = await board.boards(RACE.id, NST);
  if (S.race === r) { r.boards = b; drawBoard(); }
}
function drawInitials() {
  $('reInit').querySelectorAll('.slot').forEach((el, k) => { el.querySelector('b').textContent = INIT.s[k]; el.classList.toggle('on', k === INIT.k); });
}
function bumpLetter(k, d) {
  const a = INIT.s.split(''); a[k] = LETTERS[(LETTERS.indexOf(a[k]) + d + 26) % 26]; INIT.s = a.join(''); INIT.k = k; drawInitials();
}
function initialsKey(e) {
  if (!S.race || S.race.submitted || $('reEntry').hidden) { if (e.code === 'Enter') startRace(); return; }
  const ch = e.key && e.key.length === 1 ? e.key.toUpperCase() : '';
  if (ch && LETTERS.includes(ch)) { const a = INIT.s.split(''); a[INIT.k] = ch; INIT.s = a.join(''); INIT.k = Math.min(2, INIT.k + 1); drawInitials(); }
  else if (e.code === 'ArrowUp') bumpLetter(INIT.k, -1);
  else if (e.code === 'ArrowDown') bumpLetter(INIT.k, 1);
  else if (e.code === 'ArrowLeft' || e.code === 'Backspace') { INIT.k = Math.max(0, INIT.k - 1); drawInitials(); }
  else if (e.code === 'ArrowRight') { INIT.k = Math.min(2, INIT.k + 1); drawInitials(); }
  else if (e.code === 'Enter') submitRun();
  else return;
  e.preventDefault();
}
function legUpKey(e) {
  if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); continueRace(); }
}
// ▲▼ buttons repeat while held, like an arcade cabinet
$('reInit').querySelectorAll('.slot').forEach((el, k) => {
  el.querySelector('b').onclick = () => { INIT.k = k; drawInitials(); };
  for (const [sel, d] of [['.up', -1], ['.dn', 1]]) {
    const b = el.querySelector(sel); let t1 = 0, t2 = 0;
    const stop = () => { clearTimeout(t1); clearInterval(t2); };
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); bumpLetter(k, d); t1 = setTimeout(() => { t2 = setInterval(() => bumpLetter(k, d), 90); }, 380); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, stop));
  }
});
const BOARD_ERR = { rate_limited: '登錄太頻繁了，等 15 秒再按一次', implausible: '這筆紀錄沒有通過排行榜檢查，所以沒有上榜', blocked_initials: '這組字母不能用，換一組吧', bad_initials: '請輸入 3 個英文字母', bad_course: '路線版本不同，請重新整理頁面', duplicate: '這一趟已經登錄過了（同一趟只能登錄一次）' };
// what the leaderboard's route check found, in words (tools/leaderboard/supabase.sql submit_score details)
function whyRefused(detail) {
  const m = /^speed (\d+) at (\d+)/.exec(detail || ''), st = /^stop (\d+)/.exec(detail || '');
  if (m) return `這筆紀錄在第 ${(+m[2] / 1000).toFixed(1)} 秒時速 ${kmh(+m[1])} km/h，超過小黃極速 ${BOOST.kmh[3]} km/h，所以沒有上榜（成績留在這台裝置）`;
  if (st) return `第 ${st[1]} 單的送達位置對不上，所以沒有上榜（成績留在這台裝置）`;
  return BOARD_ERR.implausible;
}
async function submitRun() {
  const r = S.race; if (!r || r.submitted || $('reSubmit').disabled) return;
  const legs = regLegs(r); if (!legs.length) return;
  if (board.refused(INIT.s)) { $('reMsg').textContent = BOARD_ERR.blocked_initials; return; }
  $('reSubmit').disabled = true; $('reMsg').textContent = '登錄中…';
  board.saveInitials(INIT.s);
  const last = r.splits[r.splits.length - 1];
  const res = await board.submit(RACE.id, NST, { initials: INIT.s, legs, splits: r.splits, trace: r.trace.filter(t => t[0] <= last) });
  if (res.reason && ['rate_limited', 'blocked_initials', 'bad_initials'].includes(res.reason)) { $('reMsg').textContent = BOARD_ERR[res.reason]; $('reSubmit').disabled = false; return; }
  if (res.reason === 'implausible') res.why = whyRefused(res.detail);
  track('score_submit', { result: res.reason || 'ok', full: r.full });
  r.submitted = true; r.who = INIT.s; r.shared = res.shared; r.ranks = res.ranks;
  r.mine = {}; for (const leg of legs) r.mine[leg] = leg === 0 ? r.ms : legMs(r, leg);
  $('reEntry').hidden = true;
  $('reMsg').textContent = res.reason ? (res.why || BOARD_ERR[res.reason] || '排行榜暫時連不上，成績先存在這台裝置') : '';
  const where = res.shared ? '全台' : '這台裝置';
  const got = legs.filter(l => res.ranks[l]);
  const tot = got.includes(0) ? `總榜第 ${res.ranks[0].rank} 名` : '';
  const ords = got.filter(l => l > 0).map(l => `${RACE.stops[l - 1].icon} 第 ${res.ranks[l].rank} 名`).join('、');
  $('reRank').textContent = `${INIT.s} 登上${where}：${[tot, ords && `任務榜 ${ords}`].filter(Boolean).join('｜')}`;
  refreshBoards();
}
function raceShare() {
  const r = S.race; if (!r || !r.splits.length) return;
  const who = r.who || INIT.s, where = '全台', rk = (leg) => r.shared && r.ranks && r.ranks[leg];   // only places on the shared boards count
  let url, text;
  if (r.full) {
    url = board.shareLink({ id: r.shared && rk(0) && rk(0).id, initials: who, ms: r.ms, leg: 0 });
    text = `我在「臺北 2033 外送王」送完 5 單只花 ${fmtTime(r.ms)}${rk(0) ? `，${where}總榜第 ${rk(0).rank} 名` : ''} 🛵 你能比我快嗎？`;
  } else {
    const best = r.pend.map(k => ({ k, rk: rk(k) })).sort((a, b) => (a.rk ? a.rk.rank : 99) - (b.rk ? b.rk.rank : 99))[0];
    const k = best ? best.k : r.splits.length, st = RACE.stops[k - 1], ms = legMs(r, k);
    url = board.shareLink({ id: r.shared && best && best.rk && best.rk.id, initials: who, ms, leg: k });
    text = `我在「臺北 2033 外送王」第 ${k} 單送${st.item}只花 ${fmtSec(ms)}${best && best.rk ? `，${where}任務榜第 ${best.rk.rank} 名` : ''} 🛵 你送得比我快嗎？`;
  }
  const enc = encodeURIComponent;
  $('shFb').href = `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`;
  $('shTh').href = `https://www.threads.net/intent/post?text=${enc(text + ' ' + url)}`;
  $('shLine').href = `https://social-plugins.line.me/lineit/share?url=${enc(url)}&text=${enc(text)}`;
  $('shX').href = `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`;
  $('shText').value = `${text}\n${url}`;
  $('reShareRow').hidden = false;
  track('share_open', { full: r.full });
  if (navigator.share) navigator.share({ title: '臺北 2033 外送王', text, url }).then(() => track('share', { method: 'system' }), () => {});
}
[['shFb', 'facebook'], ['shTh', 'threads'], ['shLine', 'line'], ['shX', 'x']].forEach(([id, method]) => $(id).addEventListener('click', () => track('share', { method })));
$('reSubmit').onclick = () => submitRun();
$('reAgain').onclick = () => startRace();
$('reShare').onclick = () => raceShare();
$('reFree').onclick = () => leaveRace(true);
$('luGo').onclick = () => continueRace();
$('luReg').onclick = () => registerNow();
$('shCopy').onclick = () => {
  const t = $('shText');
  const done = () => { $('shCopy').textContent = '已複製 ✓'; setTimeout(() => $('shCopy').textContent = '複製', 1800); };
  const pick = () => { t.focus(); t.select(); $('shCopy').textContent = '已選取，請按複製'; };
  track('share', { method: 'copy' });
  try { navigator.clipboard.writeText(t.value).then(done, pick); } catch { pick(); }
};

// the boards for people who haven't played yet: on the loading screen, in the countdown and behind 🏆
let seenBoards = null;
const BV = { tab:0, resume:false, game:0, request:0 };
const games = [...$('bvGames').querySelectorAll('button')];
games.forEach((b,i) => b.onclick = () => { BV.game = i; drawBoardView(); });
function loadBoards() { return board.boards(RACE.id, NST).then(b => { seenBoards = b; if (!$('boardView').hidden) drawBoardView(); return b; }); }
function openBoardView() {
  if (!$('boardView').hidden) return;
  BV.game = 0;
  $('bvGames').hidden = !!S.race;
  track('leaderboard_open', { racing: !!(S.race && S.race.phase === 'run') });
  BV.resume = !S.paused; S.paused = true; S.keys = {};   // the race clock stops while the boards are open
  if (S.race && S.race.phase === 'run') BV.tab = S.race.stop < NST ? S.race.stop + 1 : 0;
  $('bvRace').hidden = !S.ready || !!(S.race && S.race.phase !== 'done');
  $('bvOk').textContent = S.race && S.race.phase === 'run' ? '▶ 繼續比賽' : '知道了';
  $('boardView').hidden = false; drawBoardView(); loadBoards();
}
function closeBoardView() { $('boardView').hidden = true; if (BV.resume) S.paused = false; BV.resume = false; S.keys = {}; }
async function drawBoardView() {
  const id = ++BV.request;
  games.forEach((b,i) => {
    b.classList.toggle('on',i===BV.game);
    b.setAttribute('aria-pressed',String(i===BV.game));
  });
  $('bvTabs').hidden = !!BV.game;
  $('bvRace').hidden = !S.ready || !!S.race || (!!BV.game && S.mode !== 'intro');
  $('bvRace').textContent = BV.game ? '挑戰穿環' : '挑戰外送王';
  if (BV.game) {
    const hard = BV.game === 2;
    $('bvTitle').textContent = '跑道穿環・' + difficulty(hard);
    $('bvList').textContent = '載入中…';
    $('bvAll').href = '../rank/?sprint' + (hard ? '=hard' : '');
    const result = await board.sprintBoard(hard);
    if (id !== BV.request) return;
    $('bvTitle').textContent += result.shared ? '・全台' : '・本機';
    board.drawSprintList($('bvList'),result.rows);
    return;
  }
  const b = seenBoards, leg = BV.tab, st = RACE.stops[leg - 1];
  $('bvTabs').innerHTML = [0, ...RACE.stops.map((_, k) => k + 1)].map(l =>
    `<button data-leg="${l}" class="${l === leg ? 'on' : ''}">${l === 0 ? '總榜' : `${RACE.stops[l - 1].icon} ${l}`}</button>`).join('');
  $('bvTabs').querySelectorAll('button').forEach(x => x.onclick = () => { BV.tab = +x.dataset.leg; drawBoardView(); });
  $('bvTitle').textContent = `${b && !b.shared ? '這台裝置' : '全台'}・${leg === 0 ? '總榜（5 單全送完）' : `第 ${leg} 單 ${st.icon} ${st.item} → ${st.to}`}`;
  $('bvAll').href = leg ? `../rank/?leg=${leg}` : '../rank/';
  $('bvList').innerHTML = b ? boardRows(leg === 0 ? b.total : b.legs[leg - 1], null) : '<li class="empty">載入排行榜中…</li>';
}
$('tbRank').onclick = () => openBoardView();
$('bvOk').onclick = () => closeBoardView();
$('bvRace').onclick = () => { closeBoardView(); if (BV.game) startSprint(BV.game === 2); else startRace(); };
$('boardView').addEventListener('click', (e) => { if (e.target === $('boardView')) closeBoardView(); });

// ---------------- runway arcade challenge ----------------
const hoops = [];
const bestKey = hard => hard ? 'runway-air-v2' : 'runway-v1';
function chooseSprint() {
  for (const hard of [false,true]) {
    const best = readSetting(bestKey(hard),0);
    $(hard ? 'hardPB' : 'normalPB').textContent = best ? `本機最佳 ${best} 分` : '開始挑戰 →';
  }
  $('chooseSprint').showModal();
}
$('btnSprint').onclick = chooseSprint;
$('normalRun').onclick = () => startSprint(false);
$('hardRun').onclick = () => startSprint(true);
$('retry').onclick = () => { $('sprintResult').close(); startSprint(S.sprint.hard); };
function jump() {
  const r = S.sprint;
  if (r?.hard && !r.countdown && !r.air && !S.paused && r.next < gates.length) {
    r.jump = true;
    return;
  }
  if (!canFly(S) || S.paused || S.jet) return;
  if (flightClearance(S.car.x,S.car.z)) {
    toast('請先開到空曠處起飛',1400);
    return;
  }
  if (launch(S)) {
    prepareJets();
    chime(296,592,888);
  }
}
function releaseJet() { if (S.jet) S.jet.held = false; }
for (const id of ['jetJump','jetPanel']) {
  const control = $(id);
  control.onpointerdown = e => {
    e.preventDefault();
    control.setPointerCapture(e.pointerId);
    jump();
  };
  control.onlostpointercapture = releaseJet;
  control.onclick = e => {
    if (!e.detail) { jump(); releaseJet(); } // assistive technology activation
  };
}
function endJet(recover = false) {
  if (!S.jet) return;
  if (recover) {
    S.car.x = S.jet.safeX; S.car.z = S.jet.safeZ;
    S.car.v = 0; S.look = null;
  }
  S.jet = null;
  const {jets, shadow} = taxi.userData;
  jets.visible = false;
  shadow.position.set(0,.04,0); shadow.rotation.y = 0;
  shadow.material.opacity = 1; shadow.scale.setScalar(1);
  taxi.add(shadow);
}
function jetHUD() {
  const enabled = canFly(S);
  if (S.jet && !enabled) endJet(true);
  const touch = $('jetJump'), panel = $('jetPanel');
  if (S.sprint) return;
  if (enabled !== document.body.classList.contains('can-fly')) {
    document.body.classList.toggle('can-fly',enabled);
    if (enabled) toast(isTouch ? '噴氣飛越已解鎖！長按「噴跳」飛得更高' : '噴氣飛越已解鎖！按空白鍵起跳，長按飛得更高',2900);
  }
  touch.hidden = !enabled || !isTouch;
  panel.hidden = !enabled || isTouch;
  if (!enabled) return;
  const altitude = S.jet ? Math.max(0,Math.round(S.jet.y))+' m' : '';
  const text = altitude || (isTouch ? '噴跳' : '噴氣飛越');
  const label = isTouch ? touch : $('jetLabel');
  if (label.textContent !== text) label.textContent = text;
  (isTouch ? touch : panel).classList.toggle('airborne',!!S.jet);
}
function runwayPoint(at, offset) {
  return [R.a[0] + R.u[0]*at + R.n[0]*offset, R.a[1] + R.u[1]*at + R.n[1]*offset];
}
function buildHoops(hard) {
  const rim = new THREE.TorusGeometry(radius, .32, 8, 64, Math.PI);
  const stripe = new THREE.TorusGeometry(radius + .76, .08, 5, 64, Math.PI);
  const track = new THREE.PlaneGeometry(radius*2,.9).rotateX(-Math.PI/2);
  const ground = mergeGeometries([rim, stripe, track]);
  const ring = mergeGeometries([new THREE.TorusGeometry(radius,.4,8,80),new THREE.TorusGeometry(radius+.75,.12,6,80)]);
  for (const { at, offset, air } of gates) {
    const [x,z] = runwayPoint(at, offset);
    const high = hard && air;
    const hoop = new THREE.Mesh(high ? ring : ground, new THREE.MeshBasicMaterial({ toneMapped:false }));
    hoop.position.set(x,high ? 11.1 : .24,z);
    hoop.rotation.y = Math.atan2(...R.u);
    scene.add(hoop); hoops.push(hoop);
  }
}
function prepareJets() {
  const shadow = taxi.userData.shadow;
  scene.add(shadow); shadow.rotation.order = 'YXZ';
  if (taxi.userData.jets) return;
  const plume = new THREE.ConeGeometry(.25,1,10,1,true).rotateZ(Math.PI).translate(0,-.5,0);
  const jets = new THREE.Group();
  for (const x of [-.76,.76]) for (const z of [-1.36,1.36]) {
    const flame = new THREE.Mesh(plume,glow(0x24cfff,.78));
    const core = new THREE.Mesh(plume,glow(0xffffff,.98));
    flame.position.set(x,.34,z); core.position.copy(flame);
    core.scale.set(.55,.72,.55);
    jets.add(flame,core);
  }
  jets.visible = false; taxi.add(jets); taxi.userData.jets = jets;
}
function showGate() {
  const r = S.sprint;
  hoops.forEach((hoop,i) => {
    hoop.visible = i >= r.next && i <= r.next + 3;
    hoop.material.color.setHex(i === r.next ? (r.hard && gates[i].air ? 0x40ebff : 0xffcd20) : 0x7592b5);
  });
  if (gates[r.next]) $('laneTarget').style.left = (50 + gates[r.next].offset / 62 * 100) + '%';
  $('laneTarget').classList.toggle('elevated', !!(r.hard && gates[r.next]?.air));
  $('mTitle').textContent = `穿環・${difficulty(r.hard)}　${r.next} / ${gates.length}`;
  $('mTime').textContent = `${r.score} 分`;
  $('mLeg').textContent = `${r.combo} 連擊`;
}
function startSprint(hard) {
  if (!S.ready || S.race) return;
  $('chooseSprint').close();
  if (audioOn.checked) unlockAudio();
  if (!hoops.length) buildHoops(hard);
  prepareJets();
  $('jetJump').textContent = '噴跳';
  planes.forEach(p => p.visible = false);
  clearInput();
  S.sprint = newSprint(hard);
  S.mode = 'drive'; S.paused = false; S.look = null;
  Object.assign(S.cam,{yaw:0,pitch:.195,dist:10.5,userYawT:0});
  Object.assign(S.bst, { lv:0, t:0, fx:0, shake:0, flash:0, kick:0 });
  const [x,z] = runwayPoint(S.sprint.distance,0);
  Object.assign(S.car,{ x,z,h:Math.atan2(...R.u),v:0,steer:0 });
  camera.position.set(x - R.u[0]*11, 4.4, z - R.u[1]*11);
  setTime(1); S.tod = 1;
  $('laneCar').style.left = '50%';
  document.body.classList.add('sprinting');
  document.body.classList.toggle('hard',hard);
  $('intro').hidden = $('toast').hidden = $('flightHint').hidden = true;
  $('hud').hidden = $('mTimer').hidden = false;
  $('touch').hidden = !isTouch;
  $('jetJump').hidden = !hard;
  $('mHint').textContent = hard ? (isTouch ? '左右轉向，遇藍環點「噴跳」' : 'A / D 橫移　空白鍵噴跳　Shift 加速')
    : isTouch ? '搖桿左右移動，按 ⚡ 加速加分' : 'A / D 左右移動，按 Shift 加速加分';
  $('laneDistance').textContent = '195 m';
  $('mProg').replaceChildren(...gates.map(() => document.createElement('i')));
  showGate();
}
function updateSprint(dt, steer, boost) {
  const r = S.sprint, c = S.car;
  if (r.next === gates.length) return;
  if (r.countdown > 0) {
    r.countdown = Math.max(0, r.countdown - dt);
    const n = Math.ceil(r.countdown);
    if (n !== r.shown) {
      r.shown = n;
      banner(n || 'GO!', n ? (r.hard ? '黃環貼地，藍環噴跳' : '自動前進，瞄準黃環中心') : '', 950);
      chime(n ? 440 : 880);
    }
    return;
  }
  r.carry += dt * 60;
  while (r.carry >= 1 && r.next < gates.length) {
    r.carry--;
    if (r.jump) chime(296,592,888);
    const crossing = tick(r,steer,boost,r.jump);
    r.jump = false;
    if (r.boost > S.bst.lv) boostUp(r.boost);
    S.bst.lv = r.boost;
    S.bst.t = r.held / 60;
    if (!crossing) continue;
    const { hit, perfect, points } = crossing;
    $('mProg').children[r.next-1].className = hit ? (perfect ? 'on rec' : 'on') : 'miss';
    showGate();
    toast(hit ? `${perfect ? '完美' : '通過'} +${points}　×${r.combo}` : '錯過了！連擊歸零', 700);
    chime(hit ? 510 + r.combo*28 : 155, hit ? perfect ? 1100 : 740 : 115);
  }
  c.v = r.speed * .06; c.steer = r.steer / 1000;
  [c.x,c.z] = runwayPoint(r.distance,r.offset);
  $('laneCar').style.left = (50 + r.offset / 62 * 100) + '%';
  const gate = gates[r.next];
  const distance = gate ? gate.at - r.distance : 0;
  $('laneDistance').textContent = distance.toFixed(0) + ' m';
  const eta = distance / Math.max(1,c.v);
  const hint = $('flightHint'), launch = !r.air && eta <= .82 && eta >= .27;
  hint.hidden = !r.hard || !gate?.air;
  hint.classList.toggle('now',launch);
  $('jetJump').classList.toggle('now',launch && !hint.hidden);
  if (!hint.hidden) hint.textContent = r.air ? '空中翻滾' : launch ? (isTouch ? '現在噴跳！' : '空白鍵　起跳！') : eta < .27 ? '準備落地' : '藍環　準備噴跳';
  if (!gate) finishSprint(r);
}

function flightPose(c,altitude,t,spin) {
  const roll = (calm.checked ? .15*Math.sin(t*Math.PI) : Math.PI*2*t*t*(3-2*t))*spin;
  // Pivot through the cabin instead of rotating the wheels around the runway.
  taxi.rotation.z += roll;
  taxi.position.y += altitude + .92*(1-Math.cos(roll));
  taxi.position.x += .92*Math.sin(roll)*Math.cos(c.h);
  taxi.position.z -= .92*Math.sin(roll)*Math.sin(c.h);
  const { shadow, jets } = taxi.userData;
  shadow.position.set(c.x,.25,c.z); shadow.rotation.y=c.h;
  shadow.material.opacity = Math.max(.08,1 - altitude*.067);
  shadow.scale.setScalar(1 + Math.min(22,altitude)*.045);
  jets.visible = altitude > 0;
  jets.scale.y = .88 + 1.7*Math.abs(Math.cos(t*Math.PI)) + .14*Math.sin(30*(S.jet?.elapsed ?? t));
}
async function sprintTop(r) {
  const b = await board.sprintBoard(r.hard);
  if (r !== S.sprint) return;
  board.drawSprintList($('sprintTop'),b.rows,3);
  $('sprintAll').textContent = `${difficulty(r.hard)}・${b.shared ? '全台' : '本機'}排行榜 ↗`;
}
function finishSprint(r) {
  const prev = readSetting(bestKey(r.hard),0);
  if (r.score > prev) saveSetting(bestKey(r.hard), r.score);
  S.paused = true;
  clearInput();
  $('sprintRank').textContent = `${difficulty(r.hard)}　/　${r.score > prev ? '刷新個人紀錄！' : '完賽'}`;
  $('sprintScore').textContent = `${r.score} 分`;
  $('sprintSummary').textContent = `通過 ${r.hits} / 12　完美 ${r.perfect} 次　最長 ${r.longest} 連擊。本機最佳 ${Math.max(prev,r.score)} 分。`;
  $('sprintSubmit').hidden = !r.score;
  $('sprintSubmit').querySelector('button').disabled = false;
  $('sprintStatus').textContent = r.score ? '代號與成績將公開顯示，請勿使用真名。' : '穿過光環得分後即可登錄。';
  $('sprintTag').value = board.lastInitials();
  $('sprintTop').replaceChildren();
  $('sprintAll').textContent = '完整排行榜 ↗';
  $('sprintAll').href = '../rank/?sprint' + (r.hard ? '=hard' : '');
  $('sprintResult').showModal();
  $('retry').focus({preventScroll:true});
  sprintTop(r);
}
$('sprintTag').onfocus = e => e.target.select();
$('sprintSubmit').onsubmit = async e => {
  e.preventDefault();
  const r = S.sprint, tag = $('sprintTag').value.toUpperCase();
  const submit = $('sprintSubmit').querySelector('button');
  if (submit.disabled) return;
  if (!/^[A-Z]{3}$/.test(tag) || board.refused(tag)) { $('sprintStatus').textContent = '請換一組三字代號。'; return; }
  submit.disabled = true;
  $('sprintStatus').textContent = '正在驗證操作紀錄…';
  const result = await board.submitSprint(r,tag);
  if (r !== S.sprint) return;
  $('sprintSubmit').hidden = true;
  const reason = {slow_down:'登錄太頻繁',duplicate_run:'這趟已登錄'}[result.reason] || '全台榜未登錄';
  $('sprintStatus').textContent = result.shared ? `${tag}　全台第 ${result.rank} 名`
    : `${reason}。${result.saved && result.rank <= 20 ? '已存入本機榜。' : ''}`;
  sprintTop(r);
};
$('sprintResult').oncancel = e => e.preventDefault();

// ---------------- per-frame updates ----------------
function updateCar(dt) {
  const k = S.keys, c = S.car;
  // phones: the stick steers (pushing it up also drives), ⬆ is the gas, ⬇ brakes then reverses, and ⚡ on its own drives too
  let thr = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) + S.joy.y + S.up - S.down;
  let st = (k.KeyA || k.ArrowLeft ? 1 : 0) - (k.KeyD || k.ArrowRight ? 1 : 0) - S.joy.x;
  thr = THREE.MathUtils.clamp(thr, -1, 1); st = THREE.MathUtils.clamp(st, -1, 1);
  if (S.boost && thr <= 0 && !S.down) thr = 1;
  if (S.race && S.race.phase !== 'run') { thr = st = 0; c.v = 0; }   // countdown / finished: wait at the line
  const B = S.bst;
  if (S.sprint) updateSprint(dt, st, k.ShiftLeft || k.ShiftRight || S.boost);
  else {
    // boost: holding Shift / ⚡ with the throttle on climbs the stages; letting go or braking drops back
    const want = (k.ShiftLeft || k.ShiftRight || S.boost) && thr > 0 && !k.Space;
    if (want && c.v > 4) {
      if (B.lv === 0) boostUp(1);
      else if (B.lv < 3) { B.t += dt; if (B.t >= BOOST.hold[B.lv] && c.v >= BOOST.max[B.lv] * 0.9) boostUp(B.lv + 1); }
    } else if (B.lv) { B.lv = 0; B.t = 0; }
    const max = BOOST.max[B.lv];
    if (thr > 0) { if (c.v < max) c.v = Math.min(max, c.v + thr * BOOST.acc[B.lv] * dt); } else if (thr < 0) c.v += thr * (c.v > 0 ? 78 : 27) * dt;
    if (k.Space && !canFly(S)) c.v *= Math.pow(0.08, dt);
    c.v *= Math.pow(!S.jet && thr === 0 ? 0.55 : 0.985, dt);
    if (c.v > max) c.v = Math.max(max, c.v - (c.v - max) * Math.min(1, dt * 1.6) - 6 * dt);   // ease down after a boost instead of snapping
    c.v = Math.max(c.v, -36);
    c.steer += (st - c.steer) * Math.min(1, dt * 8);
    c.h += c.steer * dt * (S.jet ? 1.35 : 2.6) * THREE.MathUtils.clamp(c.v / 12, -1, 1);
    // move in steps of at most 2.5 m so fast taxis can't skip through a building corner between frames
    const steps = Math.max(S.jet ? Math.ceil(60*dt) : 1, Math.ceil(Math.abs(c.v) * dt / 2.5)), sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      const nx = c.x + Math.sin(c.h) * c.v * sdt, nz = c.z + Math.cos(c.h) * c.v * sdt;
      if (S.jet) {
        const status = moveJet(S.jet,c,nx,nz,sdt,flightClearance);
        if (status !== 'air') {
          endJet(status === 'recover');
          if (status === 'recover') toast('已回到安全落點',1400);
          else chime(330,440);
        }
        continue;
      }
      const stuck = blocked(c.x, c.z);   // never trap the car if it is already inside a footprint
      if (!stuck && blocked(nx, nz)) {
        if (Math.abs(c.v) > 36) { toast('碰！小心駕駛 🚧', 1200); S.bst.shake = Math.max(S.bst.shake, Math.min(1, Math.abs(c.v) / 120)); }
        B.lv = 0; B.t = 0;
        c.v *= -0.25;
        if (!blocked(nx, c.z)) c.x = nx; else if (!blocked(c.x, nz)) c.z = nz;
        break;
      }
      c.x = nx; c.z = nz;
    }
  }
  taxi.position.set(c.x, 0.2, c.z); taxi.rotation.y = c.h + (S.sprint ? c.steer * .18 : 0);
  taxi.rotation.z = -c.steer * Math.min(1, Math.abs(c.v) / 90) * 0.05;
  const lift = S.sprint ? height(S.sprint.air)/1000 : S.jet?.y ?? 0;
  if (S.sprint) flightPose(c,lift,S.sprint.air/flightTicks,S.sprint.spin);
  else if (S.jet) flightPose(c,lift,Math.min(1,S.jet.elapsed/1.45),S.jet.spin);
  for (const w of taxi.userData.wheels) w.rotation.x += c.v / SPEED_SCALE * dt / 0.36;
  taxi.userData.tailMat.emissiveIntensity = k.Space || thr < 0 ? 4 : 0.65 + S.tod;
  const speed = String(kmh(c.v));
  if ($('spd').textContent !== speed) $('spd').textContent = speed;
  // chase camera
  if (S.cam.userYawT > 0) S.cam.userYawT -= dt; else S.cam.yaw += (0 - S.cam.yaw) * Math.min(1, dt * 1.5);
  // boosting pulls the camera in low and leads it by the speed, so the taxi stays big on screen instead of running away
  const pitch = Math.max(0.08, S.cam.pitch - B.fx * 0.045), lead = c.v * 0.085;
  const yaw = c.h + Math.PI + S.cam.yaw, dist = S.cam.dist + Math.abs(c.v) * 0.05 * (1 - B.fx * 0.65);
  tmpV.set(c.x + Math.sin(yaw) * dist * Math.cos(pitch) + Math.sin(c.h) * lead, 2 + dist * Math.sin(pitch), c.z + Math.cos(yaw) * dist * Math.cos(pitch) + Math.cos(c.h) * lead);
  if (S.sprint) tmpV.y += lift*.75;
  if (S.jet) tmpV.y += lift + Math.min(10,lift*.24);
  camera.position.sub(S.shakeOff);   // take last frame's shake out before smoothing
  camera.position.lerp(tmpV, 1 - Math.pow(0.0005, dt));
  if (S.jet) camera.position.y = tmpV.y;
  if (!S.look) S.look = new THREE.Vector3(c.x, 2.2, c.z);
  S.look.lerp(tmpV2.set(c.x, 2.6 + lift, c.z), 1 - Math.pow(0.00002, dt));
  if (S.jet) S.look.y = 2.6+lift;
  camera.lookAt(S.look);
  // shake: a jolt on every stage change or crash, a steady rumble in stages Ⅱ and Ⅲ
  const amp = B.shake * 0.55 + (B.lv >= 2 ? (B.lv - 1) * 0.045 : 0);
  if (!calm.checked && amp > 0.004) {
    S.shakeOff.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
    camera.position.add(S.shakeOff); camera.rotateZ((Math.random() - 0.5) * amp * 0.06);
  } else S.shakeOff.set(0, 0, 0);
}
const _qd = new THREE.Quaternion(), _ed = new THREE.Euler();
function updateDrone(dt) {
  const k = S.keys, d = S.drone;
  const sp = (k.ShiftLeft || S.boost ? 3 : 1) * Math.max(40, d.pos.y * 0.9);
  const f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) + S.joy.y;
  const r = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0) + S.joy.x * (isTouch ? 0 : 1);
  if (isTouch) d.yaw -= S.joy.x * dt * 1.4;
  const u = (k.KeyE || k.PageUp ? 1 : 0) - (k.KeyQ || k.PageDown ? 1 : 0) + S.up - S.down;
  d.pos.x += (-Math.sin(d.yaw) * f + Math.cos(d.yaw) * r) * sp * dt;
  d.pos.z += (-Math.cos(d.yaw) * f - Math.sin(d.yaw) * r) * sp * dt;
  d.pos.y = THREE.MathUtils.clamp(d.pos.y + u * sp * dt, 6, 3500);
  _qd.setFromEuler(_ed.set(d.pitch, d.yaw, 0, 'YXZ'));
  if (S.blend !== undefined && S.blend < 1) {
    S.blend = Math.min(1, S.blend + dt / 1.2); const k = THREE.MathUtils.smootherstep(S.blend, 0, 1);
    camera.position.lerpVectors(S.blendFrom, d.pos, k); camera.position.y = THREE.MathUtils.lerp(S.blendFrom.y, d.pos.y, Math.sqrt(k));  // rise first, so the camera clears rooftops
    camera.quaternion.slerpQuaternions(S.blendQ, _qd, k);
  } else { camera.position.copy(d.pos); camera.quaternion.copy(_qd); }
  $('spd').textContent = Math.round(sp * Math.min(1, Math.hypot(f, r)) * 3.6);
}
function updatePlanes(t) {
  const fut = S.year > 0.5;
  planes.forEach((p, i) => {
    p.visible = !fut;
    if (fut) return;
    const ph = ((t / 46) + p.userData.phase) % 1;
    const dirn = i === 0 ? 1 : -1;
    // takeoff roll along runway then climb; landing mirrored
    const s = -R.L / 2 + ph * R.L * 3.2;
    let y = 3; if (s > R.L * 0.1) y = 3 + Math.pow((s - R.L * 0.1) / 30, 1.35);
    const ss = dirn > 0 ? s : -s;
    const tt = dirn > 0 ? 0 : 0;
    p.position.set(R.c[0] + ss * R.u[0] + tt * R.n[0], Math.min(y, 1600), R.c[1] + ss * R.u[1] + tt * R.n[1]);
    p.rotation.set(0, -R.ang + (dirn > 0 ? 0 : Math.PI), 0);
    p.rotateZ(y > 4 ? Math.min(0.22, (y - 3) / 300) : 0);
    if (i === 1) { // landing: run the same path backwards in time
      const ph2 = 1 - ph; const s2 = -R.L / 2 + ph2 * R.L * 3.2; let y2 = 3; if (s2 > R.L * 0.1) y2 = 3 + Math.pow((s2 - R.L * 0.1) / 30, 1.35);
      p.position.set(R.c[0] - s2 * R.u[0], Math.min(y2, 1600), R.c[1] - s2 * R.u[1]);
      p.rotation.set(0, -R.ang + Math.PI, 0); p.rotateZ(-Math.min(0.08, (y2 - 3) / 600));
    }
  });
}
function updateFutureLife(dt, t) {
  const ppl = future.userData.people;
  ppl.visible = S.year > .8 && camera.position.y < 260;
  if (ppl.visible) {
    let count = 0;
    const size = THREE.MathUtils.smoothstep(S.year,.8,1);
    for (const d of ppl.userData.data) {
      d.s = (d.s + d.v*dt + 1)%1;
      const idx = d.s*(d.path.length-1), a = d.path[Math.floor(idx)], b = d.path[Math.floor(idx)+1];
      const dx = b[0]-a[0], dz = b[1]-a[1], length = Math.hypot(dx,dz) || 1;
      const x = a[0]+dx*(idx%1)-dz/length*d.off, z = a[1]+dz*(idx%1)+dx/length*d.off;
      const dist = camera.position.distanceTo(_p.set(x,.2,z));
      if (dist>260 || nearCorridor(x,z,14)) continue;
      const k = size*(1-THREE.MathUtils.smoothstep(dist,175,260));
      _q.setFromAxisAngle(_s.set(0,1,0),Math.atan2(dx,dz)+(d.v<0 ? Math.PI : 0));
      _m.compose(_p,_q,_s.setScalar(Math.max(.001,k)));
      ppl.setMatrixAt(count,_m);
      ppl.setColorAt(count++,d.tint);
    }
    ppl.count=count;
    ppl.instanceMatrix.needsUpdate=true;
    if (ppl.instanceColor) ppl.instanceColor.needsUpdate=true;
  }
  const dr = future.userData.drones;
  if (dr && S.year > 0.05) {
    const [ax, az] = S.zoneCentres.ai;
    for (let i = 0; i < 40; i++) {
      const a = t * (0.15 + (i % 5) * 0.03) + i * 1.7, r = 120 + (i % 7) * 60;
      _m.compose(_p.set(ax + Math.cos(a) * r, 90 + (i % 9) * 22 + Math.sin(t + i) * 6, az + Math.sin(a) * r), _q.identity(), _s.setScalar(S.year)); dr.setMatrixAt(i, _m);
    }
    dr.instanceMatrix.needsUpdate = true;
  }
  if (aiTower) {
    aiTower.userData.rings.forEach((r, i) => r.rotation.z = t * (0.2 + i * 0.1) * (i % 2 ? -1 : 1));
    aiTower.userData.beam.material.opacity = (U.uReal.value ? .002 : .05) + S.tod * .22 * S.year;
  }
}

function updateEnvironment(dt) {
  // smooth year/time transitions
  const yr = S.year;
  S.year += (S.yearTarget - S.year) * Math.min(1, dt * (S.mode === 'cutscene' ? 0.35 : 0.9));
  if (Math.abs(S.yearTarget - S.year) < 0.002) S.year = S.yearTarget;
  U.uT.value = S.year;
  if (yr !== S.year || !S._futInit) {
    S._futInit = true;
    updateFutureBuildings(S.year); updateTrees(S.year);
    const fo = THREE.MathUtils.smoothstep(S.year, 0.05, 0.45);
    future.userData.plan.fade(fo);
    airport.traverse(o => { if (o.material) { o.material.transparent = true; o.material.opacity = 1 - fo; } });
    airport.visible = fo < 1; future.visible = S.year > 0.01;
    const y = $('yearNum'); const yy = Math.round(2026 + S.year * 7); y.textContent = yy; y.parentElement.classList.toggle('future', S.year > 0.5);
  }
  S.tod += (S.todTarget - S.tod) * Math.min(1, dt * 1.2);
  const n = S.tod; U.uNight.value = n;
  // sun: golden hour (mode 0), day (mode 2), night (mode 1)
  const elev = S.timeMode === 2 ? 58 : 11, az = 320;
  const phi = THREE.MathUtils.degToRad(90 - THREE.MathUtils.lerp(elev, -8, n)), th = THREE.MathUtils.degToRad(az);
  sun.setFromSphericalCoords(1, phi, th);
  const su = sky.material.uniforms; su.sunPosition.value.copy(sun); su.turbidity.value = 6; su.rayleigh.value = S.timeMode === 2 ? 1.2 : 2.2; su.mieCoefficient.value = 0.006; su.mieDirectionalG.value = 0.85;
  const golden = S.timeMode === 0 ? 1 : 0;
  dir.color.setHSL(0.09, golden ? 0.85 : 0.25, THREE.MathUtils.lerp(golden ? 0.72 : 0.92, 0.75, n));
  dir.intensity = THREE.MathUtils.lerp(golden ? 2.6 : 2.9, 0.35, n);
  hemi.intensity = THREE.MathUtils.lerp(1.05, 0.28, n);
  hemi.color.setHSL(0.6, 0.5, THREE.MathUtils.lerp(0.85, 0.35, n));
  renderer.toneMappingExposure = THREE.MathUtils.lerp(0.95, 0.75, n);
  scene.fog.color.setHSL(THREE.MathUtils.lerp(golden ? 0.08 : 0.58, 0.63, n), THREE.MathUtils.lerp(golden ? 0.45 : 0.3, 0.5, n), THREE.MathUtils.lerp(golden ? 0.78 : 0.84, 0.07, n));
  scene.fog.near = THREE.MathUtils.lerp(2600, 900, n); scene.fog.far = THREE.MathUtils.lerp(16000, 8000, n);
  if (U.uReal.value) {
    su.turbidity.value = 3.2;
    su.mieCoefficient.value = .004;
    dir.color.setHSL(.085, golden ? .68 : .2, golden ? .77 : .94);
    hemi.intensity = THREE.MathUtils.lerp(1.26,.36,n);
    renderer.toneMappingExposure = THREE.MathUtils.lerp(.87,.72,n);
    scene.fog.color.setHSL(golden ? .072 : .57,.27,THREE.MathUtils.lerp(.79,.065,n));
    scene.fog.near = THREE.MathUtils.lerp(550,340,n);
    scene.fog.far = THREE.MathUtils.lerp(9850,7000,n);
  }
  // Street-level haze hides the edge of the tile budget. Keep distant landmarks in aerial views.
  const streetView = S.mode === 'drive' && camera.position.y < 185;
  if (streetView) {
    // No pop into or out of the aerial fog profile at the top of a sustained jump.
    const rise = THREE.MathUtils.smoothstep(camera.position.y,35,185);
    scene.fog.near = THREE.MathUtils.lerp(U.uReal.value ? 130 : 700,scene.fog.near,rise);
    scene.fog.far = THREE.MathUtils.lerp(LOW ? 2100 : 3000,scene.fog.far,rise);
  }
  for (const tile of buildings.group.children) {
    const { center, radius } = tile.geometry.boundingSphere;
    tile.visible = !streetView || camera.position.distanceToSquared(center) < (scene.fog.far + radius) ** 2;
  }
  sky.visible = n < 0.97;
  scene.background = n > 0.5 ? new THREE.Color().setHSL(0.63, 0.55, 0.035) : null;
  stars.material.opacity = THREE.MathUtils.smoothstep(n, 0.5, 1);
  if (bloom) { bloom.strength = THREE.MathUtils.lerp(0.095, 0.14, n); bloom.threshold = THREE.MathUtils.lerp(1.1, 0.89, n); }
  street.lamp.material.emissiveIntensity = .7 + n * 3.5;
  taxi.userData.headMat.emissiveIntensity = 0.3 + n * 3; taxi.userData.signMat.emissiveIntensity = 0.6 + n * 2.5;
  if (future.userData.lampMat) future.userData.lampMat.emissiveIntensity = 0.2 + n * 2.5;
  if (future.userData.crownMat) future.userData.crownMat.emissiveIntensity = 0.6 + n * 2.2;
  // shadow camera follows the view focus
  const alt = Math.max(1, camera.position.y);
  updateRoads(alt, n);
  // Increase depth precision above the skyline without clipping nearby towers or the chase car.
  const near = THREE.MathUtils.clamp(Math.max(alt*.055, (alt-550)*.32),1,1200);
  if (Math.abs(camera.near - near) > 0.25) { camera.near = near; camera.updateProjectionMatrix(); }
  let fx, fz;
  if (S.mode === 'drive') { fx = S.car.x; fz = S.car.z; }
  else { camera.getWorldDirection(tmpV2); const tt = Math.min(2000, alt / Math.max(0.2, -tmpV2.y)); fx = camera.position.x + tmpV2.x * tt; fz = camera.position.z + tmpV2.z * tt; }
  const ext = THREE.MathUtils.clamp(alt * 1.6, 185, 2400);
  const sc = dir.shadow.camera;
  if (Math.abs(sc.right - ext) > ext * 0.15) { sc.left = sc.bottom = -ext; sc.right = sc.top = ext; sc.updateProjectionMatrix(); }
  const texel = (2 * sc.right) / dir.shadow.mapSize.x * 4;
  fx = Math.round(fx / texel) * texel; fz = Math.round(fz / texel) * texel;
  dir.position.set(fx + sun.x * 1500, Math.max(200, sun.y * 1500), fz + sun.z * 1500); dir.target.position.set(fx, 0, fz);
  // money counter: the AI cluster's projected output follows the year, counting up to 12 兆 as 2033 arrives
  S.moneyTarget = 12e12 * S.year;
  S.money += (S.moneyTarget - S.money) * Math.min(1, dt * 2);
  const money = S.money > 5e10 ? `估算產值 ${(S.money / 1e12).toFixed(2)} 兆` : '';
  if ($('money').textContent !== money) $('money').textContent = money;
}

function drawMinimap(D, fut) {
  const size = 1400, b = D.bounds; const W = b[2] - b[0], H = b[3] - b[1]; const sc = size / Math.max(W, H);
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  const X = (x) => (x - b[0]) * sc, Z = (z) => (z - b[1]) * sc;
  g.fillStyle = '#c9c4b8'; g.fillRect(0, 0, size, size);
  const poly = (pts, fill) => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))); g.closePath(); g.fillStyle = fill; g.fill(); };
  D.green.forEach(gr => poly(flatToPts(gr.c, D.scale), gr.k === 1 ? '#6f9a55' : '#9bc278'));
  waterRings.forEach(r => poly(r, '#5aa3c9'));
  g.fillStyle = '#a19d94';
  buildings.footprints.forEach(f => { if (fut && f.f === 1) return; poly(f.r, f.h > 45 ? '#8b95a0' : '#aaa59b'); });
  if (!fut) { poly(flatToPts(D.aerodrome, D.scale), '#a9c27e'); g.strokeStyle = '#2c2e31'; g.lineWidth = (R.w || 60) * sc; g.beginPath(); g.moveTo(X(R.a[0]), Z(R.a[1])); g.lineTo(X(R.b[0]), Z(R.b[1])); g.stroke(); }
  else {
    poly(flatToPts(D.future.park, D.scale), '#4f9e4a'); poly(flatToPts(D.future.ai, D.scale), '#e0c46a'); poly(flatToPts(D.future.live, D.scale), '#e9c9a0');
    (D.future.aiExtra || []).forEach(a => poly(flatToPts(a, D.scale), '#e0c46a'));
    D.future.lakes.forEach(l => poly(flatToPts(l, D.scale), '#5aa3c9'));
  }
  g.lineCap = 'round';
  roadLines.forEach(r => { if (r.k > 10) return; g.strokeStyle = r.k <= 2 ? '#fff6d6' : '#ffffff'; g.lineWidth = Math.max(1.4, r.w * sc * 1.2); g.beginPath(); r.pts.forEach((p, i) => i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))); g.stroke(); });
  if (fut) {
    const line = (arr, col) => { const p = flatToPts(arr.map(v => v * D.scale), D.scale); g.strokeStyle = col; g.lineWidth = 6; g.beginPath(); p.forEach((q, i) => i ? g.lineTo(X(q[0]), Z(q[1])) : g.moveTo(X(q[0]), Z(q[1]))); g.stroke(); };
    line(D.future.metroX, '#2bb8ff'); line(D.future.metroY, '#ff3d96');
    D.future.corridors.forEach(cc => line(cc.c, '#ffb000')); line(D.future.minzu, '#ffb000');
  }
  return { c, sc, b };
}
const radar = $('radarC').getContext('2d');
function updateRadar() {
  const mm = minimapImgs[S.year > 0.5 ? 1 : 0]; if (!mm) return;
  const W = 260, px = S.mode === 'drive' ? S.car.x : camera.position.x, pz = S.mode === 'drive' ? S.car.z : camera.position.z;
  const heading = S.mode === 'drive' ? S.car.h : S.drone.yaw + Math.PI;
  // radius shown, in metres (the map image has ~0.13 px per metre, so stay above ~1 km to keep it sharp)
  const range = S.mode === 'drive' ? 680 + Math.abs(S.car.v) * 5 : THREE.MathUtils.clamp(camera.position.y * 2.2, 1100, 4000);
  const k = (W / 2) / range / mm.sc;   // radar px per map-image px
  radar.save(); radar.fillStyle = '#1c2532'; radar.fillRect(0, 0, W, W);
  radar.translate(W / 2, W / 2); radar.rotate(heading + Math.PI);
  radar.scale(k, k);
  radar.drawImage(mm.c, -(px - mm.b[0]) * mm.sc, -(pz - mm.b[1]) * mm.sc);
  if (guides.visible) {
    radar.strokeStyle = '#ffb000'; radar.lineJoin = 'round'; radar.lineWidth = 5/k;
    radar.beginPath();
    for (const [x,z] of approach) radar.lineTo((x-px)*mm.sc,(z-pz)*mm.sc);
    radar.stroke();
  }
  radar.restore();
  // target blip
  const t = currentTarget();
  const toScreen = (x, z) => { const dx = x - px, dz = z - pz; const a = heading + Math.PI; const rx = dx * Math.cos(a) - dz * Math.sin(a), rz = dx * Math.sin(a) + dz * Math.cos(a); return [rx * (W / 2) / range, rz * (W / 2) / range]; };
  if (t) {
    let [sx, sz] = toScreen(t.x, t.z); const l = Math.hypot(sx, sz), m = W / 2 - 14; if (l > m) { sx *= m / l; sz *= m / l; }
    if (!guides.visible) {
      radar.strokeStyle = '#ffe765'; radar.lineWidth = 4; radar.setLineDash([8, 5]);
      radar.beginPath(); radar.moveTo(W / 2, W / 2); radar.lineTo(W / 2 + sx, W / 2 + sz); radar.stroke(); radar.setLineDash([]);
    }
    radar.fillStyle = '#ffcc00'; radar.strokeStyle = '#000'; radar.lineWidth = 3; radar.beginPath(); radar.arc(W / 2 + sx, W / 2 + sz, 10, 0, Math.PI * 2); radar.fill(); radar.stroke();
  }
  // player arrow
  radar.fillStyle = '#ffffff'; radar.strokeStyle = '#000'; radar.lineWidth = 2;
  radar.beginPath(); radar.moveTo(W / 2, W / 2 - 13); radar.lineTo(W / 2 + 9, W / 2 + 10); radar.lineTo(W / 2, W / 2 + 5); radar.lineTo(W / 2 - 9, W / 2 + 10); radar.closePath(); radar.fill(); radar.stroke();
  // north marker rotation
  const n = document.querySelector('#radar .n');
  n.style.left = (50 + Math.sin(heading + Math.PI) * 42) + '%';
  n.style.top = (50 - Math.cos(heading + Math.PI) * 42) + '%';
  const cue = $('navCue');
  cue.hidden = !t || S.mode !== 'drive';
  if (!cue.hidden) {
    cue.firstElementChild.style.transform = `rotate(${heading - Math.atan2(t.x - px, t.z - pz) - Math.PI/2}rad)`;
    cue.lastElementChild.textContent = Math.round(Math.hypot(t.x - px, t.z - pz)) + ' m';
  }
}

// ---------------- main loop ----------------
const clock = new THREE.Clock();
let lastRadar = -1, resolution = 1;
function loop() {
  requestAnimationFrame(loop);
  const elapsed = clock.getDelta(), dt = Math.min(0.05, elapsed), t = clock.elapsedTime;
  if (!S.ready || S.mode === 'intro' || document.hidden || (S.paused && !dirty)) return;
  if (!S.paused && quality.value === 'auto') {
    const next = adapt(Math.min(elapsed, 0.1));
    if (next !== resolution) { resolution = next; fitRenderer(next); }
  }
  dirty = false;
  U.uTime.value = t;
  if (!S.paused) {
    if (S.mode === 'drive') updateCar(dt);
    else if (S.mode === 'drone') updateDrone(dt);
    else if (S.mode === 'tour') updateTour(dt);
    else if (S.mode === 'cutscene') updateCutscene(dt);
    if (!S.sprint && (S.mode === 'drive' || S.mode === 'drone')) checkMission();
    if (S.race) updateRace(dt);
  }
  updateEnvironment(dt);
  jetHUD();
  updateStreetTrees();
  updateTraffic(dt);
  if (!S.sprint) updatePlanes(t);
  updateFutureLife(dt, t);
  if (ferris) ferris.userData.wheel.rotation.z = t * 0.05;
  updateBoostFx(dt);
  const cinematic = S.mode === 'tour' || S.mode === 'cutscene';
  const hasTarget = !!currentTarget();
  S.cpLabel.hidden = !hasTarget || cinematic;
  guides.visible = S.mode === 'drive' && S.mission === 0 && !S.race && !S.sprint && S.year < .5;
  checkpointMesh.visible = hasTarget && !cinematic;
  if (checkpointMesh.visible) { checkpointMesh.rotation.y = t; checkpointMesh.scale.setScalar(1 + Math.sin(t * 4) * 0.05); }
  taxi.visible = S.mode === 'drive';
  taxi.userData.shadow.visible = taxi.visible;
  if (!S.sprint) { camera.updateMatrixWorld(); updateLabels(); }
  if (!S.sprint && t - lastRadar > 1 / 24) { updateRadar(); lastRadar = t; }
  if (composer && quality.value !== 'low' && (quality.value === 'high' || S.tod > 0.25)) composer.render(); else renderer.render(scene, camera);
}
addEventListener('resize', () => {
  fitFov(); applyQuality();
  for (const label of labelsList) label.w = 0;
  renderer.setSize(innerWidth, innerHeight); if (composer) composer.setSize(innerWidth, innerHeight);
});

loop();
build().catch(err => { console.error(err); $('loadText').textContent = '載入失敗：' + err.message + '（請重新整理）'; });
window.__S = S; // debug handle
// scripted camera for screenshots / renders (used by tools/build/render.mjs)
window.__api = {
  year(y) { S.yearTarget = S.year = y; future.visible = y > 0; S._futInit = false; },
  time(m) { setTime(m); S.tod = S.todTarget; },
  drone(x, y, z, yaw, pitch) { S.mode = 'drone'; S.drone.pos.set(x, y, z); S.drone.yaw = yaw; S.drone.pitch = pitch; },
  look(x, y, z, tx, ty, tz) { S.mode = 'still'; camera.position.set(x, y, z); camera.lookAt(tx, ty, tz); },
  hud(on) { $('hud').style.display = on ? '' : 'none'; $('intro').hidden = true; },
  R, zones: () => S.zoneCentres,
  mission(i, cp = 0) { S.cpIndex = cp; setMission(i); },
  target: () => currentTarget(),
  blocked: (x, z) => blocked(x, z),
  streetTrees: () => street && { total: [...street.grid.values()].reduce((a, l) => a + l.length, 0), drawn: street.trunk.count },
  camera,
  wheelColor(c) { taxi.userData.wheels.forEach(w => { w.material = w.material.clone(); w.material.color.setHex(c); }); },
  cutscene() { transformCutscene(); },                 // demo recording (tools/build/record_demo.mjs)
  tour(t0 = 0) { startTour(); S.tour.t = t0; },
  race: () => S.race,
  step(n, dt, keys) { Object.assign(S.keys, keys || {}); for (let i = 0; i < n; i++) updateCar(dt); S.keys = {}; return { ...S.car }; },
};
