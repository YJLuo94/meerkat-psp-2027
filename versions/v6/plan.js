export const dates=['2027-02-25','2027-02-26','2027-02-27','2027-02-28','2027-03-01','2027-03-02','2027-03-03'];
export const proposed=dates.slice(2,5);
export const layerKeys=['strict','rfc','slight','racs','A','B','unknown'];
export const defaultReferenceSeparation=2.6;
export const uniform=(id,index,count,radius=defaultReferenceSeparation)=>({id,x:radius*Math.sin(2*Math.PI*index/count),y:radius*Math.cos(2*Math.PI*index/count)});
export function defaultPlan(){
  const days={};
  for(const date of dates){
    const threeHours=date===dates[2]||date===dates[4];
    days[date]={points:Array.from({length:8},(_,i)=>uniform('P'+(i+1),i,8)),duration:10,repeats:date===dates[3]?3:2,budget:date===dates[3]?4:proposed.includes(date)?3:0,overhead:0,selectedPoint:'P1',included:proposed.includes(date),lockSeparation:false,solarSeparation:defaultReferenceSeparation,pspMinute:720,
      windowStart:threeHours?630:600,windowEnd:threeHours?810:840,minConstraint:2.5,nearBoundary:0.02};
  }
  return {format:'meerkat-psp-planner',version:6,coordinateFrame:'V5 noon Sun-centred azimuthal equidistant; east/north degrees',activeDate:dates[3],days,filters:{freq:1284,flux:10,mode:'intrinsic',strict:true,rfc:true,slight:false,racs:false,A:true,B:true,unknown:false}};
}
const finite=(n,lo,hi)=>typeof n==='number'&&Number.isFinite(n)&&n>=lo&&n<=hi;
const bool=n=>typeof n==='boolean';
export function validatePlan(raw){
  const clean=defaultPlan();
  const invalid=msg=>{throw new Error('Invalid plan — '+msg+'.')};
  if(!raw||raw.format!==clean.format||raw.version!==6||!dates.includes(raw.activeDate)||!raw.days||Object.keys(raw.days).length!==dates.length)invalid('format, version or observing dates');
  const f=raw.filters;
  if(!f||![856,1284,1712].includes(f.freq)||!['intrinsic','apparent'].includes(f.mode)||!finite(f.flux,0,Number.MAX_VALUE)||!layerKeys.every(k=>bool(f[k])))invalid('source filters');
  clean.activeDate=raw.activeDate;
  for(const k of Object.keys(clean.filters))clean.filters[k]=f[k];
  for(const date of dates){
    const d=raw.days[date];
    if(!d||!Array.isArray(d.points)||d.points.length<1||d.points.length>20||!bool(d.included)||!finite(d.budget,0,24)||!finite(d.duration,0.000001,1440)||!finite(d.overhead,0,1440)||!Number.isSafeInteger(d.repeats)||d.repeats<1||d.repeats>1440)invalid('schedule on '+date);
    // Older V6 files, local sessions and shared links predate these controls.
    const {lockSeparation=false,solarSeparation=2.5,pspMinute=720}=d;
    const defaults=clean.days[date];
    const {windowStart=defaults.windowStart,windowEnd=defaults.windowEnd,minConstraint=defaults.minConstraint,nearBoundary=defaults.nearBoundary}=d;
    if(!Number.isInteger(windowStart)||!Number.isInteger(windowEnd)||windowStart<0||windowStart>=windowEnd||windowEnd>1440)invalid('observing window on '+date);
    if(!validSeparation(minConstraint)||!finite(nearBoundary,0,180))invalid('window constraint on '+date);
    if(!bool(lockSeparation)||!validSeparation(solarSeparation))invalid('solar separation on '+date);
    if(!Number.isInteger(pspMinute)||pspMinute<0||pspMinute>1440||pspMinute%5!==0)invalid('PSP sample time on '+date);
    const ids=new Set();
    const points=d.points.map(p=>{
      if(!p||typeof p.id!=='string'||!/^P[1-9][0-9]{0,3}$/.test(p.id)||ids.has(p.id)||!finite(p.x,-180,180)||!finite(p.y,-180,180)||Math.hypot(p.x,p.y)>=179.999999)invalid('phase centre on '+date);
      if(lockSeparation&&Math.abs(Math.hypot(p.x,p.y)-solarSeparation)>1e-9)invalid('pointing off the locked circle on '+date);
      const point={id:p.id,x:p.x,y:p.y};
      if(p.paAtSun!==undefined){
        if(!finite(p.paAtSun,0,360)||p.x!==0||p.y!==0)invalid('position angle at the Sun on '+date);
        point.paAtSun=p.paAtSun;
      }
      ids.add(p.id);return point;
    });
    if(!ids.has(d.selectedPoint))invalid('selected pointing on '+date);
    clean.days[date]={points,selectedPoint:d.selectedPoint,included:d.included,duration:d.duration,repeats:d.repeats,budget:d.budget,overhead:d.overhead,lockSeparation,solarSeparation,pspMinute,windowStart,windowEnd,minConstraint,nearBoundary};
  }
  return clean;
}
export const validSeparation = value => Number.isFinite(value) && value>=0 && value<179.999999;

