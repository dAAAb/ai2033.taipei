// Long-distance roads use the same centre lines and class order as the driveable mesh.
// Filter coverage in texture space instead of sampling subpixel triangles against the ground.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function aerialRoads(world, streets, order, roads, palette, bounds, size) {
  const [x0,z0,x1,z1] = bounds;
  const span = Math.max(x1-x0, z1-z0) + 128;
  const cx = (x0+x1)/2, cz = (z0+z1)/2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.translate(size/2, size/2);
  ctx.scale(size/span, size/span);
  ctx.translate(-cx, -cz);
  ctx.lineJoin = ctx.lineCap = 'round';
  let kind = -1;
  for (const i of order) {
    const {pts,k,w} = roads[i];
    if (!pts.length) continue;
    if (k !== kind) {
      if (kind >= 0) ctx.stroke();
      kind = k;
      ctx.beginPath();
      ctx.strokeStyle = '#' + new THREE.Color(palette[k]).multiplyScalar(1.44).getHexString(THREE.LinearSRGBColorSpace);
      ctx.lineWidth = w;
    }
    ctx.moveTo(...pts[0]);
    for (let j = 1; j < pts.length; j++) ctx.lineTo(...pts[j]);
  }
  ctx.stroke();
  const map = new THREE.CanvasTexture(canvas);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 2;
  const mat = new THREE.MeshLambertMaterial({
    map, transparent:true, depthWrite:false, polygonOffset:true,
    polygonOffsetFactor:-1, polygonOffsetUnits:-13,
  });
  // Preserve street colour at fractional coverage. Transparent canvas pixels
  // otherwise contribute black at every mip level.
  map.premultiplyAlpha = true;
  mat.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
      vec4 road = texture2D(map,vMapUv);
      diffuseColor.rgb *= road.rgb / max(.001,road.a);
      diffuseColor.a *= road.a;`);
  };
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(span,span),mat);
  sheet.position.set(cx,.14,cz);
  sheet.rotation.x = -Math.PI/2;
  sheet.receiveShadow = true;
  world.add(sheet);
  // Draw before the future park and translucent game effects.
  streets.renderOrder = -30;
  sheet.renderOrder = -20;
  return (alt, night) => {
    const blend = THREE.MathUtils.smoothstep(alt, 380, 950);
    streets.visible = blend < 1;
    sheet.visible = blend > 0;
    if (!sheet.visible && !streets.material.transparent) return;
    mat.emissive.setRGB(.027*night,.033*night,.046*night);
    mat.opacity = Math.min(1, blend * 1.45);
    streets.material.opacity = 1 - THREE.MathUtils.smoothstep(blend,.45,1);
    const fading = streets.material.opacity < 1;
    if (fading !== streets.material.transparent) {
      streets.material.transparent = fading;
      streets.material.needsUpdate = true;
    }
  };
}

// Continuous, overlapping ridgelines behind the city, with height-dependent vegetation.
export function mountainRange() {
  const layers = [];
  for (let j = 0; j < 3; j++) {
    const mesh = new THREE.PlaneGeometry(1,1,300,16);
    const pos = mesh.attributes.position, colours = [];
    for (let i = 0; i < pos.count; i++) {
      const a = pos.getX(i)*Math.PI*2, t = .5 + pos.getY(i);
      const radius = 5000 + j*2550 + t*4400 + 420*Math.sin(5*a+j);
      const peak = 1-.37*Math.max(0,Math.cos(a)) + .15*Math.sin(4*a+j);
      const rough = .19*Math.sin(a*7+j) + .12*Math.sin(a*15+j+t*4)
        + .07*Math.cos(a*29+5*t) + .038*Math.sin(a*67+11*t) + .023*Math.sin(a*124+17*t);
      const h = (540+j*400) * peak * (1+rough) * Math.pow(Math.sin(Math.PI*t),1.4);
      pos.setXYZ(i, Math.sin(a)*radius, h-25, Math.cos(a)*radius);
      const level = .68 + .52*t + rough*.68 + .13*Math.sin(a*75-t*19+j);
      colours.push((.09+j*.05)*level, (.19+j*.04)*level, (.15+j*.07)*level);
    }
    mesh.computeVertexNormals();
    mesh.setAttribute('color',new THREE.Float32BufferAttribute(colours,3));
    layers.push(mesh);
  }
  return new THREE.Mesh(mergeGeometries(layers), new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide}));
}

// Three intersecting branch layers share one cutout texture. Directional shading
// is baked into the leaves, so smaller devices do not need a shadow pass.
export function canopy(capacity) {
  const c = document.createElement('canvas');
  c.width = c.height = 384;
  const g = c.getContext('2d');
  let seed = 781;
  const rng = () => ((seed = Math.imul(1664525,seed)+1013904223 >>> 0) / 4294967296);
  const clusters = [];
  g.strokeStyle = '#684733';
  for (let i=0;i<52;i++) {
    const a = rng()*2*Math.PI, r = Math.sqrt(rng())*141;
    const x = 192+r*Math.sin(a), y = 157+r*.79*Math.cos(a);
    clusters.push([x,y]);
    g.lineWidth = 2+rng()*4;
    g.beginPath();
    g.moveTo(192,371);
    g.quadraticCurveTo(192,264,x,y);
    g.stroke();
  }
  for (const [x,y] of clusters.sort((a,b)=>b[1]-a[1])) {
    for (let i=0;i<155;i++) {
      const a = rng()*Math.PI*2, r = Math.sqrt(rng())*42;
      const dy = r*Math.cos(a);
      const v = Math.min(255,Math.floor(153-y*.32+111*rng()-dy*1.35));
      g.fillStyle = 'rgb('+v+','+v+','+Math.round(v*.88)+')';
      g.beginPath();
      g.ellipse(x+r*Math.sin(a),y+dy,3+rng()*6,2+rng()*3,a,0,2*Math.PI);
      g.fill();
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const layers = [0,1,2].map(i => new THREE.PlaneGeometry(5.1,5).rotateX(.08).rotateY(i*Math.PI/3).translate(0,3.83,0));
  const material = new THREE.MeshLambertMaterial({map, alphaTest:.4, side:THREE.DoubleSide, emissive:0x050803});
  // Shade the canopy as one volume so the intersecting layers have no dark seams.
  material.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      normal = normalize(mat3(viewMatrix)*vec3(0.,1.,0.));`);
  };
  return new THREE.InstancedMesh(mergeGeometries(layers),material,capacity);
}

