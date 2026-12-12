// Axis-aligned rejection only. Cutouts are nested within their exterior.
export function clipBounds(multipolygon) {
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
  for(const [ring] of multipolygon)for(const [x,y] of ring){
    left=Math.min(x,left);right=Math.max(x,right);
    bottom=Math.min(y,bottom);top=Math.max(y,top);
  }
  return {left,right,bottom,top};
}

export function overlapsBounds(a,b) {
  return a.left<=b.right && a.right>=b.left && a.bottom<=b.top && a.top>=b.bottom;
}
