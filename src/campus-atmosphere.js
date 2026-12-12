// Three display looks for exploring the same campus. This is a local visual
// preference, independent of the host's shared activity stage or pause state.
export const ATMOSPHERE_STORAGE_KEY='campus-time-of-day-v1';
export const ATMOSPHERE_PRESETS=Object.freeze({
  day:Object.freeze({key:'day',label:'林间日光',zenith:'#266bb9',middle:'#77bae9',horizon:'#f9edda',ground:'#b6c9cc',cloud:'#fffcf1',cloudShade:'#9cb8d5',cloudAmount:.88,disc:'#fff7e4',discRadius:.009,halo:.12,night:0,stars:0,sun:'#fff2df',sunIntensity:2.92,hemisphere:'#e0edff',hemisphereGround:'#98977f',hemisphereIntensity:1.13,exposure:1.04,environmentIntensity:.56,fog:'#b3cfdf',fogNear:54,fogFar:1120,offset:Object.freeze([650,620,420])}),
  sunset:Object.freeze({key:'sunset',label:'夕阳晚霞',zenith:'#253572',middle:'#a078a7',horizon:'#ffad6c',ground:'#ceb6be',cloud:'#ffbc87',cloudShade:'#875380',cloudAmount:.95,disc:'#fffadd',discRadius:.021,halo:.57,night:0,stars:0,sun:'#ffb472',sunIntensity:3.12,hemisphere:'#ebcbde',hemisphereGround:'#957f82',hemisphereIntensity:1.05,exposure:1.08,environmentIntensity:.36,fog:'#e5ad9f',fogNear:42,fogFar:835,offset:Object.freeze([-820,145,260])}),
  night:Object.freeze({key:'night',label:'月下校园',zenith:'#040c25',middle:'#162e65',horizon:'#796782',ground:'#1d334b',cloud:'#798ac5',cloudShade:'#273065',cloudAmount:.34,disc:'#f2faff',discRadius:.013,halo:.065,night:1,stars:.86,sun:'#bdcedf',sunIntensity:.63,hemisphere:'#93aeca',hemisphereGround:'#394a62',hemisphereIntensity:.64,exposure:1.02,environmentIntensity:.15,fog:'#344873',fogNear:46,fogFar:830,offset:Object.freeze([420,610,-480])}),
});
const hasMode=mode=>Object.hasOwn(ATMOSPHERE_PRESETS,mode);
function defaultStorage(){try{return globalThis.localStorage;}catch{return null;}}
export function readAtmospherePreference(storage=defaultStorage()){
  try{const value=storage?.getItem(ATMOSPHERE_STORAGE_KEY);return hasMode(value)?value:'day';}catch{return'day';}
}
// A small tile of filtered random samples gives the billows fine structure
// with bounded work at mobile resolutions and no large sky asset to load.
function cloudTexture(T){
  let seed=64931;
  const pixels=new Uint8Array(128*128);
  for(let i=0;i<pixels.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    pixels[i]=seed>>>24;
  }
  const map=new T.DataTexture(pixels,128,128,T.RedFormat);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
  return map;
}
const vertexShader=`
varying vec3 vDirection;
void main(){
 vDirection=position;
 vec4 clip=projectionMatrix*modelViewMatrix*vec4(position,1.0);
 gl_Position=clip.xyww;
}`;
const fragmentShader=`
uniform sampler2D uWeather;
uniform vec3 uZenith,uMiddle,uHorizon,uGround,uCloud,uCloudShade,uDisc,uDirection;
uniform float uCloudAmount,uDiscRadius,uHalo,uNight,uStars;
varying vec3 vDirection;
float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise21(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1)),f.x),f.y);}
float field(vec2 p){return texture2D(uWeather,p/128.).r;}
float clouds(vec2 p){
 mat2 turn=mat2(1.67,1.25,-1.25,1.67);
 float n=.47*field(p);
 p=turn*p+8.3;n+=.265*field(p);
 p=turn*p+1.7;n+=.15*field(p);
 p=turn*p+13.5;n+=.08*field(p);
 return n+.035*field(turn*p);
}
void main(){
 vec3 d=normalize(vDirection);float elevation=max(0.0,d.y);
 // Horizon afterglow remains visible even when looking away from the sun.
 vec3 color=mix(uHorizon,uMiddle,smoothstep(0.0,.27,elevation));
 color=mix(color,uZenith,pow(smoothstep(.17,1.0,elevation),.65));
 color=mix(color,uGround,1.0-smoothstep(-.20,0.0,d.y));
 float angle=acos(clamp(dot(d,uDirection),-1.0,1.0));
 float glow=exp(-angle*angle/(.05+uHalo*.22))*uHalo;
 color=mix(color,uDisc,glow);
 // Ray / curved cloud-deck intersection. The same world direction is
 // sampled on both sides of the panorama seam and in reflected views.
 float lowSun=smoothstep(.24,.5,uHalo);
 vec2 p=d.xz*(4.8/(.081+elevation));
 p*=mix(vec2(1.,1.35),vec2(.76,1.72),lowSun);
 vec2 drift=vec2(field(p*.46),field(p*.42+19.7))-.5;
 p+=drift*1.25;
 float mass=clouds(p);
 float cloud=smoothstep(.46,.636,mass)*uCloudAmount*smoothstep(.016,.105,d.y);
 float shade=field(p*.79+uDirection.xz*.56)*.33+mass*.72;
 float edge=1.-smoothstep(.47,.61,mass);
 float lit=clamp(smoothstep(.37,.72,shade)+edge*.43,0.,1.);
 vec3 cloudColor=mix(uCloudShade,uCloud,lit);
 float backlit=exp(-angle*angle*5.);
 cloudColor=mix(cloudColor,uDisc,backlit*(.19+edge*.71)*(1.-uNight));
 color=mix(color,cloudColor,cloud);
 // Sunlit vapour and narrow aureole, retained through thin cloud.
 float air=exp(-elevation*7.)*lowSun;
 color+=vec3(.29,.082,.024)*air;
 color=mix(color,uDisc,clamp((.20*exp(-angle*10.)+.61*exp(-angle*32.))*(.28+lowSun)*(1.-.45*cloud),0.,1.));
 // Distant hazy relief only on the sky. Never creates a physical landmark.
 float ridge=field(d.xz*13.)*.022+field(d.xz*45.)*.006;
 float haze=1.-smoothstep(ridge-.004,ridge+.003,d.y);
 color=mix(color,mix(uGround,uMiddle,.38),.46*haze);
 color=mix(color,vec3(.99,.585,.32),lowSun*backlit*.16);

 float disc=1.0-smoothstep(uDiscRadius*.88,uDiscRadius*1.12,angle);
 // A quiet, cratered moon; star cells use a sparse deterministic hash.
 if(uNight>.5){
  float craters=noise21(d.xz*330.0+vec2(3.7,9.0))*.16;
  color=mix(color,uDisc*(1.0-craters),disc);
  vec2 stars=vec2(atan(d.z,d.x),asin(clamp(d.y,-1.0,1.0)))*vec2(94.0,112.0);
  vec2 cell=floor(stars),f=fract(stars)-.5;
  float selected=step(.974,hash21(cell)),radius=.027+.045*hash21(cell+vec2(4,8));
  float star=(1.0-smoothstep(radius,radius+.05,length(f)))*selected;
  color+=vec3(.77,.84,1.0)*star*uStars*smoothstep(.08,.42,d.y)*(1.0-cloud);
 }else{color=mix(color,uDisc,disc*(1.0-cloud*.45));}
 gl_FragColor=vec4(color,1.0);
 #include <colorspace_fragment>
}`;

