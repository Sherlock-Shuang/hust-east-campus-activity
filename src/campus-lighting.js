// Shared time-of-day shading for the live scene. No post-process, point
// lights, shadow cameras or extra geometry in the static map export.
function extend(material,key,apply){
  const original=material.onBeforeCompile,cache=material.customProgramCacheKey;
  const previous=cache.call(material);
  material.onBeforeCompile=function(shader,renderer){
    original.call(this,shader,renderer);apply(shader);
  };
  material.customProgramCacheKey=()=>previous+'/'+key;
  material.needsUpdate=true;
  return ()=>{material.onBeforeCompile=original;material.customProgramCacheKey=cache;material.needsUpdate=true;};
}

function lightWindows(material,dusk,sky){
  return extend(material,'window-light-v2',shader=>{
    Object.assign(shader.uniforms,{campusDusk:dusk,windowSky:sky});
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
      varying vec2 vLitWindow;
      varying vec2 vFrameUv;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        vFrameUv=uv;
        #ifdef USE_INSTANCING
          vec3 pivot=(modelMatrix*instanceMatrix[3]).xyz;
          // Quantise to preserve room identity when the pane LOD changes.
          vec3 cell=floor(pivot*vec3(.45,.32,.45)+.5);
          vec3 r=fract(cell*vec3(.1031,.1030,.0973));
          r+=dot(r,r.yzx+33.33);
          vLitWindow=vec2(fract((r.x+r.y)*r.z),1.);
        #else
          vLitWindow=vec2(.54,0.);
        #endif`);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec2 vLitWindow;
      varying vec2 vFrameUv;
      uniform float campusDusk;
      uniform vec3 windowSky;`)
      .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
        float room=vLitWindow.x;
        vec2 rim=min(vFrameUv,1.-vFrameUv);
        float reveal=mix(.6,1.,smoothstep(.0,.09,min(rim.x,rim.y)));
        float shade=mix(.7,1.,smoothstep(.02,.8,vFrameUv.y));
        float lamp=smoothstep(.61-.13*campusDusk,.68-.13*campusDusk,room);
        vec3 warmth=mix(vec3(1.,.49,.18),vec3(1.,.84,.62),fract(room*17.));
        float light=mix(.31,lamp*shade*reveal,vLitWindow.y);
        float paneAngle=clamp(abs(dot(normalize(vViewPosition),normal)),0.,1.);
        totalEmissiveRadiance+=warmth*light*campusDusk*(.27+.44*room)*(.58+.42*paneAngle);
        totalEmissiveRadiance+=windowSky*(.058+.15*pow(1.-paneAngle,2.))*(1.-campusDusk*.72);`);
  });
}

// R = canopy cover, G = warm light cast on ground, B = root occlusion, A = leaf gaps.
// The texture is in world metres. Sampling the same map from road, stone and
// grass preserves shadows across adjoining slabs and avoids floating decals.
function streetMap(T,trees,lamps,size){
  const bytes=new Uint8Array(size*size*4);
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const p of [...trees,...lamps]){
    left=Math.min(left,p.x);right=Math.max(right,p.x);
    top=Math.min(top,p.z);bottom=Math.max(bottom,p.z);
  }
  const span=Math.max(100,Math.ceil(Math.max(right-left,bottom-top))+44),density=size/span;
  left=Number.isFinite(left)?left-22:0;top=Number.isFinite(top)?top-22:0;
  function stamp(cx,cz,radius,ch){
    const x=(cx-left)*density,z=(cz-top)*density,r=radius*density;
    for(let row=Math.max(0,Math.floor(z-r));row<=Math.min(size-1,z+r);row++){
      for(let col=Math.max(0,Math.floor(x-r));col<=Math.min(size-1,x+r);col++){
        const falloff=Math.max(0,1-((col+.5-x)**2+(row+.5-z)**2)/(r*r));
        const i=4*(row*size+col)+ch;
        bytes[i]=Math.max(bytes[i],Math.round(255*falloff*falloff));
        if(ch===0)bytes[i+3]=(Math.imul(i,1103515245)^(Math.imul(i,2654435761)>>>5))>>>24;
      }
    }
  }
  for(const p of trees){
    const r=p.radius||p.height*.36||3;
    stamp(p.x,p.z,r*1.64,0);stamp(p.x,p.z,1.75,2);
  }
  for(const p of lamps)stamp(p.x,p.z,p.radius,1);
  const tex=new T.DataTexture(bytes,size,size,T.RGBAFormat);
  tex.name='campus-ground-light';tex.generateMipmaps=true;tex.needsUpdate=true;
  tex.minFilter=T.LinearMipmapLinearFilter;tex.magFilter=T.LinearFilter;
  return {tex,rect:new T.Vector3(left,top,1/span)};
}

