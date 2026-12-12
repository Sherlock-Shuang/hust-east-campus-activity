import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {createPlayerModels} from '../src/player-models.js';
import {createCommuteRoute} from '../src/commute-route.js';
import {createRoadClearance} from '../src/street-clearance.js';
import {createLocalFrame,geoToLocal} from '../src/geospatial.js';
import {createCampusLighting} from '../src/campus-lighting.js';
import {ATMOSPHERE_PRESETS} from '../src/campus-atmosphere.js';
import {createCampusGlazing} from '../src/campus-glazing.js';

test('the rendered hands, shoulders and shoes counter-swing across the entire physical stride',()=>{
  const rig=createPlayerModels(T);
  try{
    const parts=rig.group.getObjectByName('player-walk').children;
    const pair=(name)=>parts.filter(p=>p.name===name);
    const hands=pair('player-skin-hand'),ankles=pair('player-rubber-shoe');
    const delta=pair=>pair[1].matrix.elements[14]-pair[0].matrix.elements[14];
    const shoulders=pair('player-coat-jointCover').filter((_,i)=>i%2===0);
    for(const speed of [.45,1.4,3.2,4.3,5.2]){
      let left=0,right=0;
      for(let i=0;i<160;i++){
        const stridePhase=i*Math.PI/80;
        rig.update({mode:'walk',speed,grounded:true,stridePhase,yaw:1.2},1/60);
        const separation=delta(ankles);
        if(Math.abs(separation)<.005)continue;
        if(separation>0)left++;else right++;
        assert.ok(separation*delta(hands)<0,`hand and ankle agree at ${speed}m/s, phase ${i}`);
        assert.ok(separation*delta(shoulders)<0,'torso turns with the leading arm');
      }
      assert.ok(left>70&&right>70);
    }
    for(const phase of [0,Math.PI*.5,Math.PI*1.5,Math.PI*2]){
      rig.update({mode:'walk',speed:0,grounded:true,stridePhase:phase},1/60);
      assert.ok(parts.every(p=>p.matrix.elements.every(Number.isFinite)));
      assert.equal(delta(ankles),0);
    }
  }finally{rig.dispose();}
});

test('suit ground cadence does not jump at a remote clock value and wrists oppose the ankles',()=>{
  const rig=createPlayerModels(T);
  try{
    let count=0;
    for(let i=0;i<120;i++){
      const state={mode:'spider',grounded:true,speed:3+i/90,elapsed:9000+i/60};
      rig.update(state,1/60);
      const z=name=>rig.group.getObjectByName(name).getWorldPosition(new T.Vector3()).z;
      const ankle=z('spider-bone-footL')-z('spider-bone-footR');
      const hand=z('spider-web-wrist-L')-z('spider-web-wrist-R');
      if(Math.abs(ankle)>.04){assert.ok(ankle*hand<0);count++;}
    }
    assert.ok(count>90);
  }finally{rig.dispose();}
});

test('verge infill respects carriageways, path clearances, approaches, existing parking and junctions',()=>{
  const fc=JSON.parse(readFileSync(new URL('../public/data/east-campus.geojson',import.meta.url),'utf8'));
  const frame=createLocalFrame({longitude:114.42123985,latitude:30.51575845,coordinateSystem:'EPSG:4326'});
  const route=createCommuteRoute(fc,{frame,geoToLocal}),clearance=createRoadClearance(route);
  const additions=route.roadsideTrees.filter(t=>t.verge);
  assert.ok(additions.length>20&&additions.length<125);
  assert.ok(additions.filter(t=>t.sourceRoadId==='way/1228820973').length>=4);
  for(const tree of additions){
    assert.equal(clearance(tree.x,tree.z,1.75,1.75),null);
    assert.ok(!route.segments.some(s=>s.bridge&&s.sourceId===tree.sourceRoadId));
    for(const p of [...route.trafficSignals,...route.crossings])assert.ok(Math.hypot(tree.x-p.x,tree.z-p.z)>=12);
    for(const p of [...route.parkingPlaces,...route.photoInferredParking])assert.ok(Math.hypot(tree.x-p.x,tree.z-p.z)>=2.5);
  }
});