/** Owns one background mesh and its material. The existing PMREM, hemisphere,
 * directional light and shadow map are borrowed, never cloned or regenerated. */
export function createCampusAtmosphere({THREE,scene,renderer,hemisphere,sun,sunOffset,daylight,storage=defaultStorage(),onChange=()=>{},invalidate=()=>{}}={}){
  if(!THREE||!scene||!renderer||!hemisphere||!sun||!sunOffset)throw new TypeError('Campus atmosphere needs the existing scene and lighting.');
  const original={background:scene.background,exposure:renderer.toneMappingExposure,environmentIntensity:scene.environmentIntensity,sunColor:sun.color.clone(),sunIntensity:sun.intensity,sunPosition:sun.position.clone(),offset:sunOffset.clone(),hemiColor:hemisphere.color.clone(),hemiGround:hemisphere.groundColor.clone(),hemiIntensity:hemisphere.intensity,fog:scene.fog,fogColor:scene.fog?.color?.clone(),fogNear:scene.fog?.near,fogFar:scene.fog?.far};
  const weather=cloudTexture(THREE),uniforms={uWeather:{value:weather}};for(const key of ['Zenith','Middle','Horizon','Ground','Cloud','CloudShade','Disc'])uniforms['u'+key]={value:new THREE.Color()};
  uniforms.uDirection={value:new THREE.Vector3()};for(const key of ['CloudAmount','DiscRadius','Halo','Night','Stars'])uniforms['u'+key]={value:0};
  const geometry=new THREE.SphereGeometry(5000,32,16),material=new THREE.ShaderMaterial({uniforms,vertexShader,fragmentShader,side:THREE.BackSide,depthWrite:false,depthTest:true,fog:false,toneMapped:false});
  const sky=new THREE.Mesh(geometry,material);sky.name='campus-time-sky';sky.frustumCulled=false;sky.renderOrder=450;sky.userData={component:'campus-atmosphere',excludeFromCampusExport:true,drawCalls:1,extraLights:0};scene.add(sky);scene.background=null;
  const listeners=new Set();let mode=readAtmospherePreference(storage),disposed=false,lastFog=null;
  function apply(){
    const p=ATMOSPHERE_PRESETS[mode];
    for(const key of ['Zenith','Middle','Horizon','Ground','Cloud','CloudShade','Disc'])uniforms['u'+key].value.set(p[key[0].toLowerCase()+key.slice(1)]);
    for(const key of ['CloudAmount','DiscRadius','Halo','Night','Stars'])uniforms['u'+key].value=p[key[0].toLowerCase()+key.slice(1)];
    sunOffset.fromArray(p.offset);sun.position.copy(sun.target.position).add(sunOffset);uniforms.uDirection.value.copy(sunOffset).normalize();
    sun.color.set(p.sun);sun.intensity=p.sunIntensity;hemisphere.color.set(p.hemisphere);hemisphere.groundColor.set(p.hemisphereGround);hemisphere.intensity=p.hemisphereIntensity;
    renderer.toneMappingExposure=p.exposure;scene.environmentIntensity=p.environmentIntensity;
    // WEBGL context recovery continues to own daylight.environment. Never
    // overwrite it here with an old render target saved before recovery.
    if(renderer.shadowMap)renderer.shadowMap.needsUpdate=true;
    lastFog=null;update();
  }
  function update(camera,{overviewLift=Math.max(0,(camera?.position?.y??0)-120)}={}){
    if(disposed)return false;
    if(camera?.position)sky.position.copy(camera.position);
    const immersion=scene.fog?.name==='campus-tsunami-immersion';sky.visible=!immersion;
    if(immersion){lastFog=null;return false;}
    const p=ATMOSPHERE_PRESETS[mode],fog=scene.fog;
    if(fog?.isFog){if(lastFog!==fog){fog.color.set(p.fog);lastFog=fog;}fog.near=p.fogNear+overviewLift*.95;fog.far=p.fogFar+overviewLift*2.35;}
    return false;
  }
  function setMode(next,{persist=true}={}){
    if(disposed||!hasMode(next)||next===mode)return false;
    mode=next;apply();if(persist)try{storage?.setItem(ATMOSPHERE_STORAGE_KEY,mode);}catch{}
    onChange(mode,ATMOSPHERE_PRESETS[mode]);for(const listener of listeners)listener(mode);invalidate();return true;
  }
  apply();
  return{sky,setMode,update,get mode(){return mode;},get preset(){return ATMOSPHERE_PRESETS[mode];},subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
    getDiagnostics(){return{mode,drawCalls:1,triangles:geometry.index.count/3,extraLights:0,disposed};},
    dispose(){if(disposed)return;disposed=true;listeners.clear();sky.removeFromParent();geometry.dispose();material.dispose();weather.dispose();scene.background=original.background;renderer.toneMappingExposure=original.exposure;scene.environmentIntensity=original.environmentIntensity;sunOffset.copy(original.offset);sun.position.copy(original.sunPosition);sun.color.copy(original.sunColor);sun.intensity=original.sunIntensity;hemisphere.color.copy(original.hemiColor);hemisphere.groundColor.copy(original.hemiGround);hemisphere.intensity=original.hemiIntensity;if(original.fog?.isFog){original.fog.color.copy(original.fogColor);original.fog.near=original.fogNear;original.fog.far=original.fogFar;}}
  };
}

