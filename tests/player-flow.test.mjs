import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createPlayerMotion} from '../src/player-motion.js';
import {createPlayerWake} from '../src/player-wake.js';
import {createPlayerModels} from '../src/player-models.js';
import {sampleActorPose} from '../src/commute-actors.js';
import {stridePose} from '../src/player-walking-pose.js';

const route={length:300,points:[{x:0,y:.16,z:0,progress:0},{x:0,y:.16,z:-300,progress:300}],segments:[{startProgress:0,endProgress:300,width:7.2}]};
const run={moveX:0,moveZ:-1,fast:true},idle={moveX:0,moveZ:0};
const rect=(start,end)=>[{x:-4,z:start},{x:4,z:start},{x:4,z:end},{x:-4,z:end}];
function advance(player,input,ticks=120){
  for(let i=0;i<ticks;i++)player.step(1/120,input);
  return player.state;
}

test('launch, reversal and release are responsive without snapping facing or analogue velocity',()=>{
  const p=createPlayerMotion({route});
  const first=p.step(1/120,run);assert.ok(first.speed>0&&first.speed<.08);
  assert.ok(advance(p,run,41).speed>4.9);
  const start=advance(p,run).distance;
  advance(p,idle,48);assert.equal(p.state.speed,0);assert.ok(p.state.distance-start<.75);
  advance(p,run);
  const reverse={...run,moveZ:1};
  assert.ok(p.step(1/120,reverse).vz<0);
  assert.ok(advance(p,reverse,27).vz>0);
});

test('one press launches a longer sprint leap, landing buffers only a fresh late press',()=>{
  const ranges=[];
  for(const fast of [false,true]){
    const p=createPlayerMotion({route}),go={...run,fast};advance(p,go);
    const z=p.state.z;
    let highest=0,landed=0;
    for(let i=0;i<180;i++){
      const s=p.step(1/120,{...go,jump:true});
      highest=Math.max(highest,s.strideHeight);
      if(s.grounded&&!landed){landed=i;ranges.push(z-s.z);}
      if(landed)assert.ok(s.grounded);
    }
    assert.ok(highest>.68&&highest<1&&landed>60&&landed<85);
  }
  assert.ok(ranges[1]>4.5&&ranges[0]<2);
  const p=createPlayerMotion({route});
  p.step(.001,{...idle,jump:true});advance(p,idle,63);
  p.step(1/120,{...idle,jump:true});advance(p,idle,23);
  assert.ok(!p.state.grounded&&p.state.verticalSpeed>0);
});

test('stride, height, landing, yaw and position agree at low and high render rates',()=>{
  const states=[24,60,144].map(fps=>{
    const p=createPlayerMotion({route});
    for(let i=0;i<fps*2;i++)p.step(1/fps,{...run,jump:i===fps/2,moveX:i>=fps?1:0});
    return p.state;
  });
  for(const s of states.slice(1))for(const k of ['stridePhase','strideHeight','strideLanding','x','y','z','yaw','speed'])assert.ok(Math.abs(s[k]-states[0][k])<1e-7,k);
});

test('support remains beneath low decks, inside corridors and behind walls, water and fences',()=>{
  const polygon=rect(-6,4);
  const deck={bridge:true,surfaceY:3.12,deckDepth:.72,polygon};
  for(const overhead of [{walkSurfaces:[deck]},{buildings:[{rings:[polygon],minHeight:2.4,height:18}]}]){
    const p=createPlayerMotion({route,world:overhead});
    let peak=.14;
    for(let i=0;i<120;i++){
      p.step(1/120,{...run,jump:i===0});peak=Math.max(peak,p.state.y);
      assert.ok(p.state.y<=.401&&p.state.y>=.14-1e-6);
    }
    assert.ok(peak>.25);assert.ok(p.state.grounded);
  }
  const block=rect(-2,-3);
  for(const world of [{barriers:[{polygon:block,height:1.1}]},{buildings:[{rings:[block],height:24}]},{water:[{rings:[block]}]}]){
    const p=createPlayerMotion({route,world});
    advance(p,{...run,jump:true},180);
    assert.ok(p.state.z> -1.741);assert.ok(p.state.grounded);assert.equal(p.state.speed,0);
  }
});

