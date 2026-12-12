import {createPlayerWake} from './player-wake.js';
import {createCampusSurfboards} from './campus-surfboards.js';
import {createCampusWaterControls} from './campus-water-controls.js';
import {renderControlHints} from './control-hints.js';
import {planCanteenBoundary} from './yunyuan-canteen.js';
import { installHoverboardReferences } from './hoverboard-references.js';
import { installRoadsterReferences } from './roadster-references.js';
import { createPlayerMotion } from './player-motion.js';
import { createPlayerModels } from './player-models.js';
import { createWebSwingAudio } from './web-swing-audio.js';
import { createVehicleCameraRig, createTraversalCameraRig, clipCameraSegment, WALK_MIN_PITCH } from './player-camera.js';
import { getBuildingProfile } from './building-profiles.js';
import { getReconstructionBuildings } from './campus-feature-selection.js';
import { createPlayerPointerLock } from './player-pointer-lock.js';
import { createWorldTransport } from './world-transport.js';
import { createTransportInteraction } from './transport-interaction.js';
import { createMobileControls } from './mobile-controls.js';
import { createControlPreferences, controlLookDelta, COMFORT_CONTROL_DEFAULTS } from './control-preferences.js';
import { createControlPreferencesUI } from './control-preferences-ui.js';
import { preloadSpiderGeometry } from './spider-geometry-loader.js';

// Keep the spawn relative to the model's projected entrance, not a GIS origin
// or the separate dorm-to-class traffic route. Leave room for all vehicle sizes.
export function getCampusPlayerSpawn(model) {
  const canteen=model.buildings.find(record=>record.id==='way/103814566');
  const entrance=canteen&&planCanteenBoundary(canteen)?.adjacent;
  if(!entrance)return null;
  const [a,b]=entrance.points,dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
  const tx=dx/length,tz=dz/length,nx=-tz,nz=tx;
  return {x:a.x+tx*2.4+nx*10,z:a.z+tz*2.4+nz*10,yaw:Math.atan2(nx,nz)};
}

// Collision footprints use the same projection and height estimates as the scene.
export function createPlayerWorld(model,{movableParking=false}={}) {
  const polygons = records => records.flatMap(record => (record.shapes || []).map(shape => ({
    id:record.id, surfaceY:record.mesh?.position.y??.022,
    rings: record.id==='way/103814566' ? [planCanteenBoundary(record).boundary.map(p=>({...p}))] : [shape, ...shape.holes].map(r => r.getPoints().map(p => ({ x:p.x, z:-p.y }))),
    height: record.category === 'building' ? getBuildingProfile(record.feature).height + .065 : 0,
    minHeight: record.category === 'building' ? getBuildingProfile(record.feature).baseHeight + .065 : 0,
  })));
  const architecture=model.architectureInfrastructure||{},sports=model.sportsInfrastructure||{},parking=model.parkingInfrastructure||{},bridges=model.bridgeInfrastructure||{};
  const replacedBuildings=new Set([...(sports.replacedBuildingIds||[]),...(architecture.replacedBuildingIds||[])]);
  const bounds={...model.bounds};
  for(const key of ['minX','minZ','maxX','maxZ'])if(Number.isFinite(architecture.extraBounds?.[key]))bounds[key]=Math[key.startsWith('min')?'min':'max'](bounds[key],architecture.extraBounds[key]);
  return { replacedRoadIds:[...new Set([...(sports.replacedRoadIds||[]),...(architecture.replacedRoadIds||[])])], buildings:[...polygons(getReconstructionBuildings(model).filter(record=>!replacedBuildings.has(record.id))),...(architecture.buildings||[])], water:polygons(model.water), bounds, barriers:[...(sports.barriers||[]),...(architecture.barriers||[]),...(bridges.barriers||[]),...(parking.barriers||[]).filter(b=>!movableParking||!String(b.id).startsWith('parked-east-nine-'))], walkSurfaces:[...(sports.walkSurfaces||[]),...(architecture.walkSurfaces||[]),...(bridges.walkSurfaces||[])] };
}