/** Compact local preference beside the quality control; it never joins or
 * changes an activity stage. Keyboard/pointer events stay out of game controls. */
export function mountAtmosphereUI({document,host,atmosphere,onChange=()=>{}}={}){
  host??=document?.getElementById('player-hud');
  if(!document||!host||!atmosphere)return{update(){},dispose(){}};
  const label=document.createElement('label');label.className='campus-atmosphere-choice';
  const select=document.createElement('select');select.id='campus-time-of-day';select.setAttribute('aria-label','校园光照时段');
  for(const [value,p]of Object.entries(ATMOSPHERE_PRESETS)){const option=document.createElement('option');option.value=value;option.textContent=`天气 · ${p.label}`;select.append(option);}
  label.append(select);host.append(label);select.value=atmosphere.mode;
  const update=()=>{select.value=atmosphere.mode;select.title='只改变你看到的光照，不影响活动阶段';};
  const change=()=>{atmosphere.setMode(select.value);update();select.blur();onChange(atmosphere.mode);};
  const stop=event=>event.stopPropagation();select.addEventListener('change',change);for(const name of ['keydown','keyup','pointerdown','pointerup','wheel'])select.addEventListener(name,stop);
  const unsubscribe=atmosphere.subscribe?.(update);update();
  return{select,update,dispose(){unsubscribe?.();select.removeEventListener('change',change);for(const name of ['keydown','keyup','pointerdown','pointerup','wheel'])select.removeEventListener(name,stop);label.remove();}};
}
