// The 2033 plan is a set of decals over the existing ground. Test against buildings,
// but never depth-test one decal against another at millimetre-scale separations.
import * as THREE from 'three';
import { U, flatPolys, flatToPts, ribbons, patchRoadMaterial, waterMaterial } from './city.js';

const PAD = 16; // allow filtered coverage beyond each edge at aerial distances
function stripe(lines, width, colour, metro) {
  const mat = metro ? new THREE.MeshBasicMaterial({color:colour}) : new THREE.MeshLambertMaterial({color:colour});
  mat.onBeforeCompile = sh => {
    sh.uniforms.uReal = U.uReal;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRoad; varying vec2 vPath;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPath = vec2(aRoad.x,(aRoad.y-.5)*aRoad.z);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uReal; varying vec2 vPath;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float dist = abs(vPath.y);
        float px = clamp(fwidth(vPath.y),.015,${PAD*2}.);
        float radius = ${(width*.5).toFixed(1)};
        diffuseColor.a *= clamp((radius-dist)/px+.5,0.,1.) - clamp((-radius-dist)/px+.5,0.,1.);
        ${metro ? 'diffuseColor.a *= mix(1.,.57,uReal);' : `
          float p = max(.01,fwidth(vPath.x));
          float joint = 1.-smoothstep(.01,.02+p,abs(fract(vPath.x*.5)-.5));
          float border = smoothstep(radius-.42-px,radius-.42+px,dist);
          vec3 limestone = vec3(.46,.402,.313)*(1.-.33*border-.26*joint*(1.-smoothstep(.02,.5,p)));
          diffuseColor.rgb = mix(diffuseColor.rgb,limestone,uReal);`}`);
  };
  mat.customProgramCacheKey = () => 'planPath'+width+metro;
  return new THREE.Mesh(ribbons(lines,metro ? .21 : .18,()=>width+PAD*2,c=>c.set(0xffffff)),mat);
}

// One shared, mipmapped ground map for tree shade, planting beds and building contact
// shadows. Generate only when the player first selects realistic rendering.
function landscapeMap(F,trees,ang) {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0,0,c.width,c.height);
  const clouds = document.createElement('canvas');
  const noise = clouds.getContext('2d');
  let seed = 2033;
  for (const size of [32,128,512,1024]) {
    clouds.width = size; clouds.height = size/2;
    const pixels = noise.createImageData(size,size/2);
    for (let i=0;i<pixels.data.length;i+=4) {
      seed = Math.imul(seed,1664525)+1013904223 >>> 0;
      const value = 115+(seed>>>25);
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = value;
      pixels.data[i+3] = 255;
    }
    noise.putImageData(pixels,0,0);
    g.globalAlpha = .35;
    g.drawImage(clouds,0,0,c.width,c.height);
  }
  // x [-1800,1800], z [-500,1300].
  g.globalAlpha = 1;
  g.scale(c.width/3600,c.height/1800); g.translate(1800,500);
  for (const data of [F.homes,F.towers]) {
    for (const [x,z,w,d] of data) {
      g.save(); g.translate(x,z); g.rotate(ang);
      g.fillStyle = '#7d935f';
      g.fillRect(-w/2-8,-d/2-7,w+16,d+14);
      g.fillStyle = '#c5c3bc';
      g.fillRect(-w/2-4,-d/2-3,w+8,d+6);
      g.fillRect(-4,d/2,8,12);
      for (let r=7;r>=0;r-=2) {
        g.fillStyle = '#19223137';
        g.fillRect(-w/2-r,-d/2-r,w+r*2,d+r*2);
      }
      g.restore();
    }
  }
  const shade = g.createRadialGradient(0,0,0,0,0,1);
  shade.addColorStop(0,'#0c2319e8'); shade.addColorStop(.56,'#11280cad'); shade.addColorStop(1,'#253c2500');
  for (const [x,z,h] of trees) {
    g.save(); g.translate(x,z); g.scale(.48*h,.39*h);
    g.fillStyle = shade; g.fillRect(-1,-1,2,2); g.restore();
  }
  const map = new THREE.CanvasTexture(c);
  map.anisotropy = 4;
  return map;
}

function groundMaterial() {
  const mat = new THREE.MeshLambertMaterial({vertexColors:true});
  const garden = {value:null}, pavement = {value:null};
  mat.setMaps = (F,trees,ang,pavers) => {
    garden.value ??= landscapeMap(F,trees,ang);
    pavement.value = pavers;
  };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms,{uReal:U.uReal,uGarden:garden,uPavers:pavement});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSite;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSite = position.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSite; uniform float uReal; uniform sampler2D uGarden, uPavers;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (uReal > .5) {
          vec2 uv = (vSite+vec2(1800.,500.))/vec2(3600.,1800.);
          vec3 site = texture2D(uGarden,vec2(uv.x,1.-uv.y)).rgb;
          vec3 paving = texture2D(uPavers,vSite*.1).rgb;
          float grass = step(diffuseColor.r+.10,diffuseColor.g);
          vec2 sampleUV = vec2(.5,.08) + vec2(sin(vSite.x*.12+sin(vSite.y*.4))*.4,cos(vSite.y*.26)*.06);
          float variation = texture2D(uGarden,sampleUV).g;
          float field = sin(dot(vSite,vec2(.08,-.013)))*.045;
          vec3 meadow = mix(vec3(.052,.142,.045),vec3(.228,.36,.104),clamp((site.g-.55)*2.2+field,0.,1.));
          meadow *= (.56+.62*variation)*(.56+paving.g);
          vec3 plaza = paving * mix(vec3(.76,.79,.80),vec3(.85,.78,.7),step(diffuseColor.b,diffuseColor.r));
          diffuseColor.rgb = mix(plaza,meadow,grass)*site;
        }`);
  };
  return mat;
}

