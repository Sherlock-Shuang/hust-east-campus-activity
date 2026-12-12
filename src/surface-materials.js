/** Original procedural surface textures, drawn at metre scale; no remote photo pixels.
 * Photo references guide material families only. Wear/aggregate/paver dimensions are estimates.
 */
export function applyWorldUV(geometry, scale = 1, plane = 'xz') {
  const p = geometry.getAttribute('position'), uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) * scale; uv[i * 2 + 1] = (plane === 'xy' ? p.getY(i) : p.getZ(i)) * scale; }
  geometry.setAttribute('uv', new p.constructor(uv, 2));
  return geometry;
}
const fract = x => x - Math.floor(x);
const hash = (x, y, s=0) => fract(Math.sin(x*127.1+y*311.7+s*74.7)*43758.5453123);
function noise(x,y,period=16) {
  const ix=Math.floor(x),iy=Math.floor(y),fx=fract(x),fy=fract(y),u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy);
  const h=(a,b)=>hash((a%period+period)%period,(b%period+period)%period);
  return (h(ix,iy)*(1-u)+h(ix+1,iy)*u)*(1-v)+(h(ix,iy+1)*(1-u)+h(ix+1,iy+1)*u)*v;
}
const clamp = x => Math.max(0,Math.min(255,Math.round(x)));
// All three scene owners request the same authored pixels. Copy their buffers
// for independent ownership, but do not repeat the procedural generation.
// Weak references do not retain a disposed world's texture buffers.
const surfacePixelCache=new Map();
/** Resolve nearly coplanar road layers under both ordinary and shader-written
 * logarithmic depth. Keep actual geometry and normal depth occlusion intact. */
export function applySurfaceDepthBias(material,steps) {
  const bias=(steps/2**24).toFixed(24);
  material.polygonOffset=true;material.polygonOffsetFactor=-1;material.polygonOffsetUnits=-1;
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <logdepthbuf_fragment>',`#include <logdepthbuf_fragment>
      #if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
        gl_FragDepth = max(0.0, gl_FragDepth - ${bias});
      #endif`);
  };
  material.customProgramCacheKey=()=>`road-surface-depth-v1-${steps}`;
  return material;
}

