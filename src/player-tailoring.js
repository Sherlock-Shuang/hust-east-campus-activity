import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

// Local player only. Details are stitched into the existing joint buffers once.
// The commuter, riding and water poses retain their original shared assets.
export function tailorWalker(T,parts,ownGeometry){
  const shoulder=new T.Color('#689c97'),tintPeach=new T.Color('#e57a58');
  const tailored=new Map(),tint=new T.Color();
  for(const {part} of parts){
    const {name,joint,anchor,segment}=part;
    if(!['coat','skin','hair','pants','sole','rubber','bag'].includes(name))continue;
    const positions=[],normals=[],uv=[],colors=[];
    function add(g,color,point=[0,0,0],rot=[0,0,0],adjust){
      g.rotateX(rot[0]).rotateY(rot[1]).rotateZ(rot[2]).translate(...point);
      const {position:p,normal:n,uv:t}=g.attributes;
      for(let k=0;k<(g.index?.count??p.count);k++){
        const i=g.index?g.index.getX(k):k;
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
        positions.push(x,y,z);normals.push(n.getX(i),n.getY(i),n.getZ(i));uv.push(t.getX(i),t.getY(i));
        tint.set(color);adjust?.(tint,x,y,z);
        colors.push(tint.r,tint.g,tint.b);
      }
      g.dispose();
    }
    function oval(color,point,radii,rot,n=7,m=4){
      add(new T.SphereGeometry(1,n,m).scale(...radii),color,point,rot);
    }
    function bar(color,a,b,w,h=w){
      const start=new T.Vector3(...a),end=new T.Vector3(...b),delta=end.clone().sub(start);
      const g=new T.BoxGeometry(w,h,delta.length());
      g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),delta.normalize()));
      add(g,color,start.lerp(end,.5).toArray());
    }
    const sides=[-1,1];
    const base=part.geometry.clone();
    const p=base.attributes.position;
    if(joint==='torso'&&name==='skin'){
      // Fit the nose to the cheek plane. The commuter head is intended
      // for long shots and has a much larger, rounder bridge.
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
        if(Math.abs(x)<.019&&y>1.471&&y<1.523&&z<-.051){
          const width=.59-.15*Math.max(-1,Math.min(1,(y-1.497)/.025));
          p.setXYZ(i,x*width,1.492+(y-1.497)*.86,-.068+(z+.075)*.55+(y-1.497)*.19);
        }
      }
      add(base,'#e5ac85',undefined,undefined,(c,x,y,z)=>{
        if(y<1.414)c.multiplyScalar(.72);
        if(z<-.047&&y>1.46&&y<1.496)c.lerp(tintPeach,.17);
      });
      for(const s of sides){
        oval('#f0dccc',[s*.034,1.503,-.063],[.015,.007,.004],[0,-s*.33,0],8);
        oval('#382b2a',[s*.032,1.503,-.067],[.007,.0074,.003],[0,-s*.33,0]);
        oval('#fff5df',[s*.032-.002,1.505,-.070],[.0018,.0018,.001],undefined,4,3);
        bar('#41302a',[s*.019,1.507,-.07],[s*.049,1.51,-.060],.003);
        oval('#bb765d',[s*.092,1.504,.015],[.004,.014,.009],undefined,5,3);
        bar('#884f47',[0,1.451,-.071],[s*.019,1.454,-.066],.0038);
      }
      oval('#d68b75',[0,1.446,-.066],[.016,.004,.004],undefined,6,3);
    }else if(joint==='torso'&&name==='hair'){
      add(base,'#261e22');
      // Layered, off-centre swept fringe and a soft nape.
      oval('#2e2626',[0,1.579,.021],[.091,.069,.091],[.12,.1,.07],12,6);
      for(const s of sides){
        oval('#312728',[s*.074,1.554,.02],[.016,.047,.053],[.15,0,-s*.1]);
        oval('#281f22',[s*.055,1.562,-.04],[.03,.046,.024],[.5,0,s*.36]);
      }
      for(let i=0;i<5;i++){
        const x=-.049+i*.023;
        oval(i%2?'#362b2b':'#2e2426',[x,1.584-.008*Math.cos(i),-.041],[.022,.053,.035],[.47,.16,-.55+i*.075],6);
      }
      oval('#261e22',[0,1.534,.078],[.079,.07,.04],undefined,9);
    }else if(joint==='torso'&&name==='bag'){
      base.dispose();
      const canvas='#b96b36',piping='#583b32',strap='#233d40';
      // Rounded box bevels with two tonal panels, a roll seam and leather tabs.
      const rounded=(size,pt,col,r)=>add(new RoundedBoxGeometry(...size,1,r),col,pt,[-.175,0,0]);
      rounded([.275,.337,.137],[0,1.146,.289],canvas,.049);
      rounded([.225,.122,.066],[0,1.067,.364],'#98502f',.025);
      bar(piping,[-.097,1.11,.39],[.097,1.11,.39],.009);
      bar('#e5ba76',[.055,1.115,.397],[.05,1.09,.403],.009);
      bar('#efcba3',[-.033,1.213,.354],[.033,1.213,.354],.033,.008);
      for(const s of sides){
        bar(strap,[s*.11,1.22,.27],[s*.128,1.352,.11],.039,.029);
        bar(strap,[s*.128,1.352,.115],[s*.12,1.345,.001],.042,.022);
        bar(strap,[s*.12,1.346,.005],[s*.12,1.205,-.018],.042,.02);
        bar(strap,[s*.12,1.21,-.018],[s*.16,1.065,.085],.034,.017);
        bar(strap,[s*.16,1.07,.075],[s*.124,1.035,.27],.022,.023);
        bar('#ebb96d',[s*.103,1.235,-.029],[s*.137,1.235,-.029],.012,.013);
        bar(piping,[s*.128,1.075,.361],[s*.127,1.256,.325],.016,.012);
        bar('#422f29',[s*.097,1.165,.366],[s*.094,1.215,.356],.016,.009);
      }
      bar(piping,[-.105,1.27,.337],[.105,1.27,.337],.012);
      bar('#3b3030',[-.05,1.328,.255],[.05,1.328,.255],.015);
      for(const s of sides)bar('#3b3030',[s*.046,1.326,.255],[s*.062,1.294,.254],.015);
    }else if(joint==='torso'&&name==='coat'){
      add(base,'#247477',undefined,undefined,(c,x,y)=>{
        if(y<.942)c.multiplyScalar(.52);
        if(y>1.27)c.lerp(shoulder,.62);
        if(y>1.34)c.multiplyScalar(.66);
      });
      const neck=new T.TorusGeometry(.084,.023,5,14).rotateX(Math.PI/2).scale(1.18,1,.95);
      add(neck,'#183c46',[0,1.379,.085],[.26,0,0]);
      bar('#ead7af',[.043,1.221,-.031],[.082,1.222,-.018],.014,.009);
    }else if(joint==='hand'){
      base.dispose();
      const side=anchor.endsWith('L')?-1:1;
      oval('#df9f76',[0,0,.008],[.024,.037,.043]);
      oval('#e4ab81',[-side*.013,-.026,.035],[.013,.013,.029],[-.22,side*.33,0],5,3);
      for(let i=0;i<4;i++)oval('#d99972',[-side*.007,-.021+i*.014,.05],[.011,.009,.025-(i===3?.006:0)],[0,-side*.35,0],5,3);
    }else if(name==='sole'){
      base.dispose();
      add(new RoundedBoxGeometry(.108,.022,.237,1,.01),'#f4ebcd',[0,-.03,-.032]);
    }else if(name==='rubber'){
      add(base,'#283945');
      for(const s of sides)bar('#82bbb1',[s*.046,.024,.026],[s*.054,-.008,-.055],.012,.009);
      bar('#ee9558',[-.019,.014,.077],[.019,.014,.077],.017);
    }else{
      const sleeve=name==='coat',lower=segment?.[0].startsWith(sleeve?'elbow':'knee');
      if(!joint&&name==='pants'){
        // Broad waist and a tapered seat overlap both moving thighs.
        for(let i=0;i<p.count;i++){
          const y=p.getY(i),u=Math.min(1,Math.max(0,(y-.785)/.065));
          p.setXYZ(i,p.getX(i)*(1.14-.04*u),y+.028*(1-u),.207+(p.getZ(i)-.21)*(.74+.09*u));
        }
      }
      for(let i=0;i<p.count;i++){
        const scale=joint==='jointCover'?.94:joint==='limb'?(lower?1.08:sleeve?1.03:1.15):1;
        p.setXYZ(i,p.getX(i)*scale,p.getY(i),p.getZ(i)*scale);
      }
      if(!sleeve&&!lower&&joint==='limb')oval('#374558',[0,.085,0],[.086,.191,.087],undefined,10,5);
      add(base,sleeve?'#296e71':'#374558',undefined,undefined,(c,x,y)=>{
        if(joint==='limb'&&lower&&y>.87)c.multiplyScalar(.48);
        if(sleeve&&joint==='limb'&&!lower&&y<=.25)c.lerp(shoulder,.56);
        if(sleeve&&joint==='jointCover'&&anchor.startsWith('shoulder'))c.lerp(shoulder,.57);
      });
    }
    const g=ownGeometry(new T.BufferGeometry());
    for(const [attr,arr,size] of [['position',positions,3],['normal',normals,3],['uv',uv,2],['color',colors,3]])g.setAttribute(attr,new T.Float32BufferAttribute(arr,size));
    g.computeBoundingSphere();tailored.set(part,g);
  }
  return tailored;
}
