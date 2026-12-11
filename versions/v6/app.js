import {loadScience,project,unproject,separation,offsetAtPositionAngle,preparePointing,evaluate,contour,insideFootprint} from './science.js';
import {makeSolarWindow,checkPointing} from './solar-window.js';
import {createSkyMap} from './map.js';
import {dates,proposed,layerKeys,uniform,defaultPlan,validatePlan,addCentre,sexagesimal,encodePlan,decodePlan,positionAngle,validSeparation} from './plan.js';

const el=id=>document.getElementById(id);
const set=(id,s)=>{el(id).textContent=s};
const fmt=(v,n=2)=>Number.isFinite(v)?v.toFixed(n):'unknown';
const shortDate=d=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
const storageKey='meerkat-psp-planner-v6.1';
const names={strict:'VLASS strictly unresolved',slight:'VLASS slightly resolved',rfc:'RFC/VLBI compact core',racs:'RACS supplementary'};
let data,first,solar,plan,map,day,selectedSource=null,hovered=null,scene=[],currentStats=[],saveTimer,coverage,shown,viewInside=true,viewportCount=0;
const sourceById=new Map(),pairCache=new Map(),skyPositions=new Map();
const windowCache=new Map();
const dplan=()=>plan.days[plan.activeDate];
const active=()=>dplan().points.find(p=>p.id===dplan().selectedPoint);
function sastTime(minute,seconds=false){
  const total=Math.round(minute*(seconds?60:1))*(seconds?1:60);
  const pad=n=>String(n).padStart(2,'0');
  return pad(Math.floor(total/3600))+':'+pad(Math.floor(total/60)%60)+(seconds?':'+pad(total%60):'');
}
function utcTime(date,minute){
  return new Date(Date.parse(date+'T00:00:00+02:00')+Math.round(minute*60000)).toISOString();
}
function parseTime(text){
  const match=/^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  if(!match)return NaN;
  const value=Number(match[1])*60+Number(match[2]);
  return value<=1440?value:NaN;
}
function solarWindow(sky,d){
  let cached=windowCache.get(sky.date);
  if(!cached||cached.start!==d.windowStart||cached.end!==d.windowEnd){
    cached=makeSolarWindow(solar.days[sky.date],d.windowStart,d.windowEnd,sky.sun);
    windowCache.set(sky.date,cached);
  }
  return cached;
}
function selectedSun(sky,d){return solar.days[sky.date][d.pspMinute/5]}
function currentSeparation(p){
  const sun=selectedSun(day,dplan());
  return separation(p.ra,p.dec,sun.ra,sun.dec);
}
function checkField(win,p,d){
  const {minSeparation:min,maxSeparation:max,minMinute,margin,status}=checkPointing(win,p.ra,p.dec,d.minConstraint,d.nearBoundary);
  return {min,max,minMinute,margin,status};
}
const element=(name,txt)=>{const e=document.createElement(name);if(txt!==undefined)e.textContent=txt;return e};
function notice(s,error=false){set('notice',s);el('notice').classList.toggle('warn',error)}
function persist(immediate=false){
  clearTimeout(saveTimer);
  const write=()=>{try{localStorage.setItem(storageKey,JSON.stringify(plan))}catch{notice('Local storage is unavailable. Save a JSON copy of this plan.',true)}};
  if(immediate)write();else saveTimer=setTimeout(write,200);
}
async function readPlan(){
  if(location.hash.startsWith('#plan=')){
    try{
      const shared=await decodePlan(location.hash.slice(6));
      history.replaceState(null,'',location.pathname+location.search);
      return shared;
    }catch(e){notice('Plan link could not be read. '+e.message,true)}
  }
  try{const s=localStorage.getItem(storageKey);if(s)return validatePlan(JSON.parse(s))}catch{notice('Saved browser plan could not be read. Loaded the default plan.',true)}
  return defaultPlan();
}
function dateBar(){
  el('dateTabs').replaceChildren(...dates.map(date=>{
    const b=element('button');b.type='button';b.dataset.date=date;b.classList.toggle('active',date===plan.activeDate);b.setAttribute('aria-pressed',String(date===plan.activeDate));
    b.append(element('strong',shortDate(date)),element('small',proposed.includes(date)?'Proposed day':'Comparison day'));
    b.onclick=()=>{if(date!==plan.activeDate){plan.activeDate=date;activateDate();persist(true)}};return b;
  }));
  el('exportDays').replaceChildren(...dates.map(date=>{
    const label=element('label'),input=element('input');input.type='checkbox';input.checked=plan.days[date].included;input.dataset.date=date;
    input.onchange=()=>{plan.days[date].included=input.checked;budget();persist()};label.append(input,document.createTextNode(shortDate(date)));return label;
  }));
}
function activateDate(){
  day=data.days.find(x=>x.date===plan.activeDate);pairCache.clear();skyPositions.clear();selectedSource=null;hovered=null;
  for(const source of data.sources)skyPositions.set(source.id,project(day,source.ra,source.dec));
  const d=dplan();
  el('windowStart').value=sastTime(d.windowStart);
  el('windowEnd').value=sastTime(d.windowEnd);
  el('windowError').hidden=true;
  for(const id of ['windowStart','windowEnd'])el(id).removeAttribute('aria-invalid');
  dateBar();map.resetView();refresh();
}
function pairSet(p){
  let entry=pairCache.get(p.id);
  if(entry&&entry.x===p.x&&entry.y===p.y)return entry;
  const q=preparePointing(data,day,p);
  entry={...p,ra:q.ra,dec:q.dec,contours:{856:contour(data,day,q,856),1712:contour(data,day,q,1712)},measure:data.sources.map(s=>evaluate(data,day,q,s))};
  entry.centreCovered=insideFootprint(data,q.ra,q.dec);
  entry.halfPowerCovered=entry.centreCovered&&Object.values(entry.contours).every(curve=>curve.every(vertex=>{
    const sky=unproject(day,vertex.x,vertex.y);
    return insideFootprint(data,sky.ra,sky.dec);
  }));
  pairCache.set(p.id,entry);return entry;
}
function sourceEnabled(s){
  const f=plan.filters;return f[s.type]&&f[s.category];
}
function calculate(){
  const f=plan.filters,band=f.freq;
  scene=dplan().points.map(pairSet);
  const d=dplan(), win=solarWindow(day,d);
  for(const p of scene){
    if(p.checkedWindow!==win||p.constraint!==d.minConstraint||p.near!==d.nearBoundary){
      p.windowCheck=checkField(win,p,d);
      p.checkedWindow=win;
      p.constraint=d.minConstraint;
      p.near=d.nearBoundary;
    }
  }
  currentStats=scene.map(p=>({id:p.id,covered:0,above:0}));
  shown=[];
  data.sources.forEach((s,i)=>{
    if(!sourceEnabled(s))return;
    let best=null;
    scene.forEach((p,j)=>{
      const pair=p.measure[i],pb=pair.pb[band],value=pair.apparent[band];
      if(pb!==null&&Number.isFinite(pb)){
        if(best===null||pb>best)best=pb;
        if(pb>=0.1){currentStats[j].covered++;if(Number.isFinite(value)&&value>=f.flux)currentStats[j].above++}
      }
    });
    const intrinsic=s.flux[band];
    const brightness=f.mode==='intrinsic'?intrinsic:(Number.isFinite(intrinsic)&&best!==null?intrinsic*best:null);
    // A missing beam value is outside the measured field. It is not evidence of a bright source.
    if(!Number.isFinite(intrinsic)?!f.unknown:(!Number.isFinite(brightness)||brightness<f.flux))return;
    shown.push({id:s.id,...skyPositions.get(s.id),type:s.type,category:s.category,brightness:intrinsic});
  });
}
function coordEditor(){
  const p=scene.find(c=>c.id===dplan().selectedPoint);
  const sel=el('pointSelect');
  if([...sel.options].map(x=>x.value).join('|')!==scene.map(x=>x.id).join('|'))sel.replaceChildren(...scene.map(c=>new Option(c.id,c.id)));
  sel.value=p.id;
  for(const [key,val] of Object.entries({east:p.x,north:p.y,ra:p.ra,dec:p.dec}))el(key).value=val.toFixed(9);
  const d=dplan();
  el('lockSeparation').checked=d.lockSeparation;
  el('solarSeparation').value=d.solarSeparation;
  el('positionAngle').value=positionAngle(active()).toFixed(9);
  const warning=d.solarSeparation<d.minConstraint;
  set('lockNote',(warning?'Reference radius is inside the '+d.minConstraint+'° solar avoidance zone at noon. ':'')+
    'PA is measured east of north from the 12:00 SAST Sun.'+
    (d.lockSeparation?' Coordinate edits set the bearing on the locked circle.':''));
  el('lockNote').classList.toggle('warn',warning);
  const current=currentSeparation(p), check=p.windowCheck;
  set('centreInfo','At '+sastTime(d.pspMinute)+' SAST: '+fmt(current,5)+'°'+(current<d.minConstraint-1e-12?' · Inside '+d.minConstraint+'° solar avoidance zone':'')+
    '. Window minimum '+fmt(check.min,6)+'° at '+sastTime(check.minMinute,true)+' SAST · '+check.status+
    (!p.centreCovered?' · Outside catalogue footprint':!p.halfPowerCovered?' · Half-power contour crosses catalogue boundary':''));
  el('centreInfo').classList.toggle('warn',check.status==='Below constraint'||current<d.minConstraint-1e-12||!p.halfPowerCovered);
}
function pointingRows(){
  const d=dplan();
  el('pointRows').replaceChildren(...scene.map((p,i)=>{
    const tr=element('tr');tr.dataset.id=p.id;tr.classList.toggle('selected',p.id===d.selectedPoint);
    const inArea=p.halfPowerCovered;
    const c=p.windowCheck,current=currentSeparation(p);
    const values=[p.id,fmt(p.ra,8),fmt(p.dec,8),sexagesimal(p.ra,true),sexagesimal(p.dec,false),fmt(p.x,5),fmt(p.y,5),fmt(Math.hypot(p.x,p.y),5),d.duration,currentStats[i].covered,currentStats[i].above,c.status+(inArea?'':' · Incomplete coverage'),fmt(current,6),fmt(c.min,6),fmt(c.margin,6),fmt(c.max,6),sastTime(c.minMinute,true)];
    values.forEach((v,j)=>{
      const td=element('td',v);
      if(j===11||j===14)td.className=c.status==='Below constraint'?'warn':c.status==='Near boundary'?'near-boundary':'';
      if(j===12&&current<d.minConstraint-1e-12)td.className='warn';
      tr.append(td);
    });
    tr.onclick=()=>selectPoint(p.id);return tr;
  }));
}
function inspector(){
  const id=hovered??selectedSource,idx=sourceById.get(id);
  if(idx===undefined||!shown.some(s=>s.id===id)){set('inspector','Hover over or select a source on the map.');return}
  const s=data.sources[idx],band=plan.filters.freq,p=scene.find(c=>c.id===dplan().selectedPoint),m=p.measure[idx];
  const value=(n,e,unit)=>Number.isFinite(n)?fmt(n)+(Number.isFinite(e)?' ± '+fmt(e):'')+' '+(unit||''):'unknown';
  const size=s.size||{},unit=s.unit??'mJy';
  const dl=element('dl');
  function row(k,v){dl.append(element('dt',k),element('dd',v))}
  row('Catalogue',names[s.type]+' · Category '+s.category);
  if(s.vlassId)row('VLASS ID',s.vlassId);
  if(s.rfcId)row('RFC ID',s.rfcId);
  row('RA / Dec',fmt(s.ra,7)+'° / '+fmt(s.dec,7)+'°');
  row('VLASS morphology',s.morphology||'unavailable');
  row('Fitted axes',fmt(size.fitMajor)+' × '+fmt(size.fitMinor)+' arcsec');
  row('Deconvolved axes',fmt(size.dcMajor)+(Number.isFinite(size.dcMajorError)?' ± '+fmt(size.dcMajorError):'')+' × '+fmt(size.dcMinor)+(Number.isFinite(size.dcMinorError)?' ± '+fmt(size.dcMinorError):'')+' arcsec');
  if(s.risks)row('Structure / quality notes',s.risks.replaceAll('_',' '));
  row('Solar elongation · '+sastTime(dplan().pspMinute)+' SAST',fmt(currentSeparation(s),6)+'°');
  row('Separation from '+p.id,fmt(m.distance,6)+'°');
  row('Intrinsic · '+band+' MHz',value(s.flux[band],s.error?.[band],unit));
  row('Estimate',((s.fluxOrigin?.[band]||s.fluxSource||'unknown')+' · '+(s.model||'unknown')).replaceAll('_',' '));
  for(const b of [856,1284,1712])row(p.id+' · '+b+' MHz','PB '+fmt(m.pb[b],5)+' · apparent '+value(m.apparent[b],Number.isFinite(m.pb[b])&&Number.isFinite(s.error?.[b])?m.pb[b]*s.error[b]:null,unit));
  const panel=el('inspector'),measurements=element('details');
  measurements.open=panel.dataset.target===s.id&&Boolean(panel.querySelector('details')?.open);
  measurements.append(element('summary','Catalogue measurements'));
  const list=element('ul');
  for(const obs of s.measurements||[])list.append(element('li',[obs.catalog,obs.frequency?obs.frequency+' MHz':'',obs.kind,value(obs.value,obs.error,obs.unit),obs.status].filter(Boolean).join(' · ')));
  if(!list.children.length)list.append(element('li','No tabulated measurements.'));measurements.append(list);
  const match=first?.byTarget[s.id];
  if(match){
    row('FIRST footprint',match.coverage==='covered'?'Covered · RMS '+fmt(match.rms,3)+' mJy/beam':'No positive coarse-grid RMS at this position');
    if(!match.matches.length)row('FIRST counterpart',match.coverage==='covered'?'No component within 5″':'No match; coverage unconfirmed');
    for(const hit of match.matches){
      row('FIRST component',hit.name+' · '+fmt(hit.sep)+'″ away'+(hit.shared||match.matches.length>1?' · ambiguous':''));
      row('FIRST · '+hit.frequency+' MHz',fmt(hit.peak)+' mJy/beam peak · '+fmt(hit.integrated)+' mJy integrated');
      row('FIRST axes (arcsec)','Fit '+fmt(hit.fittedMajor)+' × '+fmt(hit.fittedMinor)+' · deconvolved '+fmt(hit.major)+' × '+fmt(hit.minor));
      row('FIRST quality','Sidelobe probability '+fmt(hit.pSidelobe,3)+' · field '+hit.field);
    }
  }
  panel.dataset.target=s.id;
  panel.replaceChildren(element('strong',s.id),dl,measurements);
}
function budget(){
  const d=dplan(),minutes=d.points.length*d.duration*d.repeats,total=minutes+d.overhead,left=d.budget*60-total;
  el('totals').replaceChildren(...[['Science integration',minutes],['Including overhead',total],['Remaining',left]].map(([label,n])=>{const s=element('span',label);s.append(element('strong',Number(n.toFixed(3))+' min'));return s}));
  const warning=left<0?'Time budget exceeded by '+Number((-left).toFixed(3))+' min.':d.overhead===0&&left<1e-8?'No time is reserved for calibration or slews.':d.overhead===0?'Calibration and slew overhead is set to zero.':'Overhead is an estimate.';
  set('budgetWarn',warning);el('budgetWarn').classList.toggle('warn',left<0||d.overhead===0);
  const chosen=dates.filter(x=>plan.days[x].included);
  set('proposalTotal',chosen.length+' dates selected · '+Number(chosen.reduce((s,x)=>s+plan.days[x].budget,0).toFixed(3))+' h budget');
}
function coverageText(){
  if(shown)set('visibleCount',viewportCount+' sources in view · '+shown.length+' pass the filters across the catalogue footprint');
  const outside=scene.filter(p=>!p.centreCovered).map(p=>p.id);
  const edge=scene.filter(p=>p.centreCovered&&!p.halfPowerCovered).map(p=>p.id);
  const messages=[];
  if(outside.length)messages.push('Outside the cached catalogue footprint: '+outside.join(', ')+'.');
  if(edge.length)messages.push('Half-power contour reaches beyond the catalogue: '+edge.join(', ')+'.');
  if(!viewInside)messages.push('Part of this view lies outside the cached catalogue footprint.');
  const incomplete=messages.length>0;
  messages.push(incomplete?'Source counts can be incomplete.':'Source counts use the cached V5 catalogue footprint. VLASS coverage gaps may contain additional sources.');
  set('coverageStatus',messages.join(' '));el('coverageStatus').classList.toggle('warn',incomplete);
}
function windowPanel(){
  const d=dplan(),w=solarWindow(day,d);
  el('minConstraint').value=d.minConstraint;
  el('nearBoundary').value=d.nearBoundary;
  const utcLabel=m=>utcTime(day.date,m).slice(0,16).replace('T',' ');
  set('windowTimes',sastTime(w.start)+'–'+sastTime(w.end)+' SAST · '+utcLabel(w.start)+' to '+utcLabel(w.end)+' UTC · '+(w.end-w.start)+' min');
  const coords=p=>fmt(p.ra,7)+'°, '+fmt(p.dec,7)+'°';
  set('windowSun','Sun RA, Dec: start '+coords(w.startSun)+' · end '+coords(w.endSun));
  set('windowMotion','Maximum displacement from noon: '+fmt(w.maxNoonDisplacement,6)+'° · Maximum separation between any two window positions: '+fmt(w.maxSunMotion,6)+'°');
  const counts={'Below constraint':0,'Near boundary':0,'Meets constraint':0};
  let closest=scene[0];
  for(const p of scene){
    counts[p.windowCheck.status]++;
    if(p.windowCheck.min<closest.windowCheck.min)closest=p;
  }
  set('windowSummary',counts['Below constraint']+' below · '+counts['Near boundary']+' near boundary · '+counts['Meets constraint']+' meet. Closest: '+closest.id+', '+fmt(closest.windowCheck.min,6)+'° at '+sastTime(closest.windowCheck.minMinute,true)+' SAST.');
  el('windowSummary').className=counts['Below constraint']?'warn':counts['Near boundary']?'near-boundary':'';
}
function updateWindow(){
  const start=parseTime(el('windowStart').value),end=parseTime(el('windowEnd').value);
  const valid=Number.isFinite(start)&&Number.isFinite(end)&&start<end;
  el('windowError').hidden=valid;
  for(const id of ['windowStart','windowEnd'])el(id).setAttribute('aria-invalid',String(!valid));
  if(!valid){
    const d=dplan();
    set('windowError','Use HH:MM within the same SAST day, with end after start (24:00 is allowed). Checks still use '+sastTime(d.windowStart)+'–'+sastTime(d.windowEnd)+'.');
    return;
  }
  const d=dplan();
  if(d.windowStart===start&&d.windowEnd===end)return;
  d.windowStart=start;d.windowEnd=end;
  refresh();persist(true);
}
function setObservationMinute(minute){
  dplan().pspMinute=minute;
  // Beam caches and window extrema are independent of the cursor time.
  coordEditor();pointingRows();inspector();persist();
}
function refresh(){
  calculate();const f=plan.filters,d=dplan();
  for(const [key,v] of Object.entries({count:d.points.length,timeCount:d.points.length,flux:f.flux,freq:f.freq,mode:f.mode,budget:d.budget,duration:d.duration,repeats:d.repeats,overhead:d.overhead}))el(key).value=v;
  for(const k of layerKeys)el(k).checked=f[k];
  for(const b of el('presets').children)b.classList.toggle('active',Number(b.dataset.flux)===f.flux);
  el('remove').disabled=scene.length===1;el('add').disabled=scene.length===20;
  set('mapDate','Pointing map · '+shortDate(day.date)+' 2027');set('tableDate',day.utc);
  const firstDay=first?.days[day.date];
  set('firstStatus',firstDay?'FIRST covers '+fmt(100*firstDay.fraction,1)+'% of this date’s original ±4° field. Matched components appear in source details.':'FIRST coverage is unavailable.');
  coverage=(x,y)=>{if(Math.hypot(x,y)>=180)return false;const sky=unproject(day,x,y);return insideFootprint(data,sky.ra,sky.dec)};
  map.render({date:day.date,day,sunRadius:day.sun.radius,sunTrack:solar.days[day.date],track:day.track,pspMinute:d.pspMinute,points:scene,sources:shown,selectedPoint:d.selectedPoint,selectedSource,frequency:f.freq,sparse:day.sparse,coverage,windowStart:d.windowStart,windowEnd:d.windowEnd,minConstraint:d.minConstraint});
  coordEditor();pointingRows();budget();inspector();coverageText();windowPanel();
}
function selectPoint(id){if(!dplan().points.some(p=>p.id===id))return;dplan().selectedPoint=id;refresh();persist()}
function setRadius(point,radius,pa=positionAngle(point)){
  Object.assign(point,offsetAtPositionAngle(day,radius,pa));
  // Direction at the exact Sun is undefined. Remember the approach bearing
  // so a zero-radius trial can be expanded again without rearranging fields.
  if(radius===0)point.paAtSun=pa;
  else delete point.paAtSun;
}
function updateLock(){
  const d=dplan();
  const radius=el('solarSeparation').valueAsNumber;
  if(!validSeparation(radius)){
    coordEditor();
    el('solarSeparation').setCustomValidity('Enter a radius from 0° to below 179.999999°.');
    el('solarSeparation').reportValidity();
    return;
  }
  el('solarSeparation').setCustomValidity('');
  d.lockSeparation=el('lockSeparation').checked;
  d.solarSeparation=radius;
  if(d.lockSeparation)for(const p of d.points)setRadius(p,radius);
  refresh();
  persist(true);
}
function movePoint(id,x,y,finished){
  const d=dplan(), p=d.points.find(p=>p.id===id);
  if(!p||!Number.isFinite(x)||!Number.isFinite(y)||Math.hypot(x,y)>=179.999999)return false;
  const atSun=x===0&&y===0;
  if(d.lockSeparation){
    const pa=atSun?positionAngle(p):positionAngle({x,y});
    setRadius(p,d.solarSeparation,pa);
  }else{
    if(atSun)p.paAtSun=positionAngle(p);
    else delete p.paAtSun;
    Object.assign(p,{x,y});
  }
  d.selectedPoint=id;
  refresh();
  persist(finished);
  return true;
}
function addPoint(d){
  const id=addCentre(d.points);
  setRadius(d.points.at(-1),d.solarSeparation);
  return id;
}
function changeCount(n){
  if(!Number.isInteger(n)||n<1||n>20){refresh();return}
  const d=dplan();while(d.points.length<n)addPoint(d);
  if(n<d.points.length)d.points.splice(n);
  if(!d.points.some(p=>p.id===d.selectedPoint))d.selectedPoint=d.points.at(-1).id;
  refresh();persist();
}
function applyCoordinates(e){
  const p=active(),offset=['east','north'].includes(e.target.id),a=el(offset?'east':'ra').valueAsNumber,b=el(offset?'north':'dec').valueAsNumber;
  if(!Number.isFinite(a)||!Number.isFinite(b)||(!offset&&(a<0||a>=360||b< -90||b>90))){coordEditor();notice('Enter finite coordinates. RA must be in [0, 360) and Dec in [−90, 90] degrees.',true);return}
  const q=offset?{x:a,y:b}:project(day,a,b);
  if(!movePoint(p.id,q.x,q.y,true)){coordEditor();notice('An azimuthal-equidistant offset must lie within 180° of the Sun.',true)}
}
function download(name,content,type){
  const url=URL.createObjectURL(new Blob([content],{type})),a=element('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
const csvFields=['date','reference_utc','frame','sequence_order','pointing_id','ra_deg','dec_deg','ra_hms','dec_dms','east_deg','north_deg','solar_elongation_deg','scan_duration_min','repeats','time_budget_h','overhead_min','inside_avoidance','inside_catalogue_footprint'];
function windowSettings(date,d){
  return {
    window_start_sast:sastTime(d.windowStart), window_end_sast:sastTime(d.windowEnd),
    window_start_utc:utcTime(date,d.windowStart), window_end_utc:utcTime(date,d.windowEnd),
    reference_pointing_separation_deg:d.solarSeparation, minimum_solar_separation_constraint_deg:d.minConstraint,
    near_boundary_margin_deg:d.nearBoundary, selected_time_sast:sastTime(d.pspMinute), selected_time_utc:utcTime(date,d.pspMinute)
  };
}
function fieldResult(sky,d,coords){
  const c=checkField(solarWindow(sky,d),coords,d),sun=selectedSun(sky,d);
  return {
    reference_separation_deg:separation(coords.ra,coords.dec,sky.sun.ra,sky.sun.dec),
    current_separation_deg:separation(coords.ra,coords.dec,sun.ra,sun.dec),
    minimum_separation_deg:c.min, maximum_separation_deg:c.max,
    minimum_time_sast:sastTime(c.minMinute,true), minimum_time_utc:utcTime(sky.date,c.minMinute),
    minimum_time_local_minutes:c.minMinute, minimum_separation_margin_deg:c.margin, window_check:c.status
  };
}
// Offsets in array order are the canonical editable representation. Include
// derived ICRS directions for collaborators reading the JSON outside the app.
function planDocument(){
  const document=structuredClone(plan);
  for(const sky of data.days){
    const dayPlan=document.days[sky.date];
    dayPlan.referenceUTC=sky.utc;
    dayPlan.pointingCount=dayPlan.points.length;
    dayPlan.observing_window=windowSettings(sky.date,dayPlan);
    dayPlan.points.forEach((point,i)=>{
      const {ra,dec}=unproject(sky,point.x,point.y);
      Object.assign(point,{order:i+1,ra_deg:ra,dec_deg:dec},fieldResult(sky,dayPlan,{ra,dec}));
    });
  }
  return document;
}
function exportCSV(multi){
  const chosen=multi?dates.filter(date=>plan.days[date].included):[plan.activeDate];if(!chosen.length){notice('Select at least one date for the combined CSV.',true);return}
  const rows=[];
  for(const date of chosen){
    const dd=plan.days[date],sky=data.days.find(x=>x.date===date);
    const settings=windowSettings(date,dd);
    dd.points.forEach((p,i)=>{
      const q=unproject(sky,p.x,p.y);
      const results=fieldResult(sky,dd,q);
      if(!rows.length)rows.push([...csvFields,...Object.keys(settings),...Object.keys(results)]);
      rows.push([date,sky.utc,'ICRS',i+1,p.id,fmt(q.ra,10),fmt(q.dec,10),sexagesimal(q.ra,true),sexagesimal(q.dec,false),fmt(p.x,10),fmt(p.y,10),fmt(Math.hypot(p.x,p.y),10),dd.duration,dd.repeats,dd.budget,dd.overhead,results.reference_separation_deg<dd.minConstraint-1e-12,insideFootprint(data,q.ra,q.dec),...Object.values(settings),...Object.values(results)]);
    });
  }
  download('pointings-'+(multi?'selected-dates':plan.activeDate)+'.csv',rows.map(r=>r.join(',')).join('\r\n')+'\r\n','text/csv;charset=utf-8');notice('Exported '+(rows.length-1)+' ordered phase centres.');
}
async function copy(text,label){try{await navigator.clipboard.writeText(text);notice(label+' copied.')}catch{const box=element('textarea');box.value=text;box.readOnly=true;el('notice').replaceChildren(document.createTextNode('Select and copy manually: '),box);box.select()}}
function restore(next,msg){
  plan=next;history.replaceState(null,'',location.pathname+location.search);activateDate();persist(true);notice(msg);
}
function bind(){
  for(const n of [5,10,20,30,50,100,200]){const b=element('button',n);b.dataset.flux=n;b.onclick=()=>{plan.filters.flux=n;refresh();persist()};el('presets').append(b)}
  for(const k of layerKeys)el(k).onchange=()=>{plan.filters[k]=el(k).checked;refresh();persist()};
  for(const k of ['flux','freq','mode'])el(k).onchange=()=>{const v=k==='mode'?el(k).value:el(k).value===''?NaN:Number(el(k).value);if(k==='mode'||Number.isFinite(v)&&v>=0)plan.filters[k]=v;refresh();persist()};
  for(const k of ['count','timeCount'])el(k).onchange=()=>changeCount(el(k).valueAsNumber);
  el('pointSelect').onchange=()=>selectPoint(el('pointSelect').value);
  for(const k of ['east','north','ra','dec'])el(k).onchange=applyCoordinates;
  el('lockSeparation').onchange=updateLock;
  el('solarSeparation').oninput=()=>el('solarSeparation').setCustomValidity('');
  el('solarSeparation').onchange=updateLock;
  for(const id of ['windowStart','windowEnd'])el(id).oninput=updateWindow;
  for(const id of ['minConstraint','nearBoundary']){
    el(id).oninput=()=>el(id).setCustomValidity('');
    el(id).onchange=()=>{
      const n=el(id).valueAsNumber;
      if(!(id==='minConstraint'?validSeparation(n):Number.isFinite(n)&&n>=0&&n<=180)){
        windowPanel();el(id).setCustomValidity('Enter a valid nonnegative angle in degrees.');el(id).reportValidity();return;
      }
      dplan()[id]=n;refresh();persist(true);
    };
  }
  el('positionAngle').onchange=()=>{
    const value=el('positionAngle').valueAsNumber;
    if(!Number.isFinite(value)){coordEditor();return}
    const p=active(),d=dplan();
    setRadius(p,d.lockSeparation?d.solarSeparation:Math.hypot(p.x,p.y),((value%360)+360)%360);
    refresh();persist(true);
  };
  el('add').onclick=()=>{if(dplan().points.length<20)dplan().selectedPoint=addPoint(dplan());refresh();persist()};
  el('remove').onclick=()=>{const d=dplan(),i=d.points.indexOf(active());if(d.points.length<=1)return;d.points.splice(i,1);d.selectedPoint=d.points[Math.min(i,d.points.length-1)].id;refresh();persist()};
  el('uniform').onclick=()=>{
    const d=dplan();
    d.points=d.points.map((p,i)=>uniform(p.id,i,d.points.length));
    for(const p of d.points)setRadius(p,d.solarSeparation);
    refresh();persist();
  };
  for(const [k,lo,hi,integer] of [['budget',0,24,false],['repeats',1,1440,true],['duration',0.000001,1440,false],['overhead',0,1440,false]]){
    el(k).onchange=()=>{const v=el(k).valueAsNumber;if(v>=lo&&v<=hi&&(!integer||Number.isInteger(v)))dplan()[k]=v;else notice('Check the value for '+k+'.',true);refresh();persist()};
  }
  el('csv').onclick=()=>exportCSV(false);el('multicsv').onclick=()=>exportCSV(true);
  el('copyCoords').onclick=()=>copy(scene.map(p=>[p.id,sexagesimal(p.ra,true),sexagesimal(p.dec,false)].join('\t')).join('\n'),'ICRS coordinates');
  el('save').onclick=()=>download('meerkat-psp-v6-plan.json',JSON.stringify(planDocument(),null,2)+'\n','application/json');
  el('load').onclick=()=>el('planFile').click();el('planFile').onchange=async()=>{try{const file=el('planFile').files[0];if(!file)return;if(file.size>200000)throw new Error('Plan exceeds 200 kB.');const next=validatePlan(JSON.parse(await file.text()));restore(next,'Imported all seven daily plans.')}catch(e){notice('Import failed. '+e.message,true)}finally{el('planFile').value=''}};
  el('copyLink').onclick=async()=>{
    notice('Preparing plan link…');
    try{
      const fragment=await encodePlan(planDocument());
      await copy(location.origin+location.pathname+location.search+'#plan='+fragment,'Plan link');
    }catch(e){notice('Could not create plan link. '+e.message,true)}
  };
  el('restore').onclick=()=>{if(confirm('Replace all seven daily plans and filters with the V6 defaults?'))restore(defaultPlan(),'Restored the preliminary default plan.')};
  window.addEventListener('pagehide',()=>persist(true));
}
async function start(){
  try{
    [data,first,solar]=await Promise.all([loadScience(),fetch(new URL('./data/first.json',import.meta.url)).then(r=>r.ok?r.json():null).catch(()=>null),fetch(new URL('./data/solar.json',import.meta.url)).then(r=>{
      if(!r.ok)throw new Error('Could not read the Horizons solar ephemeris ('+r.status+').');
      return r.json();
    })]);
    plan=await readPlan();data.sources.forEach((s,i)=>sourceById.set(s.id,i));
    el('planner').hidden=false;
    map=createSkyMap(el('map'),{selectPoint,movePoint,setPspMinute:setObservationMinute,selectSource:id=>{selectedSource=id;hovered=null;refresh()},hoverSource:id=>{hovered=id;inspector()},viewChange:v=>{viewInside=v.insideCoverage;viewportCount=v.visibleCount;coverageText()}});
    bind();activateDate();persist(true);el('loading').hidden=true;
  }catch(e){el('planner').hidden=true;el('loading').hidden=false;set('loading','Planner could not load: '+e.message);console.error(e)}
}
start();
