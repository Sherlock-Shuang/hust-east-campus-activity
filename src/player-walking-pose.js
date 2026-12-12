// Keep the authored foot contacts and cadence, but solve each knee between its
// hip and ankle. The generic commuter's independent sine curves stretched the
// calf by over 40% and let the knee bend backwards during a forward stride.
// A small, symmetric reach allowance accommodates those existing foot targets
// without moving the feet, bobbing the camera, or changing water/vehicle poses.
export const walkingAnimationSpeed=speed=>speed<=3.2?speed*2.2/3.2:2.2+(Math.min(speed,5.2)-3.2)*1.6/2;

export function refineWalkingLegPose(pose,speed=0){
  const thigh=.415,calf=.435;
  const activity=Math.min(1,Math.max(0,speed)/.8);
  for(const side of ['L','R']){
    const hip=pose.points[`hip${side}`],ankle=pose.points[`ankle${side}`];
    const dy=ankle[1]-hip[1],dz=ankle[2]-hip[2],distance=Math.hypot(dy,dz);
    if(distance<1e-6)continue;
    // Stand with relaxed, almost straight knees. As actual speed settles, the
    // resting pose follows continuously instead of holding a crouched stride.
    const restingLength=distance+.003,activeLength=Math.max(thigh+calf,distance+.008);
    const reach=(restingLength+(activeLength-restingLength)*activity)/(thigh+calf);
    const upper=thigh*reach,lower=calf*reach;
    const along=(upper*upper-lower*lower+distance*distance)/(2*distance);
    const bend=Math.sqrt(Math.max(0,upper*upper-along*along));
    // Forward is local -Z. Choose this same bend side throughout the stride,
    // including release to idle, instead of flipping at each sine zero.
    pose.points[`knee${side}`]=[hip[0],hip[1]+(dy*along-dz*bend)/distance,hip[2]+(dz*along+dy*bend)/distance];
  }
  return pose;
}

export function refineWalkingUpperBodyPose(pose,{speed=0,progress=0,drive=0,armPhase,air=0}={}){
  const activity=Math.min(1,Math.max(0,speed)/1.2),run=Math.min(1,Math.max(0,(speed-2.2)/1.6));
  // The shared commuter torso is sculpted leaning toward handlebars. Rotate
  // that authored shape back over the pelvis for walking, retaining only a
  // slight forward athletic lean at speed. The same offset realigns its fixed
  // pelvis mesh with the walking hip/foot anchors.
  pose.pitch=.27-.035*activity-.04*run-drive;pose.bodyOffsetZ=-.11;
  pose.handRotation={};
  const c=Math.cos(pose.pitch),s=Math.sin(pose.pitch),phase=progress*5.2;
  for(const side of [-1,1]){
    const key=side<0?'L':'R';
    const shoulder=[side*.164,.87+.445*c+.122*s,.20+.445*s-.122*c+pose.bodyOffsetZ];
    const swing=(armPhase??Math.sin(phase))*side*(.32*activity+.18*run+.18*air);
    // Balance the elbow bend around the relaxed vertical. With the whole
    // bend applied forward even the trailing hand stayed in front of the hip.
    const flex=.10+.23*activity+.65*run+.42*air;
    const upperAngle=swing-.46*flex+.02-.06*air,forearmAngle=upperAngle+flex;
    const upperLength=Math.sqrt(.265**2-.045**2),lowerLength=Math.sqrt(.245**2-.014**2);
    const elbow=[side*.209,shoulder[1]-Math.cos(upperAngle)*upperLength,shoulder[2]-Math.sin(upperAngle)*upperLength];
    const hand=[side*.223,elbow[1]-Math.cos(forearmAngle)*lowerLength,elbow[2]-Math.sin(forearmAngle)*lowerLength];
    pose.points[`shoulder${key}`]=shoulder;pose.points[`elbow${key}`]=elbow;pose.points[`hand${key}`]=hand;
    // The shared hand mesh's long axis is horizontal. Align it with the
    // forearm so idle palms hang naturally instead of holding invisible grips.
    pose.handRotation[`hand${key}`]=Math.PI/2+forearmAngle;
  }
  return pose;
}

// The physical phase stops in midair and when pushing into a wall. The left
// shoe touches at π/2, the right at 3π/2, shared with the footstep mixer.
export function stridePose(pose,state){
  const {stridePhase:phase,speed=0,elapsed=0,strideHeight=0,strideLanding=0}=state;
  const run=Math.min(1,speed/5.2),move=Math.min(1,speed/1.15);
  const air=Math.min(1,strideHeight*3.5);
  const compression=Math.sin(Math.PI*strideLanding)*.095;
  const cycle=(phase-Math.PI/2)/Math.PI;
  const length=.62+Math.min(5.2,speed)*.16;
  const span=(.48+.17*run)*move;
  const support=span/length;
  const step=cycle-Math.floor(cycle);
  // Freeze the same leading side on takeoff as the planted stride.
  const leadArm=Math.cos((cycle+(1-support)*.5)*Math.PI)>=0?1:-1;
  const bob=move*(-.026-.024*run*Math.cos((step-support*.5)*2*Math.PI))*(1-air)
    -compression+.004*Math.sin(elapsed*2.7)*(1-move);
  const roll=Math.max(-.16,Math.min(.16,(state.yawRate||0)*.045))*run;
  const drive=run*run*.12+Math.max(-.06,Math.min(.065,(state.acceleration||0)*.005))*move+.08*air+compression*.8;
  pose.shoeAngle={};
  for(const side of [-1,1]){
    const key=side<0?'L':'R';
    const t=(cycle+(side>0?1:0)+2)%2;
    // While planted the shoe travels back exactly as far as the pelvis
    // advances. Recover over the other foot with a bent knee and toe roll.
    const u=Math.max(0,(t-support)/(2-support));
    const rise=Math.sin(u*Math.PI);
    const travel=support===0 ? .5 : u===0 ? t/support : .5+.5*Math.cos(u*Math.PI);
    const lead=leadArm*side;
    const lift=rise*(.09+.13*run)*move*(1+.18*Math.cos(u*Math.PI));
    const ankle=pose.points['ankle'+key];
    ankle[1]=.065+lift*(1-air)+air*(lead<0?.22:.31);
    ankle[2]=.09+span*(travel-.5)*(1-air)+air*(lead<0?-.21:.40);
    pose.points['hip'+key][1]+=bob;
    pose.shoeAngle['ankle'+key]=-rise*(.13+run*.55)*move*(1-u)*(1-air)-(lead>0?.62:.1)*air;
  }
  refineWalkingLegPose(pose,Math.max(speed,air));
  // The planted foot travels linearly while the recovering foot eases.
  // Their crossover is not a sine zero. Use the actual shoe separation
  // for BOTH shoulder rotation and arm swing, also across takeoff/landing.
  const separation=pose.points.ankleR[2]-pose.points.ankleL[2];
  const swing=Math.max(-1,Math.min(1,separation/Math.max(.18,span*.86)));
  const twist=swing*run*.15;
  refineWalkingUpperBodyPose(pose,{speed:walkingAnimationSpeed(speed),drive,armPhase:swing,air});
  return {bob,roll,twist};
}
