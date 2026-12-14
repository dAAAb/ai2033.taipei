// Geometry builders for the OSM-derived city (buildings, roads, water, green, airport) and the 2033 layout.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const U = {                       // shared animated uniforms
  uT: { value: 0 },                      // 0 = 2026, 1 = 2033
  uNight: { value: 0 },
  uReal: { value: 0 },
  uTime: { value: 0 },
};

// ---------- helpers ----------
export function ringsOf(flat, offsets, scale) {
  const out = [];
  for (let i = 0; i < offsets.length; i++) {
    const a = offsets[i], b = i + 1 < offsets.length ? offsets[i + 1] : flat.length;
    const r = [];
    for (let j = a; j < b; j += 2) r.push([flat[j] / scale, flat[j + 1] / scale]);
    out.push(r);
  }
  return out;
}
export const flatToPts = (f, s) => { const r = []; for (let j = 0; j < f.length; j += 2) r.push([f[j] / s, f[j + 1] / s]); return r; };
export function signedArea(r) { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
export function pointInRing(x, z, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], zi = r[i][1], xj = r[j][0], zj = r[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi)) c = !c;
  }
  return c;
}
function hash(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

// Flat polygon -> BufferGeometry at height y (faces up).
export function flatPolys(rings, y, colorFn) {
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  rings.forEach((r0, k) => {
    if (r0.length < 3) return;
    const r = signedArea(r0) > 0 ? r0 : r0.slice().reverse();
    const pts = r.map(p => new THREE.Vector2(p[0], p[1]));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch (e) { return; }
    const base = pos.length / 3;
    colorFn(c, k);
    for (const p of r) { pos.push(p[0], y, p[1]); col.push(c.r, c.g, c.b); }
    for (const t of tris) idx.push(base + t[0], base + t[2], base + t[1]);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Polyline -> mitered ribbon. attribute aRoad = (along metres, across 0..1, width)
export function ribbons(lines, y, widthFn, colorFn) {
  const pos = [], col = [], rd = [], idx = [];
  const c = new THREE.Color();
  lines.forEach((pts, k) => {
    if (pts.length < 2) return;
    const w = widthFn(k) / 2;
    colorFn(c, k);
    const yy = typeof y === 'function' ? y(k) : y;
    const base = pos.length / 3;
    let along = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let dx = b[0] - a[0], dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      let nx = -dz, nz = dx, m = 1;
      if (i > 0 && i < pts.length - 1) {
        const d1x = p[0] - a[0], d1z = p[1] - a[1], l1 = Math.hypot(d1x, d1z) || 1;
        const n1x = -d1z / l1, n1z = d1x / l1;
        const cos = nx * n1x + nz * n1z;
        m = Math.min(2.2, 1 / Math.max(0.45, cos));
      }
      if (i > 0) along += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      pos.push(p[0] + nx * w * m, yy, p[1] + nz * w * m, p[0] - nx * w * m, yy, p[1] - nz * w * m);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      rd.push(along, 0, w * 2, along, 1, w * 2);
      if (i > 0) { const v = base + i * 2; idx.push(v - 2, v, v - 1, v - 1, v, v + 1); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const normals = new Float32Array(pos.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  g.setAttribute('aRoad', new THREE.Float32BufferAttribute(rd, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setIndex(idx);
  return g;
}

// ---------- materials ----------
const WINDOW_GLSL = /* glsl */`
  float whash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;
// Patch a Lambert/Standard material: windows on walls, night emissive, 2026->2033 grow/sink per building.
export function patchBuildingMaterial(mat, { instanced = false, glass = false } = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = U.uT; sh.uniforms.uNight = U.uNight; sh.uniforms.uReal = U.uReal; sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uT; varying vec2 vWin; varying float vRoof; varying float vSeed; varying float vDistB; varying vec3 vToEye;
        ${instanced ? 'attribute vec3 aI;' : 'attribute float aWin; attribute vec4 aB;'}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${instanced ? `
          vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vec3 lp = position * sc;
          vWin = vec2(lp.x + lp.z + aI.y * 3.0, lp.y);
          vRoof = step(0.5, normal.y);
          vSeed = aI.x;
        ` : `
          float sink = aB.x > 0.5 && aB.x < 1.5 ? uT : 0.0;
          float grow = aB.x > 1.5 ? smoothstep(0.35, 1.0, uT) * aB.y / 50.0 : 0.0;
          transformed.y = transformed.y * (1.0 + grow) * (1.0 - sink) - sink * 4.0;
          vWin = vec2(aWin * 0.25, transformed.y);
          vRoof = step(0.5, normal.y);
          vSeed = aB.z / 255.0;
        `}`);
    sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvDistB = -mvPosition.z; vToEye = -mvPosition.xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uReal; uniform float uNight; uniform float uTime; varying vec2 vWin; varying float vRoof; varying float vSeed; varying float vDistB; varying vec3 vToEye; ${WINDOW_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float winMask = 0.0; float winRnd = 0.0;
        vec3 reflected = vec3(0.);
        if (uReal > .5) {
          float concrete = dot(diffuseColor.rgb,vec3(.22,.66,.12));
          diffuseColor.rgb = mix(vec3(concrete),diffuseColor.rgb,.74)*.91;
          diffuseColor.rgb *= 1.0 - vRoof*(.16+vSeed*.14);
        }
        if (vRoof < 0.5) {
          vec2 cell = vec2(vWin.x / ${glass ? '2.4' : '3.4'}, (vWin.y - 0.6) / 3.3);
          vec2 f = fract(cell); vec2 id = floor(cell);
          winMask = step(${glass ? '0.06' : '0.2'}, f.x) * step(f.x, ${glass ? '0.94' : '0.8'}) * step(0.22, f.y) * step(f.y, 0.86) * step(0.0, cell.y);
          winRnd = whash(id + vec2(floor(vSeed * 255.0 + 0.5), 11.0));
          vec2 pixel = max(fwidth(cell),vec2(.001));
          float detail = 1.0 - smoothstep(.27,.93,max(pixel.x,pixel.y));
          float reflection = smoothstep(0.0, 32.0, vWin.y) * .7 + .3 * f.y;
          vec3 pane = mix(vec3(.046,.083,.15),vec3(.32,.55,.75),reflection);
          pane += vec3(.15,.09,.04) * step(.7, winRnd);
          float sill = step(.12, f.y) * step(f.y,.20);
          if (uReal > .5) {
            // Floor slabs, mullions, recessed jambs and individual blinds. Distance
            // filtering keeps window grids from crawling during camera moves.
            vec2 uv = abs(f-.5);
            vec2 extent = mix(vec2(.35,.31),vec2(.47,.42),smoothstep(.45,.7,vSeed));
            vec2 frame = 1.-smoothstep(extent-pixel*.55,extent+pixel*.55,uv);
            float mullion = smoothstep(.012,.02+pixel.x,uv.x);
            winMask = frame.x*frame.y*mix(.22,1.,mullion)*step(0.,cell.y);
            vec3 eye = normalize(vToEye);
            float fresnel = pow(1.-clamp(abs(dot(normalize(vNormal),eye)),0.,1.),3.);
            float up = smoothstep(-.12,.36,-eye.y);
            float blind = step(.65,winRnd)*smoothstep(1.3-winRnd,1.34-winRnd,f.y);
            pane = mix(vec3(.033,.06,.076),vec3(.2,.33,.43),up);
            pane = mix(pane,vec3(.31,.29,.26),.65*blind);
            pane *= .65+.4*winRnd;
            reflected = (1.-uNight)*mix(vec3(.04,.074,.093),vec3(.32,.43,.56),up)*(.16+fresnel);
            sill = 1.-smoothstep(.045,.085+pixel.y,abs(f.y-.12));
            float seams = 1.-smoothstep(.01,.03+pixel.x,abs(f.x-.5));
            diffuseColor.rgb *= 1.-detail*(.31*sill+.12*seams);
            diffuseColor.rgb = mix(diffuseColor.rgb,pane,.36*(1.-detail));
          } else diffuseColor.rgb *= 1.0 - detail * sill * .19;
          diffuseColor.rgb = mix(diffuseColor.rgb, pane, winMask * detail * .93);
          diffuseColor.rgb *= mix(.52,1.0,smoothstep(0.0,6.0,vWin.y));
          winMask *= detail;
          ${instanced ? `
            if (uReal > .5) {
              // At a distance retain the large facade bays, not a grid of pinprick windows.
              float bay = vWin.x/9.6+vSeed;
              float level = vWin.y/14.4;
              float band = 1.-smoothstep(.01,.034+fwidth(level),abs(fract(level)-.5));
              float fin = 1.-smoothstep(.008,.028+fwidth(bay),abs(fract(bay)-.5));
              float blend = 1.-smoothstep(.16,.82,max(fwidth(bay),fwidth(level)));
              vec3 facade = ${glass ? 'mix(vec3(.026,.082,.114),vec3(.19,.34,.41),smoothstep(1.,115.,vWin.y))'
                : 'mix(vec3(.35,.315,.27),vec3(.49,.435,.37),vSeed)'};
              diffuseColor.rgb = mix(facade,diffuseColor.rgb,.18+.68*detail);
              diffuseColor.rgb *= 1.-blend*(band*.36+fin*.28);
              reflected += vec3(.08,.125,.16)*(.5+.5*sin(bay*3.14))*blend*(1.-uNight);
              diffuseColor.rgb *= .65+.35*smoothstep(0.,12.,vWin.y);
            }
          ` : ''}
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float lit = winMask * .78 * step(${glass ? '0.35' : '0.5'}, winRnd) * uNight;
        vec3 wc = mix(vec3(1.0, 0.78, 0.45), vec3(0.7, 0.85, 1.0), step(0.82, winRnd));
        totalEmissiveRadiance += reflected * winMask;
        totalEmissiveRadiance += lit * wc * ${glass ? '1.1' : '0.95'};
        totalEmissiveRadiance += (1.0 - vRoof) * uNight * diffuseColor.rgb * 0.05;`);
  };
  mat.customProgramCacheKey = () => 'bld' + (instanced ? 'I' : '') + (glass ? 'G' : '');
  return mat;
}

// depth material that applies the same grow/sink so shadows match
export function buildingDepthMaterial() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uT = U.uT;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uT; attribute vec4 aB;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float sink = aB.x > 0.5 && aB.x < 1.5 ? uT : 0.0;
        float grow = aB.x > 1.5 ? smoothstep(0.35, 1.0, uT) * aB.y / 50.0 : 0.0;
        transformed.y = transformed.y * (1.0 + grow) * (1.0 - sink) - sink * 4.0;`);
  };
  return m;
}

export function patchRoadMaterial(mat, runway = false, corridor = false) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = U.uNight; sh.uniforms.uReal = U.uReal;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRoad; varying vec3 vPave; varying vec3 vRoad; varying float vDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad; vPave = position;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvDist = -mvPosition.z;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uReal; uniform float uNight; varying vec3 vPave; varying vec3 vRoad; varying float vDist;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float w = vRoad.z; float a = vRoad.y; float s = vRoad.x;
        ${corridor ? `
          // The 24 m carriageway and both 1.5 m shoulders occupy one ribbon.
          // Use the padded cross-section to compute fractional pixel coverage.
          float across = (a-.5)*w;
          float footprint = clamp(fwidth(across),.01,32.);
          float d = abs(across);
          float total = clamp((13.5-d)/footprint+.5,0.,1.) - clamp((-13.5-d)/footprint+.5,0.,1.);
          float inside = clamp((12.-d)/footprint+.5,0.,1.) - clamp((-12.-d)/footprint+.5,0.,1.);
          float shoulder = 1.-inside/max(.001,total);
          diffuseColor.a *= total;
          w = 24.; a = .5 + across/w;
        ` : ''}
        float near = 1.0 - smoothstep(${runway ? '600.0' : '160.0'}, ${runway ? '1800.0' : '420.0'}, vDist);
        // Fine aggregate and broad tyre wear, anchored to the road even while turning.
        vec2 grit = floor(vec2(a*w,s)*16.0);
        float grain = fract(52.982 * fract(dot(grit,vec2(.06711,.00584))));
        float px = max(.001,fwidth(a)*w);
        float tracks = sin(a*w*1.84);
        float wear = mix(tracks*tracks,.5,smoothstep(.2,1.3,px));
        diffuseColor.rgb *= 1.36 + (grain-.5)*.47*(1.0-smoothstep(8.,52.,vDist)) + wear*.16;
        float edge = (1.-smoothstep(.6-px*.5,.6+px*.5,min(a,1.-a)*w))*step(9.,w);
        float lanes = max(1.,floor(w / 3.4));
        float lane = abs(fract(a * lanes) - 0.5)*w/lanes;
        float dash = (1.-smoothstep(.12-px*.5,.12+px*.5,lane))*min(1.,.24/px)
          * step(.5,fract(s/9.))*step(9.,w)*step(.12,a)*step(a,.88);
        if (uReal > .5) {
          // Grazing-angle sheen breaks up over patches of worn asphalt.
          vec3 eye = normalize(cameraPosition-vPave);
          float grazing = pow(1.-clamp(eye.y,0.,1.),5.);
          float dampness = .5+.26*sin(s*.36+sin(a*w*2.))+.24*sin(a*w*6.+s*.23);
          float wet = grazing * (.2+.8*dampness) * (1.-smoothstep(90.,400.,vDist));
          diffuseColor.rgb *= .82 + .24*wear;
          diffuseColor.rgb += vec3(.078,.11,.15)*wet;
        }
        ${runway ? `
          float guides = 1.0 - smoothstep(.0,.012,abs(abs(a-.5)-.4));
          float strip = 1.0 - smoothstep(.0,.03,abs(abs(a-.5)-.4));
          diffuseColor.rgb += vec3(.01,.04,.12) * uNight;
          float centre = (1.-smoothstep(.012-px*.5/w,.012+px*.5/w,abs(a-.5))) * step(0.45, fract(s / 60.0));
          float thr = (step(s, 60.0) + step(vRoad.x, 0.0)) * step(0.5, fract(a * 12.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95), clamp(centre + edge, 0.0, 1.0) * near);
        ` : `
          float yellow = (1.-smoothstep(.35-px*.5,.35+px*.5,abs(a-.5)*w))*min(1.,.7/px) * step(14.0, w);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92), clamp(edge * 0.8 + dash * 0.9, 0.0, 1.0) * near);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.75, 0.2), yellow * near);
          ${corridor ? `
            vec3 kerb = mix(vec3(.99,.58,.04),vec3(.31,.306,.288),uReal);
            kerb *= 1.-.26*step(12.9,d)*(1.-smoothstep(.1,1.,footprint));
            diffuseColor.rgb = mix(diffuseColor.rgb,kerb,shoulder);
          ` : ''}
        `}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${runway ? `totalEmissiveRadiance += uNight*vec3(.02,.63,1.4)*(guides+strip*.24)*near;` : ''}
        float pool = .5 + .5*cos(s*.21)*(1.-smoothstep(3.,13.,fwidth(s)));
        if (uReal > .5) {
          float streak = exp(-.95*abs(min(a,1.-a)*w-1.9))*(1.-smoothstep(40.,230.,vDist));
          totalEmissiveRadiance += uNight * vec3(.44,.23,.08)*streak*pool;
        }
        totalEmissiveRadiance += uNight * mix(vec3(.018,.033,.066),vec3(.14,.083,.035), pool*pool) * step(9.0,w);`);
  };
  mat.customProgramCacheKey = () => 'road' + (runway ? 'R' : corridor ? 'C' : '');
  return mat;
}

export function waterMaterial() {
  const m = new THREE.MeshPhongMaterial({ color: 0x2d6e8e, specular: 0xbfe6ff, shininess: 90, transparent: true, opacity: 0.94 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime; sh.uniforms.uNight = U.uNight; sh.uniforms.uReal = U.uReal;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uReal; uniform float uNight; varying vec3 vWP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (uReal > .5) {
          float angle = normalize(cameraPosition-vWP).y;
          diffuseColor.rgb = mix(vec3(.25,.41,.48),vec3(.026,.108,.113),smoothstep(.02,.73,angle));
        }`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        vec2 q = vWP.xz * 0.045;
        float wv = sin(q.x * 3.1 + uTime * 1.3) * cos(q.y * 2.7 - uTime * 1.1) + sin((q.x + q.y) * 5.3 + uTime * 2.0) * 0.5;
        float ripple = (1.-smoothstep(.2,1.,length(fwidth(q)))) * mix(.07,.036,uReal);
        normal = normalize(normal + vec3(wv, 0.0, cos(q.y * 3.3 + uTime)) * ripple);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.02,0.05,0.09) * (1.0 - uNight);');
  };
  return m;
}

// ---------- buildings ----------
const PALETTE = [0xe9e4da, 0xd8d2c4, 0xc9c2b4, 0xbfb8ad, 0xd9c7b0, 0xc7b39a, 0xb8a58e, 0xe2d9cb, 0xa9a39a, 0xcfd3d6, 0xb9c2c9, 0xd6cfc0];
const TALL = [0x9fb4c4, 0x8ea6b8, 0xa8b7c2, 0x7f97aa, 0xb6c3cc];
export function buildBuildings(D, limit = Infinity, tileSize = 900) {
  const S = D.scale, B = D.buildings;
  const n = Math.min(B.h.length, limit);
  const tiles = new Map();
  const footprints = [];   // for collisions
  let ptr = 0;
  for (let i = 0; i < n; i++) {
    const np = B.n[i];
    let r = [], x = 0, z = 0;
    for (let j = 0; j < np; j++) { x += B.c[ptr++]; z += B.c[ptr++]; r.push([x / S, z / S]); }
    if (r.length < 3) continue;
    if (signedArea(r) < 0) r.reverse();
    let cx = 0, cz = 0; for (const p of r) { cx += p[0]; cz += p[1]; } cx /= r.length; cz /= r.length;
    const key = Math.floor(cx / tileSize) + ',' + Math.floor(cz / tileSize);
    if (!tiles.has(key)) tiles.set(key, []);
    const g = B.g[i] / 10;
    tiles.get(key).push({ r, h: B.h[i], f: B.f[i], g, seed: hash(i), cx, cz });
    let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (const p of r) { if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0]; if (p[1] < minz) minz = p[1]; if (p[1] > maxz) maxz = p[1]; }
    footprints.push({ r, f: B.f[i], h: B.h[i], growth: g, minx, maxx, minz, maxz });
  }
  const mat = patchBuildingMaterial(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const depth = buildingDepthMaterial();
  const group = new THREE.Group();
  const col = new THREE.Color(), roofC = new THREE.Color();
  for (const [key, list] of tiles) {
    let nv = 0; for (const b of list) nv += b.r.length * 4 + b.r.length;
    const P = new Float32Array(nv * 3), N = new Int8Array(nv * 3), C = new Uint8Array(nv * 3), W = new Uint16Array(nv), A = new Uint8Array(nv * 4);
    const idx = [];
    let v = 0;
    for (const b of list) {
      const { r, h, f, g, seed } = b;
      const tall = h > 45;
      col.setHex(tall ? TALL[Math.floor(seed * TALL.length)] : PALETTE[Math.floor(seed * PALETTE.length)]);
      col.offsetHSL(0, 0, (hash(seed * 99) - 0.5) * 0.06);
      if (f === 1) col.lerp(new THREE.Color(0xd0d4d8), 0.5);
      roofC.copy(col).multiplyScalar(0.78);
      const cR = Math.round(col.r * 255), cG = Math.round(col.g * 255), cB = Math.round(col.b * 255);
      let per = 0;
      for (let i = 0; i < r.length; i++) {
        const p = r[i], q = r[(i + 1) % r.length];
        const dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz) || 1;
        const nx = dz / len, nz = -dx / len;
        const quad = [[p[0], 0, p[1], per], [q[0], 0, q[1], per + len], [q[0], h, q[1], per + len], [p[0], h, p[1], per]];
        for (const qv of quad) {
          P[v * 3] = qv[0]; P[v * 3 + 1] = qv[1]; P[v * 3 + 2] = qv[2];
          N[v * 3] = Math.round(nx * 127); N[v * 3 + 1] = 0; N[v * 3 + 2] = Math.round(nz * 127);
          C[v * 3] = cR; C[v * 3 + 1] = cG; C[v * 3 + 2] = cB;
          W[v] = Math.min(65535, Math.round(qv[3] * 4));
          A[v * 4] = f; A[v * 4 + 1] = Math.round(g * 50); A[v * 4 + 2] = Math.round(seed * 255);
          v++;
        }
        const b0 = v - 4; idx.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2);
        per += len;
      }
      const rb = v;
      for (const p of r) {
        P[v * 3] = p[0]; P[v * 3 + 1] = h; P[v * 3 + 2] = p[1];
        N[v * 3 + 1] = 127;
        C[v * 3] = Math.round(roofC.r * 255); C[v * 3 + 1] = Math.round(roofC.g * 255); C[v * 3 + 2] = Math.round(roofC.b * 255);
        W[v] = 0;
        A[v * 4] = f; A[v * 4 + 1] = Math.round(g * 50); A[v * 4 + 2] = Math.round(seed * 255);
        v++;
      }
      let tris = [];
      try { tris = THREE.ShapeUtils.triangulateShape(r.map(p => new THREE.Vector2(p[0], p[1])), []); } catch (e) { }
      for (const t of tris) idx.push(rb + t[0], rb + t[2], rb + t[1]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3, true));
    geo.setAttribute('color', new THREE.BufferAttribute(C, 3, true));
    geo.setAttribute('aWin', new THREE.BufferAttribute(W, 1));
    geo.setAttribute('aB', new THREE.BufferAttribute(A, 4));
    geo.setIndex(idx.length > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    // enlarge bounds so grown buildings are not culled
    geo.boundingSphere.radius += 60;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = 'tile:' + key;
    group.add(mesh);
  }
  return { group, footprints, material: mat };
}

// ---------- generic low-poly props ----------
export function makeTreeGeometries() {
  const trunk = new THREE.CylinderGeometry(0.17, 0.26, 2.4, 5, 1, true); trunk.translate(0, 1.2, 0);
  const crownA = new THREE.IcosahedronGeometry(1, 0); crownA.scale(1.6, 1.5, 1.6); crownA.translate(0, 3.6, 0);
  // Subtle leaf colour gradient baked into the shared geometry.
  const pos = crownA.attributes.position, tint = [];
  for (let i = 0; i < pos.count; i++) {
    const v = (pos.getY(i) - 2) / 3;
    tint.push(.45 + v, .55 + v * .8, .7 + v * .45);
  }
  crownA.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  const crownB = new THREE.ConeGeometry(1.5, 4.2, 6); crownB.translate(0, 4.2, 0);
  return { trunk, crownA, crownB };
}

export function makePlane() {
  const g = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({ color: 0xf4f6f8 });
  const tailM = new THREE.MeshLambertMaterial({ color: 0x1f5fa8 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x33373d });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 34, 10), white); body.rotation.z = Math.PI / 2; g.add(body);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(2, 10, 8), white); nose.position.x = 17; nose.scale.set(1.6, 1, 1); g.add(nose);
  const tailc = new THREE.Mesh(new THREE.ConeGeometry(2, 7, 10), white); tailc.rotation.z = Math.PI / 2; tailc.position.x = -20; g.add(tailc);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(7, 0.5, 34), white); wing.position.set(1, -0.6, 0); g.add(wing);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(4, 0.4, 12), white); stab.position.set(-20, 0.6, 0); g.add(stab);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(5, 7, 0.5), tailM); fin.position.set(-20, 4, 0); g.add(fin);
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 4, 8), dark); e.rotation.z = Math.PI / 2; e.position.set(3, -2, s * 7); g.add(e); }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function makeTaxi() {
  const g = new THREE.Group();
  const yellow = new THREE.MeshStandardMaterial({ color: 0xffae00, roughness: 0.24, metalness: 0.38 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x182c4d, roughness: 0.16, metalness: 0.65 });
  const black = new THREE.MeshLambertMaterial({ color: 0x151c2a });
  const silver = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 0.8, roughness: 0.25 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2c0 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xaa0010, emissive: 0xff1015 });
  const signMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffc029 });
  // Horizontal octagons define the sill, shoulders, boot, windscreen and roof.
  // Merge the fixed parts by paint so additional details don't each cost a draw call.
  const parts = new Map();
  function part(mat, geo) {
    if (!parts.has(mat)) parts.set(mat, []);
    parts.get(mat).push(geo);
  }
  function box(mat, w, h, d, x, y, z) {
    part(mat, new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed().deleteAttribute('uv'));
  }
  function shell(mat, rows) {
    const p = [];
    let prev;
    for (const [y, x, rear, front] of rows) {
      const row = [[-x+.16,y,rear],[x-.16,y,rear],[x,y,rear+.16],[x,y,front-.16],
        [x-.16,y,front],[-x+.16,y,front],[-x,y,front-.16],[-x,y,rear+.16]];
      if (prev) for (let i = 0; i < 8; i++) {
        const j = (i+1)%8;
        p.push(...prev[i], ...row[i], ...row[j], ...prev[i], ...row[j], ...prev[j]);
      }
      prev = row;
    }
    for (let i = 1; i < 7; i++) p.push(...prev[0], ...prev[i+1], ...prev[i]);
    const geo = new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(p,3));
    geo.computeVertexNormals();
    part(mat, geo);
  }
  shell(yellow, [[.28,.89,-2.15,2.15],[.56,.99,-2.29,2.3],[.96,.97,-2.26,2.18],[1.09,.9,-2.1,1.5]]);
  shell(glass, [[1.09,.9,-1.89,1.42],[1.65,.73,-1.07,.58]]);
  shell(yellow, [[1.65,.745,-1.1,.62],[1.72,.69,-.98,.52]]);
  box(black,1.6,.2,.12,0,.39,-2.22);
  box(silver,1.55,.035,.05,0,.54,-2.29);
  box(black,1.68,.19,.08,0,.865,-2.26);
  box(tailMat,1.6,.035,.04,0,.91,-2.31);
  box(signMat,.91,.24,.28,0,1.85,-.08);
  const wheels = [];
  for (const side of [-1,1]) {
    box(headMat,.53,.13,.16,.61*side,.87,2.17);
    box(tailMat,.48,.075,.06,.59*side,.82,-2.31);
    box(tailMat,.08,.15,.06,.79*side,.85,-2.31);
    box(yellow,.24,.13,.23,.99*side,1.21,.85);
    box(black,.045,.52,.1,.83*side,1.34,-.28);
    box(black,.04,.08,2.15,.98*side,.52,0);
    for (const z of [-1.46,1.46]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(.37,.37,.24,20), black);
      w.rotation.z = Math.PI/2; w.position.set(.925*side,.38,z); g.add(w); wheels.push(w);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(.225,.225,.04,12), silver);
      hub.position.y = -side*.125; w.add(hub);
    }
  }
  for (const [mat, geos] of parts) g.add(new THREE.Mesh(mergeGeometries(geos),mat));
  function decal(text, width, height, y, z, bg) {
    const c = document.createElement('canvas'); c.width=256; c.height=64;
    const ctx = c.getContext('2d');
    ctx.fillStyle=bg; ctx.fillRect(0,0,256,64);
    ctx.fillStyle='#081224'; ctx.font='900 58px sans-serif'; ctx.textAlign='center';
    ctx.fillText(text,128,53,241);
    const map = new THREE.CanvasTexture(c); map.colorSpace=THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshBasicMaterial({map,toneMapped:false}));
    plate.rotation.y=Math.PI; plate.position.set(0,y,z); g.add(plate);
  }
  decal('TAXI',.91,.24,1.85,-.225,'#ffd44d');
  decal('TPE-2033',.59,.16,.665,-2.30,'#eeeeed');
  // Contact shadow also anchors the car when the phone isn't drawing shadow maps.
  const canvas = document.createElement('canvas'); canvas.width=canvas.height=64;
  const ctx = canvas.getContext('2d'), fade = ctx.createRadialGradient(32,32,10,32,32,32);
  fade.addColorStop(0,'#000e'); fade.addColorStop(1,'#0000');
  ctx.fillStyle=fade; ctx.fillRect(0,0,64,64);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.8,6.8),
    new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2; shadow.position.y=.04; g.add(shadow);
  g.userData = { wheels, headMat, tailMat, signMat, shadow };
  return g;
}


