// Instantaneous geometry, in projected degrees east and north of the frozen noon Sun.
// Native Stokes I planes use direction cosines in antenna azimuth/elevation axes.
export const FREQUENCIES = [856, 1284, 1712];
const rad = Math.PI / 180;
const dot = (a,b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const n=norm(a); return [a[0]/n, a[1]/n, a[2]/n]; };

export async function loadScience() {
  async function read(name) {
    const result = await fetch(new URL('data/' + name, import.meta.url));
    if (!result.ok) throw new Error('Could not read ' + name + ' (' + result.status + ')');
    return result.json();
  }
  const [sky, beams] = await Promise.all([read('sky.json'), read('beams.json')]);
  return {...sky, beams};
}

function sphere(ra,dec) {
  const a = ra*rad, d = dec*rad, c = Math.cos(d);
  return [Math.cos(a)*c, Math.sin(a)*c, Math.sin(d)];
}

function angles(p) {
  const a = Math.atan2(p[1],p[0])/rad;
  return {ra:a<0?a+360:a, dec:Math.atan2(p[2],Math.hypot(p[0],p[1]))/rad};
}

function angularDistance(a,b) {
  const u = a[1]*b[2]-a[2]*b[1], v = a[2]*b[0]-a[0]*b[2], w = a[0]*b[1]-a[1]*b[0];
  return Math.atan2(Math.hypot(u,v,w),dot(a,b))/rad;
}

export function separation(ra1,dec1,ra2,dec2) {
  return angularDistance(sphere(ra1,dec1),sphere(ra2,dec2));
}

const bases = new WeakMap();
function basis(day) {
  if (!bases.has(day)) {
    const {ra,dec} = day.sun;
    const a=ra*rad, d=dec*rad;
    bases.set(day, {center:sphere(ra,dec),east:[-Math.sin(a),Math.cos(a),0],
      north:[-Math.sin(d)*Math.cos(a),-Math.sin(d)*Math.sin(a),Math.cos(d)]});
  }
  return bases.get(day);
}

export function project(day,ra,dec) {
  const b = basis(day), target = sphere(ra,dec);
  const e=dot(b.east,target), n=dot(b.north,target), t=Math.hypot(e,n);
  const radius=Math.atan2(t,dot(b.center,target))/rad;
  if (radius < 1e-14) return {x:0,y:0};
  return {x:radius*e/t,y:radius*n/t};
}

export function unproject(day,x,y) {
  const r=Math.hypot(x,y), b=basis(day);
  if (!Number.isFinite(r) || r>=180) throw new RangeError('Offset radius must be smaller than 180 degrees.');
  if (r===0) return {ra:day.sun.ra, dec:day.sun.dec};
  const t=Math.sin(r*rad)/r, c=Math.cos(r*rad);
  return angles(b.center.map((v,i)=>v*c + t*(x*b.east[i]+y*b.north[i])));
}

// Place a direction on the celestial sphere using the same exponential map
// as the phase-centre editor, then return its canonical chart coordinates.
export function offsetAtPositionAngle(day,separationDeg,paDeg) {
  if (separationDeg===0) return {x:0,y:0};
  const pa=paDeg*rad;
  const sky=unproject(day,separationDeg*Math.sin(pa),separationDeg*Math.cos(pa));
  return project(day,sky.ra,sky.dec);
}

export function insideFootprint(data,ra,dec) {
  const halfWidth=data.fieldHalfWidth;
  return data.days.some(day=>{
    const {x,y}=project(day,ra,dec);
    return Math.abs(x)<=halfWidth+1e-11 && Math.abs(y)<=halfWidth+1e-11;
  });
}

// V5 ERFA atciqz: solar monopole light bending followed by observer aberration.
// eh points from the Sun to the observer; v is the observer barycentric velocity/c.
// The small-angle limiter is essential around the apparent solar disk.
function apparentVector(ast,p) {
  const eh=ast.eh, qde=dot(p,eh);
  const den=Math.max(1 + qde,1e-6/Math.max(ast.em*ast.em,1));
  const bend=ast.srs/(ast.em*den);
  const natural=[p[0]+bend*(eh[0]-qde*p[0]),p[1]+bend*(eh[1]-qde*p[1]),p[2]+bend*(eh[2]-qde*p[2])];
  const pv=dot(natural,ast.v);
  const naturalScale=ast.bm1-ast.srs*pv/ast.em;
  const velocityScale=1 + pv/(1 + ast.bm1) + ast.srs/ast.em;
  return unit([naturalScale*natural[0]+velocityScale*ast.v[0],
               naturalScale*natural[1]+velocityScale*ast.v[1],
               naturalScale*natural[2]+velocityScale*ast.v[2]]);
}

