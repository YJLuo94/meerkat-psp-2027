// All public directions are ICRS degrees; all times are minutes of the local SAST day.
// Between Horizons knots use constant angular speed along the shorter great-circle arc.
const rad = Math.PI / 180;
const dot = (a,b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

function vector({ra,dec}) {
  const a=ra*rad, d=dec*rad, c=Math.cos(d);
  return [c*Math.cos(a), c*Math.sin(a), Math.sin(d)];
}

function angle(a,b) {
  // Half-angle form is conditioned at both zero and 180 degrees.
  const minus=Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  const plus=Math.hypot(a[0]+b[0],a[1]+b[1],a[2]+b[2]);
  return 2*Math.atan2(minus,plus);
}

function arc(start,end) {
  const a=start.v, b=end.v;
  const delta=b.map((value,i)=>value-a[i]);
  const parallel=dot(delta,a);
  const tangent=delta.map((value,i)=>value-parallel*a[i]);
  const length=Math.hypot(...tangent);
  const basis=length>0 ? tangent.map(value=>value/length) : [0,0,0];
  return {start,end,basis,span:angle(a,b)};
}

function along(segment,phase) {
  const c=Math.cos(phase), s=Math.sin(phase);
  return segment.start.v.map((value,i)=>c*value+s*segment.basis[i]);
}

export function sunAt(samples,minute) {
  if (!Number.isFinite(minute)||minute<0||minute>1440) throw new RangeError('Time must be within the local day.');
  const index=Math.floor(minute/5);
  const a=samples[index];
  if (a.minute===minute) return a;
  const b=samples[index+1], f=(minute-a.minute)/(b.minute-a.minute);
  const segment=arc({minute:a.minute,v:vector(a)}, {minute:b.minute,v:vector(b)});
  const [x,y,z]=along(segment,segment.span*f);
  const sky={minute,ra:(Math.atan2(y,x)/rad+360)%360,dec:Math.atan2(z,Math.hypot(x,y))/rad};
  if (Number.isFinite(a.radius)&&Number.isFinite(b.radius)) sky.radius=a.radius+f*(b.radius-a.radius);
  return sky;
}

export function makeSolarWindow(samples,start,end,noonSun=sunAt(samples,720)) {
  if (!(start>=0 && start<end && end<=1440)) throw new RangeError('The window must start and end within one local day.');
  const startSun=sunAt(samples,start), endSun=sunAt(samples,end);
  const knots=[startSun,...samples.filter(p=>p.minute>start && p.minute<end),endSun];
  const nodes=knots.map(p=>({minute:p.minute,v:vector(p)}));
  const segments=nodes.slice(1).map((p,i)=>arc(nodes[i],p));
  const noon=vector(noonSun);
  let maxNoonDisplacement=0, maxChordSquared=0;
  // The entire seven-day Sun track is a small patch (all pairwise dot products
  // positive). Along an arc the positive dot product with a fixed direction
  // is concave, so its minimum is at an endpoint. Thus every window diameter
  // and maximum distance from the noon Sun is attained at a clipped knot.
  for (let i=0;i<nodes.length;i++) {
    const a=nodes[i].v;
    maxNoonDisplacement=Math.max(maxNoonDisplacement,angle(a,noon)/rad);
    for (let j=0;j<i;j++) {
      const b=nodes[j].v;
      const chordSquared=(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
      maxChordSquared=Math.max(maxChordSquared,chordSquared);
    }
  }
  const maxSunMotion=2*Math.asin(Math.sqrt(maxChordSquared)/2)/rad;
  return {start,end,startSun,endSun,nodes,segments,maxNoonDisplacement,maxSunMotion};
}

export function checkPointing(window,ra,dec,constraint=2.5,near=0.02) {
  const q=vector({ra,dec});
  let minSeparation=Infinity, maxSeparation=-Infinity, minMinute=window.start;
  function consider(v,minute) {
    const distance=angle(v,q)/rad;
    if (distance<minSeparation || (distance===minSeparation && minute<minMinute)) {
      minSeparation=distance;
      minMinute=minute;
    }
    maxSeparation=Math.max(maxSeparation,distance);
  }
  for (const node of window.nodes) consider(node.v,node.minute);
  for (const segment of window.segments) {
    // q·sun = A cos(phi) + B sin(phi). Its two stationary directions give
    // the minimum and maximum angular separation when they lie on this arc.
    const phase=Math.atan2(dot(q,segment.basis),dot(q,segment.start.v));
    for (const stationary of [phase, phase<0 ? phase+Math.PI : phase-Math.PI]) {
      if (stationary>0 && stationary<segment.span) {
        const fraction=stationary/segment.span;
        consider(along(segment,stationary),segment.start.minute+fraction*(segment.end.minute-segment.start.minute));
      }
    }
  }
  const margin=minSeparation-constraint;
  // Limit tolerance to floating-point roundoff; do not apply a scientific safety buffer.
  const status=margin < -1e-12 ? 'Below constraint' : margin <= near+1e-12 ? 'Near boundary' : 'Meets constraint';
  return {minSeparation,maxSeparation,minMinute,margin,status};
}