test('restoring in flight resumes the leap, suspend and reset do not carry stale impulses',()=>{
  const p=createPlayerMotion({route});advance(p,run);
  advance(p,{...run,jump:true},32);
  const saved=structuredClone(p.state);
  assert.equal(p.setMode('scooter').ok,false);
  const q=createPlayerMotion({route});assert.ok(q.restorePose(saved).ok);
  assert.equal(q.canRestorePose({...saved,strideHeight:80}).ok,false);
  for(let i=0;i<90;i++){
    p.step(1/120,run);q.step(1/120,run);
    for(const k of ['x','y','z','strideHeight','stridePhase'])assert.ok(Math.abs(p.state[k]-q.state[k])<1e-6,k);
  }
  p.step(.15,{...run,jump:true});p.suspend();advance(p,idle);assert.ok(p.state.grounded&&p.state.speed===0);
  p.step(.1,{...run,jump:true});p.reset(0);assert.equal(p.state.strideHeight,0);assert.ok(p.state.grounded);
});

test('a planted running shoe moves back by the exact ground displacement, airborne gait and contacts stop',()=>{
  const sample=d=>{
    const pose=sampleActorPose({speed:5.2},'walk');
    stridePose(pose,{speed:5.2,stridePhase:Math.PI/2+d*Math.PI/1.452});
    return pose.points.ankleL;
  };
  const a=sample(0),b=sample(.42);
  assert.equal(a[1],.065);assert.equal(b[1],.065);assert.ok(Math.abs(b[2]-a[2]-.42)<1e-7);
  const p=createPlayerMotion({route}),rig=createPlayerModels(THREE);
  try{
    advance(p,run);const phase=p.state.stridePhase;
    advance(p,{...run,jump:true},28);rig.update(p.state,1/30);
    assert.equal(rig.walkingPhase,phase);
    for(const side of ['L','R'])assert.equal(rig.group.getObjectByName('player-foot-contact-'+side).visible,false);
    rig.group.traverse(obj=>assert.ok(obj.matrixWorld.elements.every(Number.isFinite)));
  }finally{rig.dispose();}
});

test('motion trails fit one fixed buffer at 24–144 Hz and reset on relocation, pause and reduced motion',()=>{
  for(const hz of [24,60,144]){
    const wake=createPlayerWake(THREE),g=wake.mesh.geometry,original=g.attributes.position;
    const s={mode:'walk',x:0,y:.14,z:0,yaw:0,speed:5.2,grounded:true};
    for(let i=0;i<hz*3;i++){
      s.z-=s.speed/hz;wake.update(s,1/hz);
      if(i>4)assert.ok(wake.mesh.visible);
      assert.ok(g.attributes.position===original&&g.drawRange.count<=original.count);
    }
    assert.ok(original.array.every(Number.isFinite)&&g.attributes.color.array.every(Number.isFinite));
    s.z-=300;wake.update(s,1/hz);assert.equal(wake.mesh.visible,false);
    wake.update(s,1/hz,false);assert.equal(wake.mesh.visible,false);
    wake.dispose();
  }
});

test('scooter and helicopter boost respond to Shift and return to cruise speed on release',()=>{
  for(const [mode,top,cruise]of [['scooter',10.4,7.5],['helicopter',26,18]]){
    const p=createPlayerMotion({route});assert.ok(p.setMode(mode).ok);
    if(mode==='helicopter')advance(p,{vertical:1},340);
    advance(p,{forward:1,fast:true},600);assert.equal(p.state.speed,top);
    advance(p,{forward:1},300);assert.equal(p.state.speed,cruise);
  }
});