function horizon(day,p) {
  const q=apparentVector(day.astrom,p), r=day.astrom.rotation;
  return [dot(r[0],q),dot(r[1],q),dot(r[2],q)];
}

// Undo the rotation then iteratively invert the small aberration/deflection
// displacement, including the regularized region near the Sun.
function celestial(day,h) {
  const r=day.astrom.rotation;
  const q=[0,1,2].map(i=>r[0][i]*h[0]+r[1][i]*h[1]+r[2][i]*h[2]);
  let p=q;
  for(let k=0;k<10;k++){
    const f=apparentVector(day.astrom,p);
    const delta=[q[0]-f[0],q[1]-f[1],q[2]-f[2]];
    if(norm(delta)<4e-16) break;
    p=unit([p[0]+delta[0],p[1]+delta[1],p[2]+delta[2]]);
  }
  return angles(p);
}

export function preparePointing(data,day,input) {
  let xy,sky;
  if (Number.isFinite(input.x) && Number.isFinite(input.y)) {
    xy={x:input.x,y:input.y};
    sky=unproject(day,xy.x,xy.y);
  } else {
    if (!Number.isFinite(input.ra) || !Number.isFinite(input.dec) || Math.abs(input.dec)>90) {
      throw new RangeError('Invalid ICRS pointing coordinates.');
    }
    sky={ra:((input.ra%360)+360)%360,dec:input.dec};
    xy=project(day,sky.ra,sky.dec);
  }
  const p=sphere(sky.ra,sky.dec), h=horizon(day,p), c=Math.hypot(h[0],h[1]);
  const cosAz=c===0?1:h[0]/c, sinAz=c===0?0:h[1]/c;
  return {id:input.id, ...xy,...sky, sky:p, forward:h, right:[-sinAz,cosAz,0],
          up:[-h[2]*cosAz,-h[2]*sinAz,c], solarElongation:Math.hypot(xy.x,xy.y)};
}

const targets = new WeakMap();
function target(day,source) {
  let cache=targets.get(day);
  if (!cache) {cache=new WeakMap();targets.set(day,cache);}
  let t=cache.get(source);
  if (!t || source.ra!==t.ra || source.dec!==t.dec) {
    const sky=sphere(source.ra,source.dec);
    t={ra:source.ra,dec:source.dec,sky,h:horizon(day,sky)};
    cache.set(source,t);
  }
  return t;
}

// Same per-plane grid extent, sampled peak normalization and row/column order
// as scipy RegularGridInterpolator in beam.grid. Null denotes unmeasured sky.
function interpolate(g,l,m) {
  const col=(l-g.first)/g.step, row=(m-g.first)/g.step;
  if (col<0 || col>g.count-1 || row<0 || row>g.count-1) return null;
  const i=Math.min(g.count-2,Math.floor(row)), j=Math.min(g.count-2,Math.floor(col));
  const v=row-i, u=col-j, k=i*g.count+j, power=g.power;
  return (1-v)*((1-u)*power[k]+u*power[k+1]) + v*((1-u)*power[k+g.count]+u*power[k+g.count+1]);
}

export function response(data,day,point,source,frequency) {
  const h=target(day,source).h;
  if(dot(h,point.forward)<=0) return null;
  return interpolate(data.beams[frequency],dot(h,point.right)/rad,dot(h,point.up)/rad);
}

export function evaluate(data,day,point,source) {
  const t=target(day,source), h=t.h;
  const l=dot(h,point.right)/rad, m=dot(h,point.up)/rad, front=dot(h,point.forward)>0;
  const pb={}, apparent={};
  for(const f of FREQUENCIES) {
    pb[f]=front?interpolate(data.beams[f],l,m):null;
    apparent[f]=pb[f]!==null && Number.isFinite(source.flux?.[f])?source.flux[f]*pb[f]:null;
  }
  return {distance:angularDistance(point.sky,t.sky),pb,apparent};
}

export function contour(data,day,point,frequency) {
  return data.beams[frequency].rays.map(([l,m,w])=>{
    const h=[0,1,2].map(i=>l*point.right[i]+m*point.up[i]+w*point.forward[i]);
    const sky=celestial(day,h);
    return project(day,sky.ra,sky.dec);
  });
}