test('street light follows the existing fixtures, preserves glass shader and releases its atlas and halos on route rebuild',()=>{
  const scene=new T.Scene(),lamp=new T.MeshStandardMaterial(),pane=createCampusGlazing(T);
  const mat=()=>new T.MeshStandardMaterial(),ground=mat(),streetSurfaces={asphalt:mat(),paving:mat(),roadPavers:mat(),grass:mat()};
  const campus={group:new T.Group(),streetSurfaces,glazing:pane,lakeLamps:[]};
  const visual={staticGroup:new T.Group(),trees:[{x:3,z:4,height:10}],lamps:[{x:10,z:20,y:.17,yaw:0}]};
  const bulb=new T.Mesh(new T.BoxGeometry(),lamp);lamp.emissive.set(0x112233);lamp.emissiveIntensity=.12;lamp.userData.campusLamp=true;visual.staticGroup.add(bulb);
  const prev=pane.onBeforeCompile,originalKey=pane.customProgramCacheKey();
  let mode;
  const water={setDaylight:p=>mode=p.key};
  const lights=createCampusLighting(T,{scene,campus,visual,ground,water,preset:ATMOSPHERE_PRESETS.day});
  const shader={...T.ShaderLib.physical,uniforms:{}};
  pane.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/campusInteriorStrength/);
  assert.match(shader.fragmentShader,/campusDusk/);
  const {glow,texture}=lights;
  assert.equal(glow.visible,false);assert.equal(lamp.emissiveIntensity,0);
  assert.ok(texture.image.data.byteLength<=4*1024*1024);
  const bulbPosition=glow.geometry.attributes.bulb;
  assert.ok(Math.abs(bulbPosition.getX(0)-11.61)<1e-4);
  assert.equal(bulbPosition.getZ(0),20);
  for(const name of ['sunset','night','day','night']){
    lights.setDaylight(ATMOSPHERE_PRESETS[name]);assert.equal(mode,name);
    assert.equal(glow.visible,name!=='day');assert.equal(shader.uniforms.campusDusk.value>0,name!=='day');
    assert.equal(scene.children.length,1);assert.equal(lights.texture,texture);
  }
  lights.setVisible(false);lights.setDaylight(ATMOSPHERE_PRESETS.night);
  assert.equal(glow.visible,false);
  lights.setVisible(true);assert.equal(glow.visible,true);
  let disposed=0;
  for(const res of [texture,glow.geometry,glow.material])res.addEventListener('dispose',()=>disposed++);
  lights.dispose();lights.dispose();assert.equal(disposed,3);assert.equal(scene.children.length,0);
  assert.equal(lamp.emissive.getHex(),0x112233);assert.equal(lamp.emissiveIntensity,.12);
  const mobile=createCampusLighting(T,{scene,campus,visual,ground,water,preset:ATMOSPHERE_PRESETS.day,handheld:true});
  assert.equal(mobile.texture.image.data.byteLength,1024*1024);mobile.dispose();
  assert.equal(pane.onBeforeCompile,prev);assert.equal(pane.customProgramCacheKey(),originalKey);
  for(const m of [lamp,pane,ground,bulb.geometry,...Object.values(streetSurfaces)])m.dispose();
});


test('water receives the selected sky even on mobile without a reflection pass',async()=>{
  const {createWaterDetails}=await import('../src/water-details.js');
  const shape=new T.Shape([new T.Vector2(0,0),new T.Vector2(4,0),new T.Vector2(4,4),new T.Vector2(0,4)]);
  const mesh=new T.Mesh(new T.ShapeGeometry(shape));
  const record={id:'relation/13705236',shapes:[shape],mesh};
  const water=createWaterDetails(T,{records:[record],reflection:false,textureSize:32});
  const shader={...T.ShaderLib.physical,uniforms:{}};
  water.materialFor(record).onBeforeCompile(shader);
  assert.equal(shader.uniforms.uLakeReflection,undefined);
  const wind=shader.uniforms.uLakeWind.value;
  assert.equal(wind.image.data.byteLength,32768);
  let disposed=0;wind.addEventListener('dispose',()=>disposed++);
  for(const mode of Object.values(ATMOSPHERE_PRESETS)){
    water.setDaylight(mode);
    assert.equal(shader.uniforms.lakeSky.value.getHex(),new T.Color(mode.middle).getHex());
    assert.ok(shader.uniforms.lakeSun.value.equals(new T.Vector3(...mode.offset).normalize()));
    assert.equal(water.reflectionFrames,0);
  }
  water.dispose();water.dispose();assert.equal(disposed,1);
  mesh.geometry.dispose();mesh.material.dispose();
});