export function treeShade(capacity) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), fade = g.createRadialGradient(32,32,0,32,32,32);
  fade.addColorStop(0,'#080e16bc');
  fade.addColorStop(.22,'#080e1666');
  fade.addColorStop(1,'#080e1600');
  g.fillStyle=fade; g.fillRect(0,0,64,64);
  const mat = new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false});
  return new THREE.InstancedMesh(new THREE.PlaneGeometry(7,7).rotateX(-Math.PI/2).translate(0,.04,0),mat,capacity);
}

// Mipmapped paving with staggered joints and aggregate at street level.
export function pavers() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle='#858685'; g.fillRect(0,0,512,512);
  for (let j=0;j<16;j++) for (let i=-1;i<16;i++) {
    const v = 171 + Math.floor(Math.random()*21);
    g.fillStyle='rgb('+(v+4)+','+v+','+(v-3)+')';
    g.fillRect(i*32+(j%2)*16,j*32,31,31);
  }
  const img = g.getImageData(0,0,512,512);
  for (let i=0; i<img.data.length; i+=4) {
    const d = Math.random()*36-18;
    for (let k=0;k<3;k++) img.data[i+k] += d;
  }
  g.putImageData(img,0,0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(6000);
  map.anisotropy=4;
  return map;
}

export function atmosphere(sky, U) {
  Object.assign(sky.material.uniforms, {uReal:U.uReal,uTime:U.uTime});
  sky.material.fragmentShader = `
    uniform float uReal;
    uniform float uTime;
    float cloudHash(vec2 p) {
      vec3 q = fract(p.xyx * .1031);
      q += dot(q,q.yzx+33.33);
      return fract((q.x+q.y)*q.z);
    }
    float noise2(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f*f*(3.-2.*f);
      return mix(mix(cloudHash(i),cloudHash(i+vec2(1,0)),f.x),
        mix(cloudHash(i+vec2(0,1)),cloudHash(i+vec2(1)),f.x),f.y);
    }` + sky.material.fragmentShader.replace('gl_FragColor = vec4( retColor, 1.0 );', `
    float dusk = 1.0 - smoothstep(.21,.75,vSunDirection.y);
    vec3 gradient = mix(vec3(2.0,.68,.28),vec3(.055,.22,.54),smoothstep(.0,.48,direction.y));
    if (uReal > .5) {
      float glow = pow(max(0.,dot(direction,vSunDirection)),16.);
      vec2 p = direction.xz / max(.06,direction.y+.12) * 2.4 + uTime*.006;
      p.y *= 1.7;
      float cloud = .54*noise2(p)+.26*noise2(2.16*p)+.14*noise2(5.4*p)+.06*noise2(12.*p);
      float cover = smoothstep(.44,.72,cloud)*smoothstep(.01,.17,direction.y);
      vec3 overcast = mix(vec3(1.6,1.74,1.86),vec3(.86,.56,.41),dusk);
      overcast *= 1.5-.95*cloud;
      overcast += vec3(1.6,1.,.58)*glow;
      vec3 haze = mix(vec3(1.22,1.45,1.7),vec3(1.25,.83,.56),dusk);
      retColor = mix(retColor*.97,gradient,dusk*.28);
      retColor = mix(retColor, overcast, cover*.89);
      retColor = mix(haze,retColor,smoothstep(-.035,.15,direction.y));
    } else retColor = mix(retColor, gradient + retColor*.22, dusk*.84);
    gl_FragColor = vec4(retColor, 1.0);`);
}