export function* buildSurfaceMaterials(THREE) {
  const textures=[],materials=[],size=256;let completed=false,disposed=false;
  function dispose(){if(disposed)return;disposed=true;textures.forEach(t=>t.dispose());materials.forEach(m=>m.dispose());}
  try{
  function texture(data,metres,color=false){
    const t=new THREE.DataTexture(data,size,size,THREE.RGBAFormat);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(1/metres,1/metres);
    t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;t.anisotropy=8;
    if(color)t.colorSpace=THREE.SRGBColorSpace;t.needsUpdate=true;textures.push(t);return t;
  }
  function* surface(name,metres,sample,{roughness=.94,bump=.035,metalness=0,roughnessVariation=.025,...rest}={}){
    const key=`${name}/${size}/${roughnessVariation}`,cached=surfacePixelCache.get(key)?.map(ref=>ref.deref());
    const reuse=cached?.every(Boolean);
    const [color,height,finish]=reuse?cached.map(data=>data.slice()):Array.from({length:3},()=>new Uint8Array(size*size*4));
    for(let y=0;y<size;y++){
      if(y%32===0)yield {stage:"校园材质像素",material:name,row:y};
      if(reuse)continue;
      for(let x=0;x<size;x++){
      const p=(y*size+x)*4, [r,g,b,h]=sample(x/size,y/size,x,y);
      color[p]=clamp(r);color[p+1]=clamp(g);color[p+2]=clamp(b);
      height[p]=height[p+1]=height[p+2]=clamp(h);
      const matte=clamp(255*(1-roughnessVariation+roughnessVariation*hash(x,y,19)));
      finish[p]=finish[p+1]=finish[p+2]=matte;
      color[p+3]=height[p+3]=finish[p+3]=255;
    }
    }
    if(!reuse&&typeof WeakRef==='function')surfacePixelCache.set(key,[color,height,finish].map(data=>new WeakRef(data)));
    const m=new THREE.MeshStandardMaterial({name,color:'#ffffff',map:texture(color,metres,true),bumpMap:texture(height,metres),roughnessMap:texture(finish,metres),bumpScale:bump,roughness,metalness,...rest});
    m.userData={materialBasis:'procedural, photo-informed; dimensions and weathering estimated',textureTileMetres:metres};materials.push(m);return m;
  }
  const asphalt=yield* surface('细骨料沥青 · 估计纹理',1.6,(u,v,x,y)=>{
    // Canopy-road reference: dry, warm-neutral aggregate; individual stones
    // catch light without making the road read as wet or polished plastic.
    const grain=hash(x,y,1),cloud=noise(u*4,v*4,4),aggregate=grain>.94?7:grain<.06?-6:0;
    const n=(grain-.5)*9+(cloud-.5)*4+aggregate;
    return [105+n,105+n,102+n,124+(grain-.5)*34+aggregate];
  },{bump:.007,roughness:.91});
  const paving=yield* surface('灰色错缝铺装 · 估计砖尺度',1.6,(u,v,x,y)=>{
    const row=Math.floor(v*8),col=Math.floor(u*4+(row%2)*.5),fx=fract(u*4+(row%2)*.5),fy=fract(v*8);
    const edge=Math.min(fx/4,(1-fx)/4,fy/8,(1-fy)/8),seam=edge<.0026;
    const grain=(hash(x,y)-.5)*6,tile=(hash(col,row,4)-.5)*12,stain=(noise(u*4,v*4,4)-.5)*3;
    const bevel=!seam&&edge<.0065,n=seam?112+grain:157+tile+grain+stain+(bevel?2:0);
    return[n+3,n+2,n,seam?110:bevel?145:158+grain];
  },{bump:.012,roughness:.88});
  // The supplied lake-curve frames show small rectangular pavers across the
  // carriageway. A periodic herringbone bond avoids replacing it with asphalt.
  const roadPavers=yield* surface('东九湖边灰棕块砖车行面 · 砖尺度估计',3.2,(u,v,x,y)=>{
    const px=(u+v)*16,py=(v-u)*16,ix=Math.floor(px),iy=Math.floor(py);
    const phase=((ix-iy)%4+4)%4,horizontal=phase<2;
    const bx=ix-(phase===1?1:0),by=iy-(phase===2?1:0);
    const fx=px-bx,fy=py-by;
    const edge=horizontal?Math.min(fx,2-fx,fy,1-fy):Math.min(fx,1-fx,fy,2-fy);
    const grain=(hash(x,y,9)-.5)*6,brick=(hash((bx%32+32)%32,(by%32+32)%32,7)-.5)*13;
    const seam=edge<.024,n=seam?93+grain:131+brick+grain;
    return[n+3,n,n-3,seam?100:155+grain];
  },{bump:.012,roughness:.9});
  roadPavers.userData.photoEvidence='用户实景：截屏2026-10-06 20.20.36.png、20.21.05.png；拍摄日期未知';
  const concrete=yield* surface('混凝土与石质路缘',2,(u,v,x,y)=>{const n=(hash(x,y)-.5)*7+(noise(u*8,v*8,8)-.5)*6;return[177+n,175+n,168+n,140+n];},{bump:.006,roughness:.9});
  const grass=yield* surface('草地与细碎落叶',6,(u,v,x,y)=>{
    // Fine blade contrast, with very weak broad variation. Large bump/noise
    // patches made a trimmed lawn read like corrugated terrain from eye level.
    const blade=(hash(x,y)-.5)*15,patch=(noise(u*16,v*16,16)-.5)*6+(noise(u*2,v*2,2)-.5)*3,leaf=hash(x,y,5)>.997?11:0;
    // Trimmed Yunyuan lawns have fresh green midtones, while dry clippings
    // stay sparse. Vary hue slightly as well as value, with almost no relief.
    return[95+blade*.8+patch+leaf,121+blade+patch,65+blade*.65+patch-leaf*.3,128+blade];
  },{bump:.005,roughness:.98,roughnessVariation:.01});
  const ground=yield* surface('校园地面底色',10,(u,v,x,y)=>{const n=(noise(u*8,v*8,8)-.5)*3+(hash(x,y)-.5)*6;return[155+n,156+n,139+n,128+n];},{bump:.004});
  const bark=yield* surface('树皮纵向裂纹',1,(u,v,x,y)=>{
    const ridge=noise(u*32,v*8,32),crack=ridge<.34?-26:0,n=(hash(x,y)-.5)*12+ridge*25+crack;
    return[102+n,97+n,77+n,95+ridge*85];
  },{bump:.08});
  const paint=yield* surface('磨损道路标线',1,(u,v,x,y)=>{const n=hash(x,y),wear=n<.08?42:0;return[224-wear,224-wear,207-wear,145+n*35];},{bump:.006});
  const water=yield* surface('校园水面细波',10,(u,v,x,y)=>{const n=noise(u*32,v*32,32);return[77+n*9,111+n*8,110+n*9,128+Math.sin(u*125.66+Math.sin(v*25.13))*14+n*20];},{bump:.07,roughness:.29,metalness:0});
  completed=true;return {asphalt,paving,roadPavers,concrete,grass,ground,bark,paint,water,dispose};
  }finally{if(!completed)dispose();}
}

export function createSurfaceMaterials(THREE){const iterator=buildSurfaceMaterials(THREE);let step;do{step=iterator.next();}while(!step.done);return step.value;}

/** A soft daylight environment for glass and shaded facades; no baked shadows. */
export function createMorningEnvironment(THREE,renderer) {
  const width=512,height=256,data=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const v=y/(height-1),elevation=Math.sin((v-.5)*Math.PI),u=x/width;
    const cloud=noise(u*16,v*8,16)*.7+noise(u*32,v*16,32)*.3;
    const c=Math.max(0,(cloud-.47)*1.5)*Math.max(0,elevation),t=Math.pow(Math.max(0,elevation),.45);
    let rgb=elevation>=0?[208-92*t,219-66*t,220-36*t]:[112,118,99];
    rgb=rgb.map(n=>n+(246-n)*c);
    const p=(y*width+x)*4;data.set([...rgb.map(clamp),255],p);
  }
  const texture=new THREE.DataTexture(data,width,height,THREE.RGBAFormat);texture.mapping=THREE.EquirectangularReflectionMapping;texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearFilter;texture.needsUpdate=true;
  let target=null,disposed=false;
  function rebuildEnvironment(){
    if(disposed)throw new Error('Cannot rebuild a disposed daylight environment.');
    // PMREM pixels exist only in a GPU render target. Three.js can re-upload
    // the source DataTexture after context loss, but cannot reconstruct this
    // prefiltered target unless we explicitly render it again.
    const generator=new THREE.PMREMGenerator(renderer);let next;
    try{next=generator.fromEquirectangular(texture);}finally{generator.dispose();}
    const previous=target;target=next;previous?.dispose();return target.texture;
  }
  try{rebuildEnvironment();}catch(error){texture.dispose();throw error;}
  return {background:texture,get environment(){return target.texture;},rebuildEnvironment,
    dispose(){if(disposed)return;disposed=true;target.dispose();texture.dispose();}};
}