// This azimuthal equidistant projection preserves the great-circle bearing
// from its origin. PA increases from celestial north through east.
export function positionAngle(point){
  if(point.x===0&&point.y===0)return point.paAtSun??0;
  return (Math.atan2(point.x,point.y)*180/Math.PI+360)%360;
}

export function addCentre(points,radius=defaultReferenceSeparation){
  let id=1;
  while(points.some(p=>p.id==='P'+id))id++;
  const angles=points.map(p=>positionAngle(p)*Math.PI/180).sort((a,b)=>a-b);
  let angle=0,gap=-1;
  angles.forEach((a,i)=>{const end=i+1<angles.length?angles[i+1]:angles[0]+2*Math.PI;if(end-a>gap){gap=end-a;angle=a+gap/2}});
  const p={id:'P'+id,x:radius*Math.sin(angle),y:radius*Math.cos(angle)};
  points.push(p);return p.id;
}
export function sexagesimal(value,ra){
  const scale=ra?100000:10000;
  const cycle=24*3600*scale;
  let ticks=Math.round(Math.abs(ra?value/15:value)*3600*scale);
  if(ra)ticks%=cycle;
  const first=Math.floor(ticks/(3600*scale));ticks-=first*3600*scale;
  const minutes=Math.floor(ticks/(60*scale));ticks-=minutes*60*scale;
  const seconds=(ticks/scale).toFixed(ra?5:4).padStart(ra?8:7,'0');
  return (ra?'':value<0?'-':'+')+String(first).padStart(2,'0')+':'+String(minutes).padStart(2,'0')+':'+seconds;
}
const url64=text=>btoa(text).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
export async function encodePlan(p){
  const json=JSON.stringify(p);
  if(typeof CompressionStream==='undefined')return url64(json);
  // Keep links portable even when all seven days include per-field extrema.
  const compressed=new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes=new Uint8Array(await new Response(compressed).arrayBuffer());
  return 'gz.'+url64(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
}
export async function decodePlan(s){
  if(s.length>300000)throw new Error('Oversized plan link.');
  const packed=s.startsWith('gz.');
  const binary=atob((packed?s.slice(3):s).replaceAll('-','+').replaceAll('_','/'));
  if(!packed)return validatePlan(JSON.parse(binary)); // Earlier V6 links.
  const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder=new TextDecoder();
  let json='',length=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    length+=value.length;
    if(length>200000){await reader.cancel();throw new Error('Oversized plan document.')}
    json+=decoder.decode(value,{stream:true});
  }
  return validatePlan(JSON.parse(json+decoder.decode()));
}