export function createPlayerExperience({ THREE, scene, camera, controls, canvas, route, simulation,
  model, onEnter, notify, invalidate, scooterTransport, transportSources, spiderPreparation, additionalTransport=[],onModeChange=()=>{} }) {
  const $ = id => document.getElementById(id), world = createPlayerWorld(model,{movableParking:!!scooterTransport});
  const updateElement = (id, properties) => {
    const element = $(id);
    if(element)for(const k in properties)if(element[k]!==properties[k])element[k]=properties[k];
  };
  const motion = createPlayerMotion({route,world,traffic:()=>scooterTransport?[...simulation.agents,...scooterTransport.parkedAgents]:simulation.agents,getPoseAt:simulation.getPoseAt});
  const spawnPose = getCampusPlayerSpawn(model);
  const models = createPlayerModels(THREE,{groundAt:motion.groundAt}), spiderCamera=createTraversalCameraRig(), vehicleCamera=createVehicleCameraRig(), webAudio=createWebSwingAudio();
  const disposeReferences=installRoadsterReferences(),disposeHoverboardReferences=installHoverboardReferences();
  const wake=createPlayerWake(THREE);
  scene.add(models.group,wake.mesh); models.group.visible = false;
  const worldTransport=scooterTransport?createWorldTransport({THREE,scene,model,route,simulation,playerModels:models,groundAt:motion.groundAt,canPlaceMode:motion.canPlaceMode,additionalItems:additionalTransport}):null;
  worldTransport?.update(0,motion.state);
  const interaction=worldTransport||transportSources?createTransportInteraction({motion,sources:transportSources||[worldTransport,scooterTransport],notify,onChange:mode=>{if(mode==='scooter')models.setScooterAppearance(interaction.mounted.item.appearance);enter(mode,true);}}):null;
  const keys = new Set(), held = new Set(), pulses = new Map(), listeners = [];
  const mobileHeld=new Set();let mobileControls=null,waterControls=null,mobileAxes={forward:0,sideways:0},preferencesUI=null;
  let active=false, suspended=false, initialized=false, skyQrVisible=false, view='third', yawOffset=0, pitch=.25, distance, drag=null, mouseLook=null,
    cruise=false, liftTarget=null, landing=false, uiElapsed=0, savedNear=camera.near, savedFov=camera.fov, disposed=false, immersive=true, driveImmersive=true, suitView=false, lookHold=0, manualPitch=false, steeringSideways=false, suitAngle=0, suitPitch=.03, suitDistance=3.15;
  const aimPosition=new THREE.Vector3();
  let handoff=null,continuous=false,cleanView=false,sideTrack=false,closeCamera=false;
  function toggleTracking(){
    if(!active||inputBlocked()||motion.state.mode==='spider')return;
    if(view!=='third')setView('third');
    sideTrack=!sideTrack;updateUI();focusCanvas();
  }
  function setCleanView(value){
    cleanView=value;
    document.body.classList.toggle('campus-clean-view',value);
    if(value)canvas.focus({preventScroll:true});
  }
  const limits={walk:7.8,scooter:10.4,roadster:28,helicopter:26,hoverboard:36,boat:9,spider:32};
  let meterTime=0;
  function updateMotionDisplay(dt){
    const s=motion.state;
    wake.update(s,dt,view==='third'&&!reduced?.matches&&!suitView&&models.group.visible);
    meterTime+=dt;
    if(meterTime<.08)return;
    meterTime=0;
    const speed=Math.hypot(s.speed||0,s.verticalSpeed||0);
    updateElement('motion-readout',{hidden:speed<.3});
    updateElement('motion-speed',{textContent:String(Math.round(speed*3.6))});
    const bar=$('motion-fill');
    if(bar){
      const scale=Math.min(1,speed/limits[s.mode]).toFixed(2);
      if(bar.dataset.ratio===scale)return;
      bar.dataset.ratio=scale;
      bar.style.transform='scaleX('+scale+')';
      bar.dataset.boost=String(scale>.62);
    }
  }
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const movingKeys=new Set(['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight']);
  function transferCamera(){
    // Blend from the actual rendered eye, even if a second transfer interrupts
    // a view switch. The new mode owns the input heading from frame one.
    const forward=camera.getWorldDirection(aimPosition);
    const heading=sideTrack?vehicleCamera.heading:Math.atan2(-forward.x,-forward.z);
    handoff={age:0,eye:camera.position.clone(),orientation:camera.quaternion.clone(),fov:camera.fov};
    spiderCamera.reset(motion.state,heading);vehicleCamera.reset(motion.state,heading);
    lookHold=.4;distance=undefined;yawOffset=0;
    if(manualPitch)pitch=clampLookPitch(pitch);
  }
  let storage;try{storage=window.localStorage;}catch{}
  const preferences=createControlPreferences({storage,defaults:COMFORT_CONTROL_DEFAULTS,onChange:applyPreferences});
  let comfortableCamera=preferences.value.comfortableCamera,escapeReleaseUntil=0;
  const preparation=spiderPreparation??(typeof Worker==='function'?preloadSpiderGeometry():null);
  let spiderPrepared=!preparation,spiderRequest=null,preparationState=preparation?'preparing':'fallback';
  const ready=Promise.resolve(preparation).then(result=>{spiderPrepared=true;preparationState=result?'ready':'fallback';},()=>{spiderPrepared=true;preparationState='fallback';});
  let lookViewport={width:844,height:390};
  function measureLookViewport(){const rect=canvas.getBoundingClientRect();lookViewport={width:rect.width,height:rect.height};}
  function applyPreferences(value){comfortableCamera=value.comfortableCamera;mobileControls?.setJoystickScale(value.joystickScale);updateElement('look-sensitivity',{value:String(value.sensitivity)});updateElement('look-sensitivity-value',{textContent:`${value.sensitivity.toFixed(2)}×`});preferencesUI?.refresh();releaseLookContact();updateUI();invalidate();}
  const followPosition = new THREE.Vector3(), lookTarget = new THREE.Vector3();
  const modeNames={walk:'步行探索',scooter:'电动车骑行',helicopter:'直升机探索',roadster:'特斯拉 · 喷气跑车',hoverboard:'电动飞行器',spider:'蜘蛛侠 · 蛛丝摆荡',boat:'湖上游艇'};
  const codes=new Set(['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyQ','KeyE','KeyF','KeyX','KeyG','KeyT','Space','ShiftLeft','ShiftRight','KeyV','KeyC','KeyL','KeyH','KeyR','Escape']);
  // Pause guards every event entry point, including optional host/touch controls.
  const actionEvents=new Set(['keydown','pointerenter','pointerdown','pointermove','mousedown','mousemove','wheel','click','input','change']);
  const on=(el,type,fn,options)=>{if(!el)return;const handler=e=>{if(suspended&&actionEvents.has(type))return;return fn(e);};el.addEventListener(type,handler,options);listeners.push(()=>el.removeEventListener(type,handler,options));};
  const editing=target=>target?.closest?.('input,select,textarea,[contenteditable="true"],dialog[open]');
  const inputBlocked=()=>suspended||document.hidden||!!document.querySelector('dialog[open]');
  let middleMousePressed=false,pointerLockNotice='';
  function focusCanvas(){try{canvas.focus?.({preventScroll:true});}catch{try{canvas.focus?.();}catch{}}}
  function pointerLockExplanation(error){
    if(error?.name==='PointerLockTimeoutError')return '浏览器尚未确认鼠标锁定。若有授权提示请先处理，也可点击按钮重试。';
    const wechat=/MicroMessenger/i.test(window.navigator?.userAgent||'');
    if(error?.name==='NotSupportedError'||!pointerLock.supported)return `当前${wechat?'微信内置浏览器':'浏览器'}不支持鼠标锁定，请在系统浏览器打开；仍可移动鼠标环视。`;
    if(wechat)return '微信内置浏览器未允许锁定，可点击“锁定鼠标”重试；若仍失败，在系统浏览器打开。仍可移动鼠标环视。';
    if(error?.name==='NotAllowedError'||error?.name==='SecurityError')return '浏览器未允许锁定鼠标，可点击“锁定鼠标”重试；若仍失败，在系统浏览器打开。仍可移动鼠标环视。';
    return '暂未锁定鼠标，可点击“锁定鼠标”重试；仍可移动鼠标环视。';
  }
  const pointerLock=createPlayerPointerLock({canvas,document,canLock:()=>active&&!disposed&&!inputBlocked(),
    onChange(locked){clearInput(true);if(locked)pointerLockNotice='';else escapeReleaseUntil=performance.now()+300;updateUI();invalidate();},
    onPendingChange(pending){if(pending)pointerLockNotice='';updateUI();invalidate();},
    onError(error){pointerLockNotice=pointerLockExplanation(error);notify(pointerLockNotice);updateUI();invalidate();},
  });
  function togglePointerLock(){
    if(!active||disposed||inputBlocked())return;
    // Keep focus and the request inside the user's activation, including older
    // embedded browsers whose focus() does not accept an options argument.
    focusCanvas();
    if(!pointerLock.locked&&!pointerLock.pending)pointerLockNotice='';
    pointerLock.toggle();updateUI();
  }
  function pressMiddleMouse(e){
    if(e.button!==1||!active||inputBlocked())return;
    e.preventDefault();
    if(middleMousePressed)return;
    middleMousePressed=true;togglePointerLock();
  }
  function releaseMiddleMouse(e){if(e.type==='pointercancel'||e.type==='lostpointercapture'||e.button===1||typeof e.buttons==='number'&&!(e.buttons&4))middleMousePressed=false;}
  function releaseLookContact(){const previous=drag;drag=null;mouseLook=null;if(previous)try{if(canvas.hasPointerCapture?.(previous.id))canvas.releasePointerCapture(previous.id);}catch{}}
  function clearInput(preserveMiddle=false){if(!preserveMiddle)middleMousePressed=false;spiderRequest=null;if(!suspended)motion.clearActionInputs?.();keys.clear();held.clear();mobileHeld.clear();waterControls?.reset();mobileAxes={forward:0,sideways:0};mobileControls?.reset();pulses.clear();cruise=false;liftTarget=null;landing=false;releaseLookContact();held.delete('mouse-swing');webAudio.setActive(false);}
  function waitForSpider(run,key){
    if(spiderPrepared)return run();
    if(spiderRequest?.key===key)return {ok:false,pending:true};
    const request={key};spiderRequest=request;notify('战衣正在准备，完成后穿上；你也可以继续步行。');
    ready.then(()=>{if(spiderRequest!==request)return;spiderRequest=null;if(!disposed&&!suspended&&!inputBlocked()){run();updateUI();invalidate();}});
    return {ok:false,pending:true};
  }
  function ensureSpider(){try{return models.ensureMode('spider');}catch{notify('战衣暂未准备成功，可继续步行或稍后重试。');return false;}}
  function catchWave(){if(!active||inputBlocked()||!motion.campusWater.surf())return false;recenter();updateUI();return true;}
  const surfboards=createCampusSurfboards(THREE,scene,motion.campusWater);
  waterControls=createCampusWaterControls({host:$('viewport'),water:motion.campusWater,state:motion.state,canAct:()=>active&&!disposed&&!inputBlocked(),onSurf:catchWave,onBoard:interact});
  function interact(){
    if(!active||inputBlocked())return;
    if(motion.state.mode==='walk'&&motion.state.waterMode!=='dry'){const ok=motion.campusWater.toggleBoard();updateUI();return {ok};}
    if(!interaction)return;
    const hit=interaction.nearest();
    if(hit?.item.mode==='spider'&&!spiderPrepared)return waitForSpider(()=>{
      const current=interaction.nearest();
      // Never claim a different suit or teleport back after the player left.
      if(active&&current?.item.id===hit.item.id&&ensureSpider())return interaction.mount(current);
    },`suit:${hit.item.id}`);
    if(hit?.item.mode==='spider'&&!ensureSpider())return {ok:false,reason:'战衣暂未准备成功'};
    return interaction.mounted?interaction.dismount():interaction.mount(hit);
  }
  function minimumLookPitch(mode=motion.state.mode){return skyQrVisible&&(mode==='walk'||mode==='spider')?WALK_MIN_PITCH:-.35;}
  function clampLookPitch(value){return Math.max(minimumLookPitch(),Math.min(.85,value));}
  function setSkyQrVisible(value){
    const next=value===true;if(next===skyQrVisible)return;
    skyQrVisible=next;
    if(!next&&(motion.state.mode==='walk'||motion.state.mode==='spider')){
      const minimum=minimumLookPitch();
      // Input can already be legal while the rendered camera is still looking
      // up during damping or a view transition. Check both before freezing it.
      const outside=pitch<minimum||active&&!suitView&&camera.getWorldDirection(new THREE.Vector3()).y>Math.sin(-minimum)+1e-6;
      pitch=Math.max(minimum,pitch);
      if(outside&&active&&!suitView){
        if(motion.state.mode==='walk'&&vehicleCamera.transitioning)vehicleCamera.reset(motion.state,vehicleCamera.heading);
        cameraFrame(0,true);
      }
    }
    invalidate();
  }
  function recenter(preserveVehicleCamera=false,smooth=false){handoff=null;sideTrack=false;closeCamera=false;mouseLook=null;yawOffset=0;pitch=view==='first'?.04:motion.state.mode==='spider'?.18:motion.state.mode==='hoverboard'?.12:motion.state.mode==='roadster'?.15:.25;distance=undefined;manualPitch=false;lookHold=0;spiderCamera.reset(motion.state);if(smooth)vehicleCamera.recenter(motion.state);else if(!preserveVehicleCamera)vehicleCamera.reset(motion.state,motion.state.yaw);}
  function setImmersive(value,resize=true){immersive=!!value;document.body.classList.toggle('spider-immersive',active&&motion.state.mode==='spider'&&immersive);document.body.classList.toggle('drive-immersive',active&&['roadster','hoverboard'].includes(motion.state.mode)&&driveImmersive);if(resize)window.dispatchEvent(new Event('resize'));}
  function stopSuitView(){if(!suitView)return;suitView=false;recenter();updateUI();}
  function queueJump(){const s=motion.state;if(s.mode==='walk'){if(s.waterMode==='dry')pulses.set('stride',.1);return;}const freeAir=!['approach','perch'].includes(s.pointPhase)&&!s.grounded&&!s.anchor&&!s.wallContact&&s.airTime>.12;pulses.set(freeAir?'zip':'jump',.12);}
  function cameraFrame(dt,snap=false){
    const spider=motion.state.mode==='spider';
    const cameraState=suitView?{...motion.state,vx:0,vz:0,speed:0,verticalSpeed:0,grounded:true,anchor:null,candidateAnchor:null,lean:0,zipActive:false,diving:false,pointPhase:'idle',pointTarget:null,trickActive:false,trickBlend:0}:motion.state;
    const desired=spider?spiderCamera.update(cameraState,dt,{view,snap,world,groundAt:motion.groundAt,
      lookLocked:pointerLock.locked||lookHold>0||!!drag||mobileControls?.looking||!!mouseLook?.looking||steeringSideways||suitView,comfortable:comfortableCamera,
      heading:suitView?suitAngle:undefined,
      pitch:suitView?suitPitch:(manualPitch||view==='first'?pitch:undefined),distance:suitView?suitDistance:distance
    }):vehicleCamera.update(motion.state,dt,{view,snap,sideTrack,tracking:view==='third'&&motion.state.waterMode==='dry',world,groundAt:motion.groundAt,lookLocked:motion.state.mode==='walk'||pointerLock.locked||lookHold>0||!!drag||mobileControls?.looking||!!mouseLook?.looking,comfortable:comfortableCamera,pitch:manualPitch||view==='first'?pitch:undefined,distance:distance??(motion.state.waterMode==='surf'?5.8:undefined),baseFov:motion.state.waterMode==='surf'?68:motion.state.mode==='roadster'?58:undefined});
    followPosition.set(desired.position.x,desired.position.y,desired.position.z);
    lookTarget.set(desired.target.x,desired.target.y,desired.target.z);
    camera.position.copy(followPosition);controls.target.copy(lookTarget);camera.lookAt(lookTarget);
    if(!spider)models.group.visible=active&&view==='third'&&!(['roadster','hoverboard'].includes(motion.state.mode)&&desired.transitioning);
    if(spider&&desired.roll)camera.rotateZ(desired.roll);
    const targetFov=spider?(suitView?45:desired.fov??58):(desired.fov??savedFov);
    let nextFov=suitView?targetFov:Math.max(45,Math.min(82,targetFov+preferences.value.fovOffset));
    if(handoff){
      handoff.age+=dt;
      const t=Math.min(1,handoff.age/(reduced?.matches?.12:.38)),ease=t*t*(3-2*t);
      followPosition.lerp(handoff.eye,1-ease);
      const s=motion.state,origin={x:s.x,y:s.y+1.05,z:s.z};
      camera.position.copy(clipCameraSegment(origin,followPosition,{world,groundAt:motion.groundAt},.24));
      camera.quaternion.slerp(handoff.orientation,1-ease);
      camera.getWorldDirection(aimPosition);
      controls.target.copy(camera.position).addScaledVector(aimPosition,Math.max(.5,lookTarget.distanceTo(followPosition)));
      nextFov+=(handoff.fov-nextFov)*(1-ease);
      if(t>=1)handoff=null;
    }
    if(!spider&&view==='third'){
      // A clipped boom in a doorway or beside a parked vehicle must not
      // fill the viewport with a backpack. Hysteresis avoids one-frame pops.
      const s=motion.state;
      const minRange=({walk:1.55,scooter:1.85,hoverboard:1.9,roadster:2.65,boat:2.8,helicopter:3.1})[s.mode];
      closeCamera=Math.hypot(camera.position.x-s.x,camera.position.y-s.y-1.1,camera.position.z-s.z)<minRange+(closeCamera?.22:0);
      if(closeCamera)models.group.visible=false;
    }
    if(Math.abs(nextFov-camera.fov)>.005){camera.fov=nextFov;camera.updateProjectionMatrix();}
    if(spider){
      camera.updateMatrixWorld();
      const anchor=motion.state.anchor||(motion.state.zipActive?motion.state.zipAnchors?.[0]:null)||motion.state.candidateAnchor;
      $('web-aim').hidden=!anchor||suitView;
      if(anchor){aimPosition.set(anchor.x,anchor.y,anchor.z).project(camera);const width=canvas.clientWidth,height=canvas.clientHeight;
        $('web-aim').hidden=suitView||aimPosition.z>1||aimPosition.z< -1||Math.abs(aimPosition.x)>.94||Math.abs(aimPosition.y)>.92;
        $('web-aim').style.left=`${(aimPosition.x*.5+.5)*width}px`;$('web-aim').style.top=`${(-aimPosition.y*.5+.5)*height}px`;
        $('web-aim').dataset.attached=String(!!motion.state.anchor);
      }
      const pointBusy=['approach','perch'].includes(motion.state.pointPhase),point=pointBusy?motion.state.pointTarget:motion.state.candidatePoint;
      const marker=$('web-point-aim');marker.hidden=!point||suitView;
      if(point){aimPosition.set(point.x,point.y,point.z).project(camera);
        marker.hidden=suitView||aimPosition.z>1||aimPosition.z< -1||Math.abs(aimPosition.x)>.94||Math.abs(aimPosition.y)>.92;
        marker.style.left=`${(aimPosition.x*.5+.5)*canvas.clientWidth}px`;marker.style.top=`${(-aimPosition.y*.5+.5)*canvas.clientHeight}px`;
        marker.dataset.committed=String(pointBusy);
      }
      $('web-speed-shade').style.opacity=suitView||comfortableCamera?'0':String(Math.min(.6,Math.max(0,(Math.hypot(motion.state.speed,motion.state.diving?motion.state.verticalSpeed:0)-9)/40)));
    }
    controls.dispatchEvent({type:'change'});
  }
  function setView(next){if(suspended)return;if(next===view){if(active)canvas.focus({preventScroll:true});return;}if(next==='first')suitView=false;view=next;recenter(true);camera.near=view==='first'?.06:.12;camera.updateProjectionMatrix();models.group.visible=active&&(view==='third'||motion.state.mode==='spider');updateUI();if(active){cameraFrame(0,true);canvas.focus({preventScroll:true});}}
  function updateUI(){
    const s=motion.state,spider=s.mode==='spider';
    waterControls.update();
    document.querySelectorAll('[data-player-mode]').forEach(button=>{
      button.setAttribute('aria-pressed',String(active&&button.dataset.playerMode===s.mode));
    });
    updateElement('player-mode-label',{textContent:s.mode==='walk'&&s.waterMode!=='dry'?({swim:'游泳',board:'冲浪板',surf:'冲浪'}[s.waterMode]||modeNames[s.mode]):modeNames[s.mode]});
    updateElement('pointer-lock-hint',{hidden:!active||!pointerLock.locked});
    const lockState=pointerLock.locked?'locked':pointerLock.pending?'pending':!pointerLock.supported?'unsupported':pointerLockNotice?'error':'idle';
    const lockButton=$('player-mouse-toggle');
    if(lockButton){
      lockButton.textContent=pointerLock.locked?'释放鼠标':pointerLock.pending?'取消锁定请求':'锁定鼠标';
      lockButton.disabled=!active||inputBlocked();
      lockButton.setAttribute('aria-pressed',String(pointerLock.locked));lockButton.setAttribute('aria-busy',String(pointerLock.pending));
      lockButton.dataset.state=lockState;
    }
    const lockStatus=$('player-mouse-status');
    if(lockStatus){
      lockStatus.textContent=pointerLock.locked?'鼠标已锁定，按 Esc 或点击“释放鼠标”退出。':pointerLock.pending?'正在请求鼠标锁定，请处理浏览器的授权提示。':pointerLockNotice||(!pointerLock.supported?pointerLockExplanation({name:'NotSupportedError'}):'');
      lockStatus.hidden=!active||!lockStatus.textContent;
      lockStatus.dataset.state=lockState;lockStatus.dataset.errorName=pointerLock.error?.name||'';
    }
    updateElement('player-look-reticle',{hidden:!active||inputBlocked()||suitView||!(pointerLock.locked||comfortableCamera)});
    $('viewport').classList.toggle('pointer-locked',active&&pointerLock.locked);
    const hud=$('player-hud');
    if(hud)Object.assign(hud.dataset,{
      pointerLockSupported:String(pointerLock.supported),pointerLocked:String(pointerLock.locked),pointerLockPending:String(pointerLock.pending),comfortableCamera:String(comfortableCamera),
      mode:s.mode,waterMode:s.waterMode??'dry',view,inspect:String(suitView),suspended:String(suspended),spiderPreparation:preparationState,
    });
    updateElement('web-target-status',{hidden:!active||!spider});
    updateElement('web-speed-shade',{hidden:!active||!spider});
    if(!active||!spider){
      updateElement('web-aim',{hidden:true});
      updateElement('web-point-aim',{hidden:true});
    }
    if(spider){
      const attached=!!s.anchor,ready=!!s.candidateAnchor;
      const pointBusy=['approach','perch'].includes(s.pointPhase);
      const releaseHint=attached?({entry:'接丝过渡',downswing:'下摆蓄速',bottom:'谷底 · 松丝前冲',upswing:'上摆 · 松丝腾高'}[s.swingPhase]||'松丝保留惯性'):'空格起跳 · E 接丝';
      const target=$('web-target-status');
      if(target)target.dataset.state=attached||s.zipActive?'attached':ready?'ready':'searching';
      let targetLabel=suitView?'移动鼠标环视':s.diving?'松开 X · E 接丝':s.zipActive?'蛛丝前冲 · WASD 控向':attached?`${releaseHint} · 松手后重按换点`:ready?'按 E / 左键挂丝':s.wallContact?'空格蹬墙跃出':s.grounded?'空格起跳 / WASD 移动后找挂点':'暂无可见挂点 · 调整方向后重按';
      if(!suitView&&pointBusy)targetLabel=s.pointPhase==='approach'?'接近屋沿时按空格弹射':'空格弹射 · E 接丝';
      else if(!suitView&&s.trickActive)targetLabel='松开 T 收招 · E 接丝';
      updateElement('web-target-label',{textContent:targetLabel});
    }
    const basics={
      walk:'WASD 移动 · Shift 奔跑 · 空格跳跃',
      scooter:'WASD 骑行 · Shift 加速 · 空格刹车',
      roadster:'WASD 驾驶 · 按住 Q 喷气，松开下落',
      helicopter:'Q / E 升降 · Shift 加速 · 空格悬停',
      hoverboard:'WASD 移动 · Q / E 升降 · Shift 加速',
      spider:'WASD 控向 · 空格起跳\nE / 左键挂丝 · 松手后重按换点',
      boat:'WASD 航行 · 空格减速 · Shift 加速',
    };
    if(s.mode==='walk'&&s.waterMode!=='dry')basics.walk='WASD 移动 · 空格 / Q 上浮 · C / E 下潜 · F 上下板 · G 冲浪';
    const escapeHint=pointerLock.locked?'Esc 释放，再按退出':'Esc 退出';
    const actionHint=!interaction||s.waterMode!=='dry'?'':s.mode==='walk'?'靠近载具 / 战衣 · F 使用':s.mode==='spider'?'F 空中前冲 / 地面脱下战衣':s.mode==='boat'?'靠岸停稳 · F 下船':'停稳落地 · F 下车';
    const lookHint=spider?'移动鼠标转动视角':'移动鼠标环视 · R 侧跟拍 · C 回正';
    const trackingButton=$('player-track-toggle');
    trackingButton.hidden=spider;
    trackingButton.setAttribute('aria-pressed',String(sideTrack));
    trackingButton.textContent=sideTrack?'退出跟拍':'侧跟拍';
    if(s.mode==='walk'&&s.waterMode==='dry')basics.walk+='\n按镜头方向移动 · 奔跑时跳跃可向前跃出';
    let helpText=`${lookHint}\n${basics[s.mode]}${actionHint?'\n'+actionHint:''}\n中键 / L 锁定鼠标 · V 切视角 · H 净屏 · ${escapeHint}`;
    const nearby=active&&!suspended&&s.waterMode==='dry'?interaction?.nearest():null;
    updateElement('transport-interact',{hidden:!nearby});
    updateElement('transport-interact-label',{textContent:nearby?`${nearby.item.mode==='spider'?'穿上':nearby.item.mode==='boat'?'登上':'驾驶'}${nearby.item.label}`:''});
    updateElement('resume-exploration',{hidden:active||suspended||!interaction});
    mobileControls?.update({active,suspended,mode:s.mode,view,continuous,sideTrack,swimming:s.mode==='walk'&&s.waterMode!=='dry',pointReady:!!s.candidatePoint,pointPhase:s.pointPhase,canInteract:!!nearby||!!interaction?.mounted,
      interactionLabel:nearby?`${nearby.item.mode==='spider'?'穿上':'使用'}${nearby.item.label}`:s.mode==='spider'?'脱下战衣':s.mode==='boat'?'靠岸下船':'落地 / 停稳下车'});
    if(mobileControls?.enabled){
      const touchHelp={walk:'左侧轻推走，推远跑 · 右侧环视 · 奔跑时跳跃可前跃',scooter:'摇杆骑行 · 按住刹车后下车',roadster:'摇杆驾驶 · 按住喷气飞起，松开下落',helicopter:'摇杆移动 · 按住升降 · 落地后下机',hoverboard:'摇杆移动 · 按住升降 · 落地后退出',boat:'摇杆航行 · 刹车停稳，靠岸下船',spider:'按住「摆荡」挂丝 · 松开后重按换点\n「定点弹射」锁定屋沿，再点「跳跃」弹出'};
      helpText=touchHelp[s.mode];
      if(spider){const target=$('web-target-label');if(target)target.textContent=target.textContent.replaceAll('按 E / 左键挂丝','按住「摆荡」').replaceAll('空格','「跳跃」').replaceAll('WASD','摇杆').replaceAll('E 接丝','按住「摆荡」').replaceAll('松开 X','松开「俯冲」').replaceAll('松开 T','松开「空中特技」');}
    }
    renderControlHints($('player-help'),helpText,{document,keycaps:!mobileControls?.enabled});
    const summary=mobileControls?.enabled
      ?(s.mode==='walk'&&s.waterMode==='dry'?'轻推走，推远跑 · 右侧环视':helpText.split('\n')[0])
      :s.mode==='spider'?'空格起跳 · E 挂丝 · 松手荡出':basics[s.mode].split('\n')[0];
    updateElement('player-guide-summary',{textContent:sideTrack?(mobileControls?.enabled?'侧面跟拍 · 再点跟拍退出':'侧面跟拍 · R 退出 · H 净屏'):summary});
    updateElement('player-view-toggle',{textContent:view==='first'?'第三人称':'第一人称',disabled:!active||inputBlocked()});
    $('player-view-toggle')?.setAttribute('aria-label',`切换到${view==='first'?'第三':'第一'}人称视角`);
    updateElement('web-point-label',{textContent:mobileControls?.enabled?'定点':'G'});
  }
  function armRoadsterJet(){
    if(motion.state.mode!=='roadster')return false;
    if(!motion.state.flightEnabled){const result=motion.setFlightEnabled(true);if(result?.ok===false){notify(result.reason);return false;}}
    liftTarget=null;landing=false;return true;
  }
  function toggleFlight(){
    if(motion.state.mode!=='roadster')return;
    clearInput();const result=motion.setFlightEnabled(!motion.state.flightEnabled);
    if(result?.ok===false)notify(result.reason);
    updateUI();
  }
  function resetSpawn(mode=motion.state.mode){
    if(spawnPose){
      const placed=motion.placeWalker(spawnPose);
      return placed.ok?motion.setMode(mode):placed;
    }
    const spawn=motion.reset(0,mode);
    return {ok:spawn.mode===mode&&!spawn.blockedReason,reason:spawn.blockedReason};
  }
  function enter(mode,transfer=false){
    if(suspended)return {ok:false,reason:'活动已暂停'};
    if(mode==='spider'&&!spiderPrepared)return waitForSpider(()=>enter(mode),'mode:spider');
    if(mode==='spider'&&!ensureSpider())return {ok:false,reason:'战衣暂未准备成功'};
    spiderRequest=null;
    if(!active){
      onEnter();
      if(!initialized){
        const spawn=resetSpawn(mode);
        if(!spawn.ok){notify(spawn.reason||'该位置没有足够净空');return;}
        initialized=true;
      }
      savedNear=camera.near;savedFov=camera.fov;
    }
    const result=motion.setMode(mode);
    if(result?.ok===false){notify(result.reason);return;}
    wake.reset();updateElement('motion-readout',{hidden:true});
    continuous=transfer&&active;
    if(continuous){
      // Carry direction through a mount. Never carry an action (e.g. a
      // held brake becoming a jump, or a jet becoming a web press).
      for(const key of keys)if(!movingKeys.has(key))keys.delete(key);
      held.clear();mobileHeld.clear();pulses.clear();liftTarget=null;cruise=false;landing=false;
      releaseLookContact();webAudio.setActive(false);transferCamera();if(mode==='spider')sideTrack=false;
    }else{clearInput();recenter();}
    active=true;suitView=false;controls.enabled=false;
    canvas.focus({preventScroll:true});$('player-hud').hidden=false;
    $('viewport').classList.add('playing');document.body.classList.toggle('campus-playing',!!interaction);$('viewport').classList.toggle('spider-playing',mode==='spider');$('viewport').classList.toggle('drive-playing',mode==='roadster'||mode==='hoverboard');setImmersive(immersive,!continuous);models.group.visible=view==='third'||motion.state.mode==='spider';
    camera.near=view==='first'?.06:.12;camera.updateProjectionMatrix();
    models.update({...motion.state,view},0);cameraFrame(0,true);updateUI();continuous=false;invalidate();onModeChange(motion.state.mode);
  }
  function enterAt(pose){
    if(suspended)return {ok:false,reason:'活动已暂停'};
    const result=motion.placeWalker(pose);
    if(!result.ok)return result;
    initialized=true;view='first';enter('walk');
    if(Number.isFinite(pose.pitch)){pitch=clampLookPitch(pose.pitch);manualPitch=true;cameraFrame(0,true);invalidate();}
    return result;
  }
  function exit(){
    spiderRequest=null;preferencesUI?.close();
    if(!active)return;
    wake.reset();setCleanView(false);handoff=null;
    active=false;surfboards.root.visible=false;pointerLock.release();suitView=false;clearInput();setImmersive(immersive);motion.suspend?.();motion.state.speed=0;models.group.visible=false;
    controls.enabled=true;camera.near=savedNear;camera.fov=savedFov;camera.updateProjectionMatrix();
    // Clear OrbitControls' residual damping from before entering the player.
    controls.enableDamping=false;controls.update();controls.enableDamping=true;
    $('player-hud').hidden=true;document.body.classList.remove('campus-playing');$('viewport').classList.remove('playing','spider-playing','drive-playing');updateUI();invalidate();onModeChange('walk');
  }
  on(window,'keydown',e=>{
    const code=(!e.code||e.code==='Unidentified')&&/^[lL]$/.test(e.key||'')?'KeyL':e.code;
    if(!active||e.isComposing||e.keyCode===229||e.metaKey||e.ctrlKey||e.altKey||editing(e.target)||inputBlocked()||!codes.has(code))return;
    // Ignore a key held across an administrative pause or focus loss.
    if(e.repeat&&!keys.has(code))return;
    // A focused toolbar/touch button owns Space; the canvas owns game actions.
    if(code==='Space'&&e.target?.closest?.('button'))return;
    e.preventDefault();
    if(suitView&&!['Escape','KeyV','KeyC'].includes(code))stopSuitView();
    if(code==='Escape'){if(e.repeat)return;if(cleanView&&!pointerLock.locked){setCleanView(false);return;}if(pointerLock.locked||pointerLock.pending){pointerLock.release();return;}if(performance.now()<escapeReleaseUntil)return;exit();return;}
    if(code==='KeyR'){if(!e.repeat)toggleTracking();return;}
    if(code==='KeyH'&&!mobileControls?.enabled){if(!e.repeat)setCleanView(!cleanView);return;}
    if(code==='KeyL'){if(!e.repeat)togglePointerLock();return;}
    if(code==='KeyV'){if(!e.repeat)setView(view==='third'?'first':'third');return;}
    if(code==='KeyG'&&motion.state.mode==='walk'&&motion.state.waterMode!=='dry'){if(!e.repeat)catchWave();return;}
    if(code==='KeyG'&&motion.state.mode==='spider'){if(!e.repeat){pulses.set('point',.12);}return;}
    if(code==='KeyF'){if(!e.repeat){if((interaction||motion.state.waterMode!=='dry')&&(motion.state.mode!=='spider'||motion.state.grounded)){interact();updateUI();}else if(motion.state.mode==='spider'){pulses.set('zip',.12);}else toggleFlight();}return;}
    if(code==='KeyC'&&!(motion.state.mode==='walk'&&motion.state.waterMode!=='dry')){recenter(false,true);return;}
    if(code==='Space'){cruise=false;liftTarget=null;landing=false;if(motion.state.mode==='spider'||motion.state.mode==='walk'&&motion.state.waterMode==='dry'){if(!e.repeat)queueJump();return;}}
    if(code==='KeyQ'||code==='KeyE'){
      liftTarget=null;landing=false;
      if(code==='KeyQ'&&motion.state.mode==='roadster'){
        if(e.repeat&&!keys.has('KeyQ'))return;
        if(!e.repeat&&!armRoadsterJet())return;
      }
    }
    if(['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(code))landing=false;
    keys.add(code);
  });
  on(window,'keyup',e=>{keys.delete(e.code);});
  const loseFocus=()=>{clearInput();pointerLock.release();};
  on(window,'blur',loseFocus);on(document,'visibilitychange',loseFocus);
  const seedMouse=e=>{mouseLook={id:e.pointerId,x:e.clientX,y:e.clientY,looking:false};lookHold=1.5;};
  on(canvas,'pointerenter',e=>{if(active&&!inputBlocked()&&!pointerLock.locked&&e.pointerType==='mouse')seedMouse(e);});
  on(canvas,'pointerdown',e=>{
    if(!active||inputBlocked())return;
    if(e.pointerType==='mouse'&&e.button===1){pressMiddleMouse(e);return;}
    focusCanvas();
    if(e.pointerType==='mouse'){
      const wasLooking=!!mouseLook?.looking;seedMouse(e);mouseLook.looking=wasLooking;
      if(motion.state.mode==='spider'&&e.button===0&&!suitView){held.add('mouse-swing');}
      return;
    }
    if(drag&&drag.id!==e.pointerId)return;
    measureLookViewport();
    e.preventDefault?.();
    try{canvas.setPointerCapture?.(e.pointerId);}catch{}
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};lookHold=1.5;
  });
  function applyLook(deltaX,deltaY,touch=false){
    const {x:dx,y:dy}=controlLookDelta(deltaX,deltaY,{touch,...lookViewport,preferences:preferences.value});
    if(!Number.isFinite(dx)||!Number.isFinite(dy)||(!dx&&!dy))return;
    if(suitView){suitAngle-=dx;suitPitch=Math.max(-.35,Math.min(.85,suitPitch+dy));}
    else{
      if(motion.state.mode==='spider')spiderCamera.rotate(-dx);else{yawOffset-=dx;vehicleCamera.rotate(-dx);}
      if(dy){pitch=clampLookPitch(pitch+dy);manualPitch=true;}
    }
    lookHold=1.5;
  }
  // MouseEvent is used under pointer lock for engines that do not emit
  // PointerEvent movement there. Hover input is skipped to avoid double turns.
  on(document,'mousemove',e=>{
    if(active&&pointerLock.locked&&!inputBlocked())applyLook(e.movementX,e.movementY);
  });
  // Pointer Lock guarantees MouseEvents; some engines omit PointerEvents.
  on(document,'mousedown',e=>{if(pointerLock.locked&&active&&!inputBlocked()&&motion.state.mode==='spider'&&e.button===0&&!suitView){held.add('mouse-swing');}});
  on(document,'mouseup',e=>{releaseMiddleMouse(e);if(e.button===0)held.delete('mouse-swing');});
  on(window,'mouseup',releaseMiddleMouse);on(canvas,'mouseup',releaseMiddleMouse);
  on(canvas,'pointermove',e=>{
    if(!active||inputBlocked()){mouseLook=null;return;}
    if(pointerLock.locked)return;
    const mouse=e.pointerType==='mouse';
    // Only a press on the canvas starts a web. Hovering from a HUD button
    // with a held mouse button must never initiate traversal.
    if(mouse&&!(e.buttons&1))held.delete('mouse-swing');
    if(mouse&&(!mouseLook||mouseLook.id!==e.pointerId)){seedMouse(e);return;}
    const pointer=mouse?mouseLook:drag;
    if(!pointer||pointer.id!==e.pointerId)return;
    const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
    pointer.x=e.clientX;pointer.y=e.clientY;
    if(!Number.isFinite(dx)||!Number.isFinite(dy)||(!dx&&!dy))return;
    if(mouse)mouseLook.looking=true;
    applyLook(dx,dy,!mouse);
  });
  const releasePointer=e=>{if(e.pointerType!=='mouse'){if(drag?.id===e.pointerId)releaseLookContact();return;}releaseMiddleMouse(e);mouseLook=null;held.delete('mouse-swing');};
  on(canvas,'pointerup',e=>{if(e.pointerType==='mouse'){releaseMiddleMouse(e);held.delete('mouse-swing');}else releasePointer(e);});
  on(canvas,'pointercancel',releasePointer);on(canvas,'lostpointercapture',releasePointer);
  on(window,'pointerup',releasePointer);on(window,'pointercancel',releasePointer);
  on(canvas,'pointerleave',e=>{if(e.pointerType==='mouse'&&!pointerLock.locked){mouseLook=null;held.delete('mouse-swing');}});
  on(canvas,'wheel',e=>{if(!active)return;e.preventDefault();if(suitView){suitDistance=Math.max(1.8,Math.min(6,suitDistance*Math.exp(e.deltaY*.001)));return;}const base=motion.state.mode==='helicopter'?18:motion.state.mode==='roadster'?9.4:motion.state.mode==='hoverboard'?8.8:motion.state.mode==='spider'?6.6:motion.state.mode==='scooter'?8.8:6.4;distance=Math.max(2,Math.min(35,(distance??base)*Math.exp(e.deltaY*.001)));},{passive:false});
  on(canvas,'contextmenu',e=>{if(active)e.preventDefault();});
  on(canvas,'auxclick',e=>{if(active&&e.button===1)e.preventDefault();});
  on(canvas,'mousedown',pressMiddleMouse);
  on($('player-mouse-toggle'),'click',togglePointerLock);
  function setGuideExpanded(expanded){
    updateElement('player-guide-detail',{hidden:!expanded});
    $('player-guide-toggle')?.setAttribute('aria-expanded',String(expanded));
    updateElement('player-guide-toggle',{textContent:expanded?'收起指引':'操作指引'});
  }
  on($('player-guide-toggle'),'click',()=>setGuideExpanded($('player-guide-detail')?.hidden!==false));
  on($('player-hud'),'keydown',event=>{
    if(event.key==='Escape'&&$('player-guide-detail')?.hidden===false){event.stopPropagation();event.preventDefault();setGuideExpanded(false);$('player-guide-toggle')?.focus();}
  });
  on($('player-view-toggle'),'click',()=>setView(view==='first'?'third':'first'));
  on($('look-sensitivity'),'input',e=>{const value=Number(e.target.value);if(Number.isFinite(value))preferences.set({sensitivity:value});});
  document.querySelectorAll('[data-player-mode]').forEach(b=>on(b,'click',()=>enter(b.dataset.playerMode)));
  on($('player-track-toggle'),'click',toggleTracking);
  on($('transport-interact'),'click',()=>{if(active){interact();canvas.focus({preventScroll:true});updateUI();}});
  on($('resume-exploration'),'click',()=>enter(motion.state.mode));
  document.querySelectorAll('[data-player-camera]').forEach(b=>on(b,'click',()=>setView(b.dataset.playerCamera)));
  document.querySelectorAll('[data-player-input]').forEach(b=>{
    const key=b.dataset.playerInput;
    on(b,'pointerdown',e=>{e.preventDefault();stopSuitView();if(key==='up'&&motion.state.mode==='roadster'&&!armRoadsterJet())return;b.setPointerCapture(e.pointerId);if(key==='jump')queueJump();else if(key==='zip'||key==='point')pulses.set(key,.12);else held.add(key);if(['brake','back'].includes(key)){cruise=false;liftTarget=null;landing=false;}if(['forward','left','right'].includes(key))landing=false;if(['up','down'].includes(key)){liftTarget=null;landing=false;}});
    on(b,'pointerup',()=>{held.delete(key);});on(b,'pointercancel',()=>{held.delete(key);});on(b,'lostpointercapture',()=>{held.delete(key);});
    // Pointer release already ends a hold. Only keyboard/assistive activation
    // needs a short pulse; the synthetic click after release must not restart it.
    on(b,'click',e=>{if(e.detail===0){if(key==='up'&&motion.state.mode==='roadster'&&!armRoadsterJet())return;if(!['swing','reel','jump','zip','dive','point','trick'].includes(key))pulses.set(key,.28);else{if(key==='jump')queueJump();if(key==='zip'||key==='point')pulses.set(key,.12);if(key==='trick')pulses.set('trick',.78);}}if(['brake','back'].includes(key)){cruise=false;liftTarget=null;landing=false;}if(['forward','left','right'].includes(key))landing=false;if(['up','down'].includes(key)){liftTarget=null;landing=false;}});
  });
  on($('player-side-view'),'click',()=>{mouseLook=null;setView('third');yawOffset=.95;pitch=motion.state.mode==='hoverboard'?.22:.28;manualPitch=true;lookHold=4;spiderCamera.rotate(.95);const delta=motion.state.yaw+.95-vehicleCamera.heading;vehicleCamera.rotate(Math.atan2(Math.sin(delta),Math.cos(delta)));distance=motion.state.mode==='hoverboard'?8.8:motion.state.mode==='spider'?5.2:9.4;cameraFrame(0,motion.state.mode==='spider');});
  on($('exit-player'),'click',exit);on($('player-recenter'),'click',()=>{recenter(false,true);canvas.focus({preventScroll:true});});
  on($('walk-controls'),'click',()=>{const expanded=$('player-hud').classList.toggle('walk-controls-open');$('walk-controls').setAttribute('aria-expanded',String(expanded));$('walk-controls').textContent=expanded?'收起操作':'展开操作';});
  on($('player-cruise'),'click',()=>{cruise=!cruise;canvas.focus({preventScroll:true});updateUI();});
  on($('player-flight-toggle'),'click',toggleFlight);
  on($('web-immersive'),'click',()=>{setImmersive(!immersive);updateUI();});
  on($('web-controls'),'click',()=>{const open=$('player-hud').classList.toggle('controls-open');$('web-controls').setAttribute('aria-expanded',String(open));});
  on($('web-suit'),'click',()=>{const next=!suitView;clearInput();suitView=next;setView('third');suitAngle=motion.state.yaw+Math.PI+.28;suitPitch=.03;suitDistance=3.15;spiderCamera.reset(motion.state,suitView?suitAngle:motion.state.yaw);updateUI();cameraFrame(0,true);});
  on($('web-audio'),'click',async()=>{await webAudio.setEnabled(!webAudio.enabled);updateUI();});
  on($('web-comfort'),'click',()=>{preferences.set({comfortableCamera:!comfortableCamera});updateUI();invalidate();});
  on($('drive-immersive'),'click',()=>{driveImmersive=!driveImmersive;setImmersive(immersive);updateUI();});
  on($('drive-comfort'),'click',()=>{preferences.set({comfortableCamera:!comfortableCamera});updateUI();});
  on($('drive-controls'),'click',()=>{const open=$('player-hud').classList.toggle('controls-open');$('drive-controls').setAttribute('aria-expanded',String(open));});
  const takeoff=$('player-takeoff');let suppressJetKeyboardClick=false;
  on(takeoff,'pointerdown',e=>{
    if(motion.state.mode!=='roadster')return;e.preventDefault();
    if(!armRoadsterJet())return;takeoff.setPointerCapture(e.pointerId);held.add('roadster-jet');updateUI();
  });
  for(const event of['pointerup','pointercancel','lostpointercapture'])on(takeoff,event,()=>{held.delete('roadster-jet');});
  on(takeoff,'keydown',e=>{
    if(motion.state.mode!=='roadster'||!['Space','Enter'].includes(e.code))return;
    if(e.repeat&&!held.has('roadster-jet'))return;
    e.preventDefault();suppressJetKeyboardClick=true;if(armRoadsterJet())held.add('roadster-jet');
  });
  on(takeoff,'keyup',e=>{if(['Space','Enter'].includes(e.code)){held.delete('roadster-jet');e.preventDefault();}});
  on(takeoff,'blur',()=>{held.delete('roadster-jet');suppressJetKeyboardClick=false;});
  on(takeoff,'click',e=>{
    if(motion.state.mode==='roadster'){
      // Accessible activation gets one brief pulse, never a latched motor.
      if(e.detail===0&&!suppressJetKeyboardClick&&armRoadsterJet())pulses.set('roadster-jet',.28);
      suppressJetKeyboardClick=false;updateUI();return;
    }
    landing=false;cruise=false;liftTarget=liftTarget===null?Math.max(20.14,motion.state.y):null;canvas.focus({preventScroll:true});updateUI();
  });
  on($('player-land'),'click',()=>{
    if(motion.state.mode==='roadster'){clearInput();motion.setFlightEnabled(false);canvas.focus({preventScroll:true});updateUI();return;}
    const next=!landing;clearInput();landing=next;canvas.focus({preventScroll:true});updateUI();
  });
  on($('player-reset'),'click',()=>{clearInput();suitView=false;const result=resetSpawn();if(!result.ok)notify(result.reason);recenter();models.update({...motion.state,view},0);cameraFrame(0,true);updateUI();});
  function setSuspended(value){
    const next=!!value;if(next===suspended)return;
    suspended=next;
    if(suspended){preferencesUI?.close();setCleanView(false);wake.reset();}
    // Keep the exact physical pose/velocity while paused. Internal action
    // buffers are discarded on resume, before the next physics step.
    clearInput();suppressJetKeyboardClick=false;
    if(suspended)pointerLock.release();
    updateUI();invalidate();
  }
  function tick(dt){
    if(!active||disposed||suspended)return false;
    if(inputBlocked()){clearInput();pointerLock.release();return false;}
    lookHold=Math.max(0,lookHold-dt);
    if(suitView){wake.reset();webAudio.setActive(false);models.update({...motion.state,view:'third',inspection:true,speed:0,vx:0,vz:0,verticalSpeed:0,pitch:0,lean:0,grounded:true,anchor:null,traversalPhase:'ground',landingImpact:0,releaseTime:10,zipActive:false,zipAnchors:[],zipStrength:0,diving:false,diveBlend:0,pointPhase:'idle',pointTarget:null,pointProgress:0,trickActive:false,trickPhase:'idle',trickBlend:0,trickRotation:{x:0,y:0,z:0}},dt);cameraFrame(dt);return true;}
    const pressed=(key,...code)=>held.has(key)||mobileHeld.has(key)||(pulses.get(key)||0)>0||code.some(c=>keys.has(c));
    const spider=motion.state.mode==='spider',walking=motion.state.mode==='walk',board=motion.state.mode==='hoverboard',car=motion.state.mode==='roadster';
    const swimming=walking&&motion.state.waterMode!=='dry';
    const brake=!spider&&!swimming&&pressed('brake',walking?'KeyX':'Space');
    const swimVertical=swimming?waterControls.vertical||Number(pressed('up','Space','KeyQ'))-Number(pressed('down','KeyC','KeyE')):0;
    if(brake){cruise=false;liftTarget=null;landing=false;}
    let vertical=spider||brake?0:Number(pressed('up','KeyQ')||car&&pressed('roadster-jet'))-Number(pressed('down','KeyE'));
    if(car&&pressed('down','KeyE'))vertical=0;
    if(landing){if(motion.state.grounded)landing=false;else vertical=board?0:-.8;}
    if(liftTarget!==null){
      const remaining=liftTarget-motion.state.y;
      if(remaining<=.01&&Math.abs(motion.state.verticalSpeed)<.05)liftTarget=null;
      else if(motion.state.mode!=='roadster'&&!board)vertical=Math.min(1,remaining/4); // Other flight modes use a tapered climb rate.
    }
    const digitalForward=Number(pressed('forward','KeyW','ArrowUp')||cruise)-Number(pressed('back','KeyS','ArrowDown'));
    const digitalSideways=Number(pressed('right','KeyD','ArrowRight'))-Number(pressed('left','KeyA','ArrowLeft'));
    const forward=digitalForward||mobileAxes.forward,sideways=digitalSideways||mobileAxes.sideways;
    // Keyboard and thumbstick share the view's horizontal basis. A walking
    // avatar turns toward this vector; its yaw never steers the camera back.
    // Vehicles keep their wheel/heading steering inputs below.
    steeringSideways=spider&&(sideways!==0||forward<0);
    const heading=spider?spiderCamera.heading:vehicleCamera.heading,length=Math.max(1,Math.hypot(forward,sideways));
    const moveX=(Math.cos(heading)*sideways-Math.sin(heading)*forward)/length;
    const moveZ=(-Math.sin(heading)*sideways-Math.cos(heading)*forward)/length;
    motion.step(dt,{swimVertical,forward:board&&landing?0:forward,turn:board&&landing?0:-sideways,vertical,lift:car?Math.max(0,vertical):undefined,brake:brake||landing&&!board,
      altitudeTarget:board&&landing?motion.groundAt(motion.state.x,motion.state.z,0,motion.state.y).height:board&&liftTarget!==null?liftTarget:undefined,fast:pressed('fast','ShiftLeft','ShiftRight')||walking&&!swimming&&mobileControls?.sprinting,
      ...(spider||walking?{moveX,moveZ,aimYaw:heading}:{}),
      swing:spider&&(pressed('swing','KeyE')||held.has('mouse-swing')),jump:walking&&!swimming?pulses.has('stride'):spider&&pressed('jump','Space'),zip:spider&&pressed('zip'),dive:spider&&pressed('dive','KeyX'),point:spider&&pressed('point'),trick:spider&&pressed('trick','KeyT'),trickX:sideways,trickY:forward,reel:spider&&pressed('reel','KeyQ')});
    pulses.delete('stride');
    webAudio.setActive(spider);if(spider)webAudio.tick(motion.state);
    pulses.forEach((v,k)=>{if(v<=dt)pulses.delete(k);else pulses.set(k,v-dt);});
    models.update({...motion.state,view},dt);models.group.visible=view==='third'||motion.state.mode==='spider';cameraFrame(dt);
    updateMotionDisplay(dt);
    surfboards.update(motion.state);waterControls.update();
    worldTransport?.update(dt,motion.state);
    uiElapsed+=dt;if(uiElapsed>(walking&&motion.state.speed>.1?.085:.15)){updateUI();uiElapsed=0;}invalidate();return true;
  }
  function captureActivityPose(){
    if(!active)return null;
    const fields=['x','y','z','yaw','vx','vz','speed','verticalSpeed','grounded','flightEnabled','pitch','lean','rotorPower','altitudeTarget','strideHeight','stridePower','stridePhase','strideGrip'];
    return {mode:motion.state.mode,transport:interaction?.capture(),view,sideTrack,pitch,distance:distance??null,yawOffset,manualPitch,lookHeading:motion.state.mode==='spider'?spiderCamera.heading:vehicleCamera.heading,state:Object.fromEntries(fields.map(k=>[k,motion.state[k]])),camera:{position:camera.position.toArray(),quaternion:camera.quaternion.toArray(),fov:camera.fov}};
  }
  function restoreActivityPose(saved){
    if(suspended||!saved||!modeNames[saved.mode]||!['first','third'].includes(saved.view))return false;
    // Do not claim inventory or partially mutate the physical mode while an
    // asynchronous skin preparation still prevents a synchronous restore.
    if(saved.mode==='spider'&&!spiderPrepared)return false;
    if(!['x','y','z','yaw'].every(k=>Number.isFinite(saved.state?.[k]))||Math.abs(saved.state.x)>6000||Math.abs(saved.state.z)>6000||saved.state.y< -10||saved.state.y>1000)return false;
    // A restored scene vehicle must still refer to the claimed world item.
    // Reject incompatible snapshots without losing the current inventory lease.
    if(interaction){
      if(saved.mode==='walk'?!!saved.transport:!saved.transport||saved.transport.mode!==saved.mode)return false;
      if(interaction.mounted&&(!saved.transport||interaction.mounted.item.id!==saved.transport.id||interaction.mounted.item.mode!==saved.mode))return false;
    }
    const newLease=interaction&&saved.transport&&!interaction.mounted;
    if(interaction&&saved.transport&&!interaction.restore(saved.transport))return false;
    // Restore through the physics layer: stale coordinates cannot bypass new
    // geometry, and private flight velocity must agree with the public state.
    const restored=motion.restorePose(saved.state,saved.mode);
    if(!restored.ok){if(newLease)interaction.cancelRestore();return false;}
    if(interaction?.mounted&&saved.mode==='scooter')models.setScooterAppearance(interaction.mounted.item.appearance);
    initialized=true;
    enter(saved.mode);if(!active||motion.state.mode!==saved.mode)return false;
    view=saved.view;sideTrack=view==='third'&&saved.mode!=='spider'&&saved.sideTrack===true;
    pitch=Number.isFinite(saved.pitch)?Math.max(saved.mode==='walk'||saved.mode==='spider'?minimumLookPitch(saved.mode):-1.4,Math.min(1.4,saved.pitch)):.25;
    camera.near=view==='first'?.06:.12;camera.updateProjectionMatrix();
    yawOffset=Number.isFinite(saved.yawOffset)?saved.yawOffset:0;manualPitch=!!saved.manualPitch;distance=Number.isFinite(saved.distance)?Math.max(1,Math.min(100,saved.distance)):undefined;
    const restoredHeading=Number.isFinite(saved.lookHeading)?saved.lookHeading:motion.state.yaw;
    clearInput();spiderCamera.reset(motion.state,restoredHeading);vehicleCamera.reset(motion.state,restoredHeading);models.update({...motion.state,view},0);cameraFrame(0,true);
    // Recompute from the restored view and today's obstacles. A cached raw
    // camera transform must not override the collision-aware camera rig.
    updateUI();invalidate();return true;
  }
  mobileControls=createMobileControls({document,window,movementSurface:canvas,canUse:()=>active&&!disposed&&!inputBlocked(),
    joystickScale:preferences.value.joystickScale,
    onLookStart:()=>{measureLookViewport();lookHold=1.5;},
    onLook:(dx,dy)=>applyLook(dx,dy,true),
    onAxes:axes=>{mobileAxes=axes;},
    onHold:(name,down)=>{if(down){stopSuitView();if(name==='up'&&motion.state.mode==='roadster'&&!armRoadsterJet())return;mobileHeld.add(name);if(['up','down','brake'].includes(name)){liftTarget=null;landing=false;cruise=false;}}else mobileHeld.delete(name);},
    onAction:name=>{
      if(name==='interact'){interact();updateUI();}
      else if(name==='track')toggleTracking();
      else if(name==='view')setView(view==='third'?'first':'third');
      else if(name==='recenter'){recenter(false,true);updateUI();}
      else if(name==='jump'&&['walk','spider'].includes(motion.state.mode))queueJump();
      else if(['zip','point'].includes(name)&&motion.state.mode==='spider')pulses.set(name,.12);
    },
    onReset:()=>{spiderRequest=null;mobileHeld.clear();mobileAxes={forward:0,sideways:0};pulses.clear();if(!suspended)motion.clearActionInputs?.();releaseLookContact();},
    onChange:()=>{if(mobileControls?.enabled)setCleanView(false);updateUI();invalidate();},
  });
  preferencesUI=createControlPreferencesUI({document,host:$('player-guide-settings')||$('player-hud'),preferences,canOpen:()=>active&&!disposed&&!suspended,
    onBoundary:()=>{clearInput();pointerLock.release();updateElement('player-look-reticle',{hidden:true});},
    onClose:()=>{updateUI();if(active&&!disposed&&!suspended)canvas.focus({preventScroll:true});},
  });
  applyPreferences(preferences.value);
  async function restorePreparedActivityPose(saved){
    if(saved?.mode==='spider')await ready;
    return !disposed&&restoreActivityPose(saved);
  }
  return {get active(){return active;},get suspended(){return suspended;},get walkingPhase(){return models.walkingPhase;},setSoundLevel(value){webAudio.setVolume(value);},releaseInput(){clearInput();pointerLock.release();},state:motion.state,setFloodState(value){worldTransport?.setFloodState(value);motion.campusWater.setFlood(value);if(!active||suspended||!value)surfboards.root.visible=false;waterControls.update();},enter,enterAt,exit,tick,setSuspended,setSkyQrVisible,captureActivityPose,restoreActivityPose,restorePreparedActivityPose,
    dispose(){exit();disposed=true;waterControls.dispose();surfboards.dispose();preferencesUI.dispose();mobileControls.dispose();pointerLock.dispose();listeners.forEach(remove=>remove());worldTransport?.dispose();wake.dispose();models.dispose();webAudio.dispose();disposeReferences();disposeHoverboardReferences();}};
}
