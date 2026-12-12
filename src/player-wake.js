// A short wake built in world space, not a post-process. One transparent
// draw for both rails, highlights, landing wave and sparks. No shadow pass,
// lights, texture fetches or object creation per particle.
const profiles={
  // speed threshold / full, lateral mount, height, rear offset, lifetime
  walk:[3.65,5.65,.121,1.06,.31,.405],
  scooter:[6.5,10,.31,.38,.54,.46],
  roadster:[11,25,.86,.55,2.15,.48],
  helicopter:[13,25,1.2,.54,1.65,.41],
  hoverboard:[9,31,1.13,.26,.45,.56],
  boat:[2,8,1.02,.14,2.3,.78],
  spider:[10,25,.32,1.0,.12,.37],
};
const clamp=x=>Math.max(0,Math.min(1,x));
export function createPlayerWake(THREE){
  const count=46,capacity=3600;
  const history=Array.from({length:count},()=>({}));
  const positions=new THREE.BufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
  const colors=new THREE.BufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage);
  const geometry=new THREE.BufferGeometry();
  geometry.setDrawRange(0,0);
  geometry.setAttribute('position',positions);geometry.setAttribute('color',colors);
  const material=new THREE.MeshBasicMaterial({transparent:true,vertexColors:true,side:THREE.DoubleSide,
    depthWrite:false,toneMapped:false,fog:false,forceSinglePass:true});
  material.forceSinglePass=true;
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='campus-motion-wake';mesh.frustumCulled=false;mesh.visible=false;
  mesh.userData.excludeFromCampusExport=true;mesh.renderOrder=3;
  const mint=new THREE.Color('#55f8d8'),foam=new THREE.Color('#dcffff');
  const gold=new THREE.Color('#ffcd72'),white=new THREE.Color('#fffbe1');
  let mode='',now=0,head=0,size=0,n=0,lit=0,previousAir=false,flash=-2;
  let cx=0,cy=0,cz=0,burst=0;
  function reset(){
    mode='';head=size=lit=now=0;flash=-2;previousAir=false;mesh.visible=false;geometry.setDrawRange(0,0);
  }
  function vertex(x,y,z,color,alpha){
    positions.setXYZ(n,x,y,z);colors.setXYZW(n++,color.r,color.g,color.b,alpha);
  }
  function launch(s,power){
    flash=now;cx=s.x;cy=s.y+.052;cz=s.z;burst=power;
  }
  function wave(t){
    const fade=(1-t)**2,out=1-(1-t)**3,r=.16+out*burst;
    for(let j=0;j<48;j++){
      if(j%12===0)continue;
      const a=j*Math.PI/24+t*.43,b=a+Math.PI/24;
      const x=Math.sin(a),z=Math.cos(a),u=Math.sin(b),v=Math.cos(b);
      const w=.02+.105*(1-t),col=j%12<3?gold:mint;
      vertex(cx+x*r,cy,cz+z*r,foam,fade);
      vertex(cx+u*r,cy,cz+v*r,foam,fade);
      vertex(cx+x*(r-w),cy,cz+z*(r-w),col,0);
      vertex(cx+u*r,cy,cz+v*r,foam,fade);
      vertex(cx+u*(r-w),cy,cz+v*(r-w),col,0);
      vertex(cx+x*(r-w),cy,cz+z*(r-w),col,0);
      if(j%3===1){
        const k=r*(1+.32*Math.sin(11*a)),h=cy+4*t*(1-t)*(.24+.18*Math.sin(3*a));
        vertex(cx+x*k,h,cz+z*k,white,1-t);
        vertex(cx+x*(k+.04),h+.08,cz+z*(k+.04),gold,1-t);
        vertex(cx+x*k-.045*z,h+.035,cz+z*k+.045*x,mint,.2);
      }
    }
  }
  function point(p,side,edge,band,life,water){
    const spread=water?life*1.7:life*(mode==='walk'?.55:.27);
    const arch=Math.sin(life*5.7+side*.8+p.time*5)*life;
    const lateral=side*(p.width+spread+arch*.09);
    const w=(band===0?.16:band===1?.032:.014)*(1-life*.8)*p.strength;
    const height=(band===2?.095:0)+arch*.13+w*edge-(mode==='walk'?.44*life:0);
    const offset=lateral+(water?height:height*.27)*side;
    const c=band===0?mint:band===2?gold:foam;
    vertex(p.x+p.c*offset,p.y+(water?.012:height+p.bank*side),p.z-p.s*offset,
      c,p.strength*(1-life)**1.45*(band===0?.24:band===1?.98:.87));
  }
  function update(s,dt,visible=true){
    const profile=profiles[s.mode];
    if(!visible||!profile||(s.waterMode&&s.waterMode!=='dry')||dt>.21){reset();return;}
    const [start,full,width,lift,rear,duration]=profile;
    const last=history[head],water=s.mode==='boat',walking=s.mode==='walk';
    if(mode!==s.mode||size&&Math.hypot(s.x-last.x,s.y-last.y,s.z-last.z)>rear+Math.max(3,dt*70)){
      reset();mode=s.mode;previousAir=!s.grounded;
    }
    now+=Math.min(.12,dt);n=0;
    const speed=Math.hypot(s.speed||0,s.verticalSpeed||0);
    const strength=walking&&s.strideHeight>0?Math.max(.25,clamp(speed/full)):clamp((speed-start)/(full-start));
    lit+=(strength-lit)*(1-Math.exp(-dt*(strength>lit?16:10)));
    if(walking&&Boolean(s.grounded)===previousAir)launch(s,s.grounded?1.18:.8);
    else if(previousAir&&s.grounded&&!water)launch(s,1.6);
    previousAir=!s.grounded;
    if(now-flash<.52)wave((now-flash)/.52);
    if(lit>.025&&speed>.5){
      if(size&&now-last.time>.105)size=0;
      if(size<2||now-history[(head+count-1)%count].time>=1/45){
        head=(head+1)%count;size=Math.min(count,size+1);
      }
      const p=history[head];
      p.s=Math.sin(s.yaw);p.c=Math.cos(s.yaw);
      p.x=s.x+p.s*rear;p.y=s.y+lift;p.z=s.z+p.c*rear;
      p.bank=width*Math.sin(s.lean||0);p.width=width;p.strength=lit;p.time=now;
    }
    while(size&&now-history[(head+count-size+1)%count].time>duration)size--;
    for(let i=1;i<size;i++){
      const a=history[(head+count+1-i)%count],b=history[(head+count-i)%count];
      const ta=(now-a.time)/duration,tb=(now-b.time)/duration;
      for(let side=-1;side<=1;side+=2){
        for(let band=0;band<(water?2:3);band++){
          point(a,side,-1,band,ta,water);point(a,side,1,band,ta,water);point(b,side,-1,band,tb,water);
          point(b,side,-1,band,tb,water);point(a,side,1,band,ta,water);point(b,side,1,band,tb,water);
        }
      }
    }
    mesh.visible=n>0;
    if(n){
      positions.clearUpdateRanges();positions.addUpdateRange(0,n*3);
      colors.clearUpdateRanges();colors.addUpdateRange(0,n*4);
      positions.needsUpdate=colors.needsUpdate=true;geometry.setDrawRange(0,n);
    }
  }
  function dispose(){mesh.removeFromParent();geometry.dispose();material.dispose();}
  return {mesh,reset,update,dispose};
}
