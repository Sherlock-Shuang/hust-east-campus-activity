import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {batchCampusSurfaces} from '../src/campus-static-batches.js';
import {createPerformanceQuality} from '../src/performance-quality.js';
import {readStartupQuality} from '../src/performance-ui.js';
import {createRingFilter,footprintIntersectsRing} from '../src/yunyuan-parking.js';
import {streetFootprint} from '../src/street-clearance.js';

test('spatial rejection keeps concave edges, grazing contact and newly parked vehicles',()=>{
  const rings=[[[0,0],[5,0],[5,1],[1,1],[1,5],[0,5]].map(([x,z])=>({x,z}))];
  const blocked=createRingFilter(rings);
  assert.equal(blocked(streetFootprint(3,3,1,1)),false);
  assert.equal(blocked(streetFootprint(5.5,.5,1,1)),true);
  rings.push(streetFootprint(3,3,1,1));
  assert.equal(blocked(streetFootprint(3,3,1,1)),true);
  for(let i=0;i<240;i++){
    const p=streetFootprint(i%12-3,Math.floor(i/12)-5,.9,1.8,i/30);
    assert.equal(blocked(p),rings.some(r=>footprintIntersectsRing(p,r)));
  }
});

test('runtime batches preserve material groups, transforms, source picking and separate layers',()=>{
  const layer=new THREE.Group(), sources=[];
  layer.position.set(100,0,0);
  const roof=new THREE.MeshBasicMaterial(),wall=new THREE.MeshBasicMaterial();
  for(const x of [4,16,600]){
    const holder=new THREE.Group();
    holder.position.x=x;
    layer.add(holder);
    const shape=new THREE.Shape();
    shape.moveTo(0,0);shape.lineTo(0,-2);shape.lineTo(2,-2);shape.lineTo(2,0);shape.closePath();
    const mesh=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{depth:4,bevelEnabled:false}),[roof,wall]);
    mesh.rotation.x=-Math.PI/2;mesh.userData.feature={id:x};
    mesh.castShadow=true;mesh.receiveShadow=true;mesh.renderOrder=201;
    holder.add(mesh);sources.push(mesh);
  }
  const batches=batchCampusSurfaces(THREE,sources);
  layer.updateMatrixWorld(true);
  assert.equal(batches.length,4);
  assert.ok(sources.every(m=>!m.visible));
  assert.ok(batches.every(m=>m.parent===layer&&m.castShadow&&m.receiveShadow&&m.renderOrder===201));
  const count=meshes=>meshes.reduce((n,m)=>n+m.geometry.attributes.position.count,0);
  assert.equal(count(batches),count(sources));
  for(const source of sources){
    const x=source.userData.feature.id;
    for(const [origin,direction,material] of [[[101+x,7,1],[0,-1,0],roof],[[101+x,2,-5],[0,0,1],wall]]){
      const ray=new THREE.Raycaster(new THREE.Vector3(...origin),new THREE.Vector3(...direction));
      const [hit]=ray.intersectObjects(batches);
      assert.equal(hit.object.material,material);
      assert.equal(hit.campusFeature,source.userData.feature);
      assert.ok(hit.point.distanceTo(ray.intersectObject(source)[0].point)<1e-5);
    }
  }
});

test('manual campus quality sheds pixel cost under sustained load without losing the selected tier',()=>{
  for(const mode of ['balanced','clear']){
    const q=createPerformanceQuality({mode,adaptiveManual:true}),initial=q.budget;
    for(let i=0;i<160;i++)q.update({elapsedMs:39,cpuMs:22});
    assert.equal(q.budget.level,initial.level);
    assert.equal(q.budget.shadowMapSize,initial.shadowMapSize);
    assert.equal(q.budget.detailDistanceScale,initial.detailDistanceScale);
    assert.equal(q.budget.pixelRatio,.75);
    assert.ok(q.budget.shadowIntervalMs>initial.shadowIntervalMs);
    for(let i=0;i<1500;i++)q.update({elapsedMs:16.7,cpuMs:8});
    assert.equal(q.budget.pixelRatio,initial.pixelRatio);
    assert.equal(q.budget.level,initial.level);
  }
  const auto=createPerformanceQuality();
  for(let i=0;i<72;i++)auto.update({elapsedMs:28});
  assert.equal(auto.budget.name,'均衡');assert.ok(auto.budget.pixelRatio<1);
});

test('retry with reduced graphics does not replace the saved quality preference',t=>{
  const session=new Map([['campus-retry-smooth','1']]);
  for(const [key,value] of Object.entries({
    sessionStorage:{getItem:k=>session.get(k),removeItem:k=>session.delete(k)},
    localStorage:{getItem:()=> 'clear'}
  })){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
  }
  assert.equal(readStartupQuality(),'smooth');assert.equal(readStartupQuality(),'clear');
});