function shadeStreet(m,layer,rect,dusk,shift){
  return extend(m,'campus-shade-v1',shader=>{
    Object.assign(shader.uniforms,{villageLight:layer,vergeExtent:rect,evening:dusk,crownShift:shift});
    shader.vertexShader='varying vec3 vergePoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      #ifdef USE_INSTANCING
        vergePoint=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
      #else
        vergePoint=(modelMatrix*vec4(position,1.)).xyz;
      #endif`);
    shader.fragmentShader=`varying vec3 vergePoint;
      uniform sampler2D villageLight;
      uniform vec3 vergeExtent;
      uniform vec2 crownShift;
      uniform float evening;\n`+shader.fragmentShader.replace('#include <opaque_fragment>',`
        vec2 quad=(vergePoint.xz-vergeExtent.xy)*vergeExtent.z;
        vec3 groundMask=texture2D(villageLight,quad).rgb;
        vec4 crown=texture2D(villageLight,quad+crownShift*vergeExtent.z);
        float atGround=1.-smoothstep(.3,1.5,abs(vergePoint.y));
        float mote=smoothstep(.28,.72,crown.a);
        float canopy=mix(crown.r,groundMask.r,.26);
        outgoingLight*=1.-atGround*(.34*groundMask.b+canopy*(.28+.23*mote)*(1.-.75*evening));
        outgoingLight+=vec3(.41,.21,.065)*groundMask.g*evening*atGround;
        #include <opaque_fragment>`);
  });
}

function lampSprites(T,lamps,dusk){
  // Instanced camera-facing quads with actual lamp coordinates, depth-tested
  // against buildings. No screen-space bloom and no light per lamp.
  const quad=new T.PlaneGeometry(1,1),geometry=new T.InstancedBufferGeometry();
  geometry.index=quad.index;geometry.attributes=quad.attributes;
  geometry.setAttribute('bulb',new T.InstancedBufferAttribute(new Float32Array(lamps.flatMap(p=>[p.x,p.y,p.z,p.radius])),4));
  geometry.instanceCount=lamps.length;
  const material=new T.ShaderMaterial({
    uniforms:{brightness:dusk},transparent:true,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false,
    vertexShader:`#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 bulb;
      varying vec2 screenOffset;
      varying float atten;
      void main(){
        vec4 eye=viewMatrix*vec4(bulb.xyz,1.);
        atten=1.-smoothstep(85.,275.,-eye.z);
        eye.z+=.13;
        eye.xy+=position.xy*(bulb.w*.72+min(3.,abs(eye.z)*.016));
        screenOffset=uv-.5;
        gl_Position=projectionMatrix*eye;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader:`#include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec2 screenOffset;
      varying float atten;
      uniform float brightness;
      void main(){
        #include <logdepthbuf_fragment>
        float r=length(screenOffset)*2.;
        float glow=max(0.,1.-r);
        float core=1.-smoothstep(.025,.105,r);
        gl_FragColor=vec4(vec3(1.,.65,.26)+core*.42,(.41*glow*glow*glow+core)*atten*brightness);
        #include <colorspace_fragment>
      }`
  });
  const glow=new T.Mesh(geometry,material);glow.name='campus-lamp-halos';
  glow.frustumCulled=false;glow.renderOrder=312;glow.userData.excludeFromCampusExport=true;
  return glow;
}

export function createCampusLighting(T,{scene,campus,visual,ground,water,preset,handheld=false}){
  const dusk={value:0},sky={value:new T.Color()},shift={value:new T.Vector2()};
  const lamps=[],bulbs=new Map(),windows=new Set([campus.glazing]),undo=[];
  function lamp(p,arm,h,radius){
    lamps.push({x:p.x+Math.cos(p.yaw)*arm,y:p.y+h,z:p.z-Math.sin(p.yaw)*arm,radius});
  }
  for(const p of visual.lamps)lamp(p,1.61,7.50,7.5);
  for(const p of campus.lakeLamps)lamp(p,.82,3.71,5);
  for(const p of campus.canteenStreetLife?.plan.lamps||[])lamp({...p,yaw:0},0,4.85,5);
  const glow=lampSprites(T,lamps,dusk);scene.add(glow);
  const map=streetMap(T,visual.trees,lamps,handheld?512:1024),layer={value:map.tex},rect={value:map.rect};
  for(const root of [campus.group,visual.staticGroup])root.traverse(o=>{
    const m=o.material;if(!m?.isMeshStandardMaterial)return;
    if(m.userData.campusLamp&&!bulbs.has(m))bulbs.set(m,{color:m.emissive.clone(),intensity:m.emissiveIntensity});
    if(m.userData.architecturalGlazing||m.userData.campusWindows||/^(five-.*glazing|south-window-glazing|south-end-window)$/.test(o.name))windows.add(m);
  });
  for(const m of windows)undo.push(lightWindows(m,dusk,sky));
  const {asphalt,paving,roadPavers,grass}=campus.streetSurfaces;
  for(const m of [asphalt,paving,roadPavers,grass,ground])undo.push(shadeStreet(m,layer,rect,dusk,shift));
  let disposed=false,visible=true;
  function setVisible(value){visible=value;glow.visible=visible&&dusk.value>0&&lamps.length>0;}
  function setDaylight(p){
    if(disposed)return;
    dusk.value=p.night?1:p.key==='sunset'?.36:0;sky.value.set(p.middle);
    shift.value.set(p.offset[0],p.offset[2]).normalize().multiplyScalar(p.night?0:p.key==='sunset'?5:2.4);
    setVisible(visible);
    for(const m of bulbs.keys()){m.emissive.set('#ffca78');m.emissiveIntensity=2.5*dusk.value;}
    water.setDaylight(p);
  }
  setDaylight(preset);
  return {setDaylight,setVisible,glow,texture:map.tex,dispose(){
    if(disposed)return;disposed=true;
    for(const restore of undo)restore();
    for(const [m,original] of bulbs){m.emissive.copy(original.color);m.emissiveIntensity=original.intensity;}
    glow.removeFromParent();glow.geometry.dispose();glow.material.dispose();map.tex.dispose();
  }};
}