export function makeTaipei101() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x5f8c8a, roughness: 0.25, metalness: 0.55, emissive: 0x0b3a3a, emissiveIntensity: 0.2 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(62, 90, 62), m); base.position.y = 45; g.add(base);
  let y = 90;
  for (let i = 0; i < 8; i++) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(30, 22, 31, 4, 1), m);
    seg.rotation.y = Math.PI / 4; seg.position.y = y + 15.5; g.add(seg); y += 31;
  }
  const top = new THREE.Mesh(new THREE.BoxGeometry(24, 30, 24), m); top.position.y = y + 15; g.add(top); y += 30;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 2.5, 60, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0.3 }));
  spire.position.y = y + 30; g.add(spire);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData.mat = m;
  return g;
}

export function makeGrandHotel() {
  const g = new THREE.Group();
  const red = new THREE.MeshLambertMaterial({ color: 0xb52a1e });
  const roof = new THREE.MeshLambertMaterial({ color: 0xd9a520 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(160, 50, 40), red); body.position.y = 25; g.add(body);
  for (let i = 0; i < 2; i++) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(4, 52, 22, 4, 1), roof); r.rotation.y = Math.PI / 4; r.scale.set(2.1, 1, 0.75);
    r.position.y = 61 + i * 14; r.scale.multiplyScalar(1 - i * 0.3); g.add(r);
  }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function makeFerrisWheel() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0xff4fa3, emissive: 0xff2a8a, emissiveIntensity: 0.3, roughness: 0.4 });
  const wheel = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(35, 0.9, 6, 48), m); wheel.add(ring);
  for (let i = 0; i < 12; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.6, 70, 0.6), m); s.rotation.z = i * Math.PI / 12; wheel.add(s);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshLambertMaterial({ color: [0xffd23f, 0x4fc3ff, 0x9cff57][i % 3] }));
    const a = i * Math.PI / 6; cab.position.set(Math.cos(a) * 35, Math.sin(a) * 35, 0); wheel.add(cab);
  }
  wheel.position.y = 70; g.add(wheel);
  const leg = new THREE.Mesh(new THREE.BoxGeometry(2, 72, 2), m);
  for (const s of [-1, 1]) { const l = leg.clone(); l.position.set(s * 12, 36, 0); l.rotation.z = s * 0.17; g.add(l); }
  g.userData.wheel = wheel; g.userData.mat = m;
  return g;
}

export { mergeGeometries };