export function parkPlan(parent,D) {
  const F = D.future, pts = p => flatToPts(p,D.scale);
  const paths = F.paths.map(pts), spine = pts(F.spine), lakes = F.lakes.map(pts);
  const corridors = [...F.corridors.map(line=>line.c),F.minzu].map(line=>flatToPts(line,1));
  const layers = [];
  function layer(mesh,alpha=1) {
    const index = layers.length;
    mesh.renderOrder = -12+index;
    Object.assign(mesh.material,{transparent:true,depthWrite:false,opacity:0,polygonOffset:true,
      polygonOffsetFactor:-1,polygonOffsetUnits:-18-index});
    mesh.receiveShadow = !mesh.material.isMeshBasicMaterial;
    parent.add(mesh);
    layers.push({mesh,alpha});
  }
  const land = groundMaterial();
  const zones = [F.park,F.ai,F.live,...(F.aiExtra||[])].map(pts);
  layer(new THREE.Mesh(flatPolys(zones,.14,(c,k)=>c.setHex([0x5da34f,0xcfd4d6,0xd9cdb6][k]??0xcfd4d6)),land));
  layer(new THREE.Mesh(flatPolys(lakes,.16,c=>c.set(0xffffff)),waterMaterial()));
  layer(stripe(paths,5,0xe9dfc8,false));
  layer(stripe([spine],22,0xe8d7b5,false));
  const asphalt = patchRoadMaterial(new THREE.MeshLambertMaterial({vertexColors:true}),false,true);
  layer(new THREE.Mesh(ribbons(corridors,.19,()=>27+2*PAD,c=>c.setHex(0x3a3d42)),asphalt));
  layer(stripe([flatToPts(F.metroX,1)],9,0x58d8ff,true),.75);
  layer(stripe([flatToPts(F.metroY,1)],9,0xff5aa5,true),.75);
  return {
    paths,spine,corridors,lakes,
    detail(trees,pavers) { land.setMaps(F,trees,D.runway.ang,pavers); },
    fade(amount) {
      for (const {mesh,alpha} of layers) {
        mesh.visible = amount > 0;
        mesh.material.opacity = amount*alpha;
      }
    },
  };
}

// A single instanced draw for the paths. Animate opposite arms and legs around
// shoulders and hips, with each walker's local forward axis pointing along the path.
export function visitors(count) {
  const p=[], normal=[], colour=[], motion=[];
  function part(x,y,z,w,h,d,tint,limb=0) {
    const box = new THREE.BoxGeometry(w,h,d).translate(x,y,z).toNonIndexed();
    p.push(...box.attributes.position.array);
    normal.push(...box.attributes.normal.array);
    for (let i=0;i<box.attributes.position.count;i++) {
      colour.push(...tint);
      motion.push(limb);
    }
  }
  const shirt = [1,1,1], dark = [.055,.072,.11];
  part(0,1.15,0,.4,.62,.25,shirt);
  part(0,1.6,0,.26,.3,.27,[.91,.6,.44]);
  part(0,1.72,-.02,.28,.12,.3,[.06,.048,.04]);
  for (const side of [-1,1]) {
    part(side*.11,.43,0,.165,.85,.2,dark,side);
    part(side*.26,1.12,0,.105,.6,.16,shirt,-side*2);
  }
  const geo = new THREE.BufferGeometry();
  for (const [key,values,n] of [['position',p,3],['normal',normal,3],['color',colour,3],['limb',motion,1]]) {
    geo.setAttribute(key,new THREE.Float32BufferAttribute(values,n));
  }
  const mat = new THREE.MeshLambertMaterial({vertexColors:true});
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float limb; uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float phase = uTime*5.7 + instanceMatrix[3].x*.02 + instanceMatrix[3].z*.13;
        float arc = sin(phase)*sign(limb)*.32;
        float pivot = abs(limb)>1.5 ? 1.42 : .86;
        transformed.y = pivot + (position.y-pivot)*cos(arc);
        transformed.z += (position.y-pivot)*sin(arc);`);
  };
  const mesh = new THREE.InstancedMesh(geo,mat,count);
  mesh.frustumCulled=false;
  return mesh;
}
