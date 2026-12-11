// Equal-axis, zenithal equidistant sky offsets, in degrees, centred on the noon Sun.
// The model supplies projected catalogue/ephemeris positions and measured PB contours.
import {project,unproject,separation} from './science.js';
import {sunAt} from './solar-window.js';

const NS = "http://www.w3.org/2000/svg";
const BLUE = "#216499", GREEN = "#19714b", RED = "#b51e3d", ORANGE = "#b75a0b";
const LEFT = 50, TOP = 16, SIDE = 528, SIZE = 600;
const initialView = () => ({x: 0, y: 0, halfWidth: 4});
let nextMap = 0;

function svg(tag, attrs = {}, label) {
    const node = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (label !== undefined) node.textContent = label;
    return node;
}
function html(tag, className, label) {
    const node = document.createElement(tag);
    node.className = className;
    if (label !== undefined) node.textContent = label;
    return node;
}
function line(x1, y1, x2, y2, attrs) {
    return svg("line", {x1,y1,x2,y2,...attrs});
}
function path(points, xPixel, yPixel, closed = false) {
    if (!points?.length) return "";
    return points.map((p,i) => {
        const x = xPixel(p.x ?? p[0]), y = yPixel(p.y ?? p[1]);
        return (i ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2);
    }).join("") + (closed ? "Z" : "");
}
function star(cx, cy, radius) {
    const pts = [];
    for (let i=0; i<10; i++) {
        const angle = (i/5 - 0.5) * Math.PI;
        const r = i%2 ? radius*0.43 : radius;
        pts.push([cx+r*Math.cos(angle),cy+r*Math.sin(angle)]);
    }
    return pts.map(p => p.join(",")).join(" ");
}
function symbol(type, radius, attrs) {
    if (type === "strict") return svg("circle", {r:radius,...attrs});
    if (type === "rfc") return svg("polygon",{points:star(0,0,radius*1.32),...attrs});
    if (type === "slight") return svg("polygon",{points:`0,${-radius*1.24} ${radius*1.12},${radius} ${-radius*1.12},${radius}`,...attrs});
    return svg("polygon",{points:`0,${-radius*1.2} ${radius*1.2},0 0,${radius*1.2} ${-radius*1.2},0`,...attrs});
}
const sourceColors = {strict: GREEN, slight: GREEN, rfc: ORANGE, racs: "#775294"};
function markerRadius(flux) {
    // V5 logarithmic diameter law, converted to SVG user units.
    return Number.isFinite(flux) ? 0.64*Math.max(1.8,Math.min(15,2.8+5.8*Math.log10(Math.max(3,flux)/5))) : 3.2;
}
function byMinute(track, minute) {
    return track.find(p => (p.minute ?? p.local_minutes) === minute);
}
function timeMarker(parent, name) {
    const circle=svg("circle",{"data-psp-marker":name,fill:"none",stroke:RED,
        "stroke-width":2.3,"pointer-events":"none","aria-hidden":"true"});
    parent.append(circle);
    return (sample,px,py)=>{
        // At noon leave the fixed star visible inside the ring.
        const atNoon=sample.minute===720;
        circle.setAttribute("r",name==="main"?(atNoon?13:7.5):(atNoon?9.5:5.5));
        circle.setAttribute("cx",px(sample.x));
        circle.setAttribute("cy",py(sample.y));
    };
}
function sastClock(minute, withSeconds=false) {
    const totalSeconds=Math.round(minute*60);
    const hours=String(Math.floor(totalSeconds/3600)).padStart(2,"0");
    const minutes=String(Math.floor(totalSeconds/60)%60).padStart(2,"0");
    const seconds=String(totalSeconds%60).padStart(2,"0");
    return hours+":"+minutes+(withSeconds?":"+seconds:"");
}

function pspWindow(model) {
    const {day,track,windowStart,windowEnd}=model;
    function endpoint(minute) {
        const sample=sunAt(track,minute);
        return {...sample,...project(day,sample.ra,sample.dec)};
    }
    return [endpoint(windowStart),...track.filter(p=>p.minute>windowStart && p.minute<windowEnd),
        endpoint(windowEnd)];
}

function drawTrack(group, track, windowTrack, xPixel, yPixel, inset) {
    if (!track?.length) return;
    group.append(svg("path",{d:path(track,xPixel,yPixel),fill:"none",stroke:RED,"stroke-width":1.3,"data-track":"full-day"}),
        svg("path",{d:path(windowTrack,xPixel,yPixel),fill:"none",stroke:RED,"stroke-width":3.4,"data-track":"reference-window"}));
    const noon = byMinute(track,720);
    if (noon) {
        const x = xPixel(noon.x), y = yPixel(noon.y);
        group.append(svg("polygon",{points:star(x,y,inset?7.0:10.5),fill:RED,stroke:"white","stroke-width":3,"stroke-linejoin":"round"}),
            svg("polygon",{points:star(x,y,inset?7.0:10.5),fill:RED,stroke:"#790923","stroke-width":1,"data-track":"local-noon"}));
    }
    const start = byMinute(track,1050), end = byMinute(track,1110);
    if (start && end) {
        const dx = xPixel(end.x)-xPixel(start.x), dy = yPixel(end.y)-yPixel(start.y);
        const angle = Math.atan2(dy,dx)*180/Math.PI;
        group.append(svg("path",{d:"M0 0 L-7 -3 L-5.2 0 L-7 3 Z",transform:`translate(${xPixel(end.x)} ${yPixel(end.y)}) rotate(${angle})`,fill:RED}));
    }
}
function contextTrack(host, track, windowTrack, uid) {
    host.replaceChildren();
    if (!track?.length) return;
    const xs = track.map(p=>p.x), ys = track.map(p=>p.y);
    const x0=Math.min(...xs), x1=Math.max(...xs), y0=Math.min(...ys), y1=Math.max(...ys);
    const W=238, H=148, l=16, t=7, w=208, h=105;
    const scale=Math.min(w/Math.max((x1-x0)*1.22,.05),h/Math.max((y1-y0)*1.45,.05));
    const px=x=>l+w/2+(x-(x1+x0)/2)*scale, py=y=>t+h/2-(y-(y1+y0)/2)*scale;
    const chart=svg("svg",{viewBox:`0 0 ${W} ${H}`,role:"img","aria-label":"Full local-day PSP trajectory, east right, north up, with the observing window"});
    const clip=svg("clipPath",{id:uid+"-ctx"});
    clip.append(svg("rect",{x:l,y:t,width:w,height:h}));
    const defs=svg("defs"); defs.append(clip); chart.append(defs);
    const data=svg("g",{"clip-path":`url(#${uid}-ctx)`});
    chart.append(svg("rect",{x:l,y:t,width:w,height:h,fill:"white",stroke:"#bac9ce"}),data);
    data.append(svg("rect",{x:px(-4),y:py(4),width:scale*8,height:scale*8,stroke:"#a9c4d5",fill:"#edf4f7"}));
    drawTrack(data,track,windowTrack,px,py,true);
    const start=windowTrack[0], end=windowTrack.at(-1), noon=byMinute(track,720);
    const forward=end.x>=start.x;
    const labels=[[start,forward?.20:.80,.16],[end,forward?.80:.20,.16]];
    if(start.minute!==720 && end.minute!==720) labels.push([noon,.50,.87]);
    for (const [p,dx,dy] of labels) {
        const x=l+w*dx, y=t+h*dy;
        data.append(line(x,y,px(p.x),py(p.y),{stroke:"#8f3f52","stroke-width":.65}),
            svg("text",{x,y:y+3,class:"sky-inset-label","text-anchor":"middle"},sastClock(p.minute)));
    }
    const tick = niceTick((w/scale)/4);
    const xMin=(x0+x1)/2-w/scale/2, xMax=xMin+w/scale;
    for (let i=Math.ceil((xMin+1e-9)/tick); i*tick<xMax; i++) {
        const x=px(i*tick);
        chart.append(line(x,t+h,x,t+h+3,{stroke:"#8a989c"}),svg("text",{x,y:t+h+14,class:"sky-mini-tick","text-anchor":"middle"},tickLabel(i*tick,tick)));
    }
    chart.append(svg("text",{x:l+w/2,y:H-3,class:"sky-mini-tick","text-anchor":"middle"},"East offset (°) · north up"));
    host.append(chart);
    const move=timeMarker(data,"inset");
    return sample=>move(sample,px,py);
}

function createTimePanel(selectMinute) {
    const panel=html("section","sky-time");
    panel.setAttribute("aria-label","Observation time and ephemerides");
    panel.innerHTML=`
        <div class="sky-time-head">
            <label for="pspTime">Observation time (SAST)</label>
            <div class="sky-time-shortcuts" role="group" aria-label="Select observation time in SAST">
                <button type="button" data-psp-minute="600">10:00</button>
                <button type="button" data-psp-minute="720">12:00</button>
                <button type="button" data-psp-minute="840">14:00</button>
            </div>
        </div>
        <input type="range" id="pspTime" min="0" max="1440" step="5" value="720">
        <div class="sky-time-ticks" aria-hidden="true">
            <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
        </div>
        <div id="pspReadout">
            <strong data-psp-time></strong>
            <div class="sky-time-values">
                <span>PSP RA <b data-psp-value="ra"></b>°</span>
                <span>Dec <b data-psp-value="dec"></b>°</span>
                <span>East <b data-psp-value="east"></b>°</span>
                <span>North <b data-psp-value="north"></b>°</span>
                <span>Separation from noon Sun <b data-psp-value="separation"></b>°</span>
            </div>
            <div class="sky-time-values">
                <span>Sun RA <b data-sun-value="ra"></b>°</span>
                <span>Dec <b data-sun-value="dec"></b>°</span>
                <span>PSP–Sun separation <b data-sun-value="elongation"></b>°</span>
            </div>
        </div>`;
    const slider=panel.querySelector("input");
    const clock=panel.querySelector("[data-psp-time]");
    const values=panel.querySelectorAll("[data-psp-value]");
    const shortcuts=panel.querySelectorAll("[data-psp-minute]");
    slider.oninput=()=>selectMinute(slider.valueAsNumber);
    for(const button of shortcuts) button.onclick=()=>selectMinute(Number(button.dataset.pspMinute));

    function show(date,sample,sun) {
        const minute=sample.minute;
        const local=String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
        const midnight=Date.parse(date+"T00:00:00+02:00");
        const utc=new Date(midnight+minute*60000).toISOString().slice(0,16).replace("T"," ");
        slider.value=minute;
        slider.setAttribute("aria-valuetext",local+" SAST");
        clock.textContent=date+" "+local+" SAST · "+utc+" UTC";
        const coords={ra:sample.ra,dec:sample.dec,east:sample.x,north:sample.y,
            separation:Math.hypot(sample.x,sample.y)}; // Equidistant projection about the noon Sun.
        for(const field of values) field.textContent=coords[field.dataset.pspValue].toFixed(8);
        for(const field of panel.querySelectorAll('[data-sun-value]')) {
            const key=field.dataset.sunValue;
            field.textContent=(key==='elongation'?separation(sample.ra,sample.dec,sun.ra,sun.dec):sun[key]).toFixed(8);
        }
        for(const button of shortcuts) button.setAttribute("aria-pressed",Number(button.dataset.pspMinute)===minute);
    }
    return {panel,show};
}
function niceTick(raw) {
    const base = 10**Math.floor(Math.log10(raw)), mult=raw/base;
    return (mult<1.5?1:mult<3?2:mult<7?5:10)*base;
}
function tickLabel(n, step) {
    const digits=Math.max(0,-Math.floor(Math.log10(step)));
    return Number(n.toFixed(digits)).toString().replace("-","−");
}
function legend(parent) {
    const key=html("div","sky-key");
    key.append(html("h3","sky-subhead","Map key"));
    function item(label,graphic) {
        const row=html("div","sky-key-line"), icon=svg("svg",{viewBox:"0 0 28 15","aria-hidden":"true"});
        icon.append(graphic);
        const text=html("span","",label);
        row.append(icon,text); key.append(row);
        return text;
    }
    item("Solar disk",svg("circle",{cx:14,cy:7.5,r:4.6,fill:"#202424"}));
    const limitLabel=item("",line(2,7,26,7,{stroke:RED,"stroke-dasharray":"4 3","stroke-width":1.5}));
    item("Noon Sun (origin)",svg("path",{d:"M9 7.5H19 M14 2.5V12.5",stroke:"#899397","stroke-width":1.4}));
    item("Phase centre",svg("path",{d:"M8 7.5H20 M14 1.5V13.5",stroke:BLUE,"stroke-width":1.8}));
    item("Below limit in window",svg("path",{d:"M8 7.5H20 M14 1.5V13.5",stroke:RED,"stroke-width":2}));
    item("Near window limit",svg("path",{d:"M8 7.5H20 M14 1.5V13.5",stroke:"#a0650c","stroke-width":2}));
    item("Below limit now",svg("circle",{cx:14,cy:7.5,r:5,fill:"none",stroke:RED,"stroke-dasharray":"2 2","stroke-width":1.4}));
    item("856 MHz · half power",line(2,7,26,7,{stroke:BLUE,"stroke-width":1.5}));
    item("1712 MHz · half power",line(2,7,26,7,{stroke:BLUE,"stroke-width":1.5,"stroke-dasharray":"3 2"}));
    item("Sparse VLASS Epoch 2 cell",svg("path",{d:"M5 7L10 2 M6 12L16 2 M12 12L22 2 M18 12L23 7",stroke:"#809499","stroke-width":1}));
    item("00:00–24:00 SAST",line(2,7,26,7,{stroke:RED,"stroke-width":1.3}));
    const windowLabel=item("",line(2,7,26,7,{stroke:RED,"stroke-width":3.4}));
    item("PSP at 12:00 SAST",svg("polygon",{points:star(14,7.5,6),fill:RED,stroke:"#790923","stroke-width":.8}));
    item("PSP at selected time",svg("circle",{cx:14,cy:7.5,r:5.3,fill:"none",stroke:RED,"stroke-width":2}));
    const flux=html("div","sky-flux-key");
    flux.append(html("h3","sky-subhead","Intrinsic brightness"));
    const sizes=svg("svg",{viewBox:"0 0 230 47",role:"img","aria-label":"Marker sizes for 5, 10, 30, 100 and 300 mJy"});
    for (const [i,value] of [5,10,30,100,300].entries()) {
        const x=17+i*48;
        sizes.append(svg("circle",{cx:x,cy:14,r:markerRadius(value),fill:GREEN}),
            svg("text",{x,y:39,class:"sky-mini-tick","text-anchor":"middle"},value));
    }
    flux.append(sizes,html("p","sky-note","mJy or mJy/beam · underline = unknown"));
    parent.append(key,flux);
    return {limitLabel,windowLabel};
}

export function createSkyMap(host, callbacks = {}) {
    const uid="skymap-"+(++nextMap);
    host.replaceChildren();
    host.classList.add("sky-host");
    const toolbar=html("div","sky-toolbar");
    toolbar.setAttribute("aria-label","Map view controls");
    const actions=[
        ["zoom-in","+","Zoom in"],["zoom-out","−","Zoom out"],
        ["reset","Reset view","Reset map view"],["zoom-to","Centre on pointing","Zoom to selected pointing"]
    ];
    for (const [action,label,title] of actions) {
        const button=html("button","sky-tool",label);
        button.type="button"; button.dataset.mapAction=action; button.title=title; button.setAttribute("aria-label",title);
        toolbar.append(button);
    }
    const gestureHint=html("span","sky-gesture-hint","Drag a + to move a pointing. Drag the sky to pan.");
    toolbar.append(gestureHint);
    const canvas=html("div","sky-layout"), column=html("div","sky-plot-column");
    const chart=svg("svg",{viewBox:`0 0 ${SIZE} ${SIZE-5}`,class:"sky-main",tabindex:0,role:"group","aria-label":"Interactive solar-centred pointing map. Drag the sky or use arrow keys to pan. Use plus and minus to zoom."});
    const defs=svg("defs"), clip=svg("clipPath",{id:uid+"-field"});
    const hatch=svg("pattern",{id:uid+"-hatch",width:7,height:7,patternUnits:"userSpaceOnUse"});
    hatch.append(svg("path",{d:"M-2 2L2 -2 M0 7L7 0 M5 9L9 5",stroke:"#a2b1b4","stroke-width":.7,opacity:.56}));
    clip.append(svg("rect",{x:LEFT,y:TOP,width:SIDE,height:SIDE}));
    defs.append(clip,hatch); chart.append(defs);
    const grid=svg("g",{class:"sky-grid","pointer-events":"none"});
    const sky=svg("g",{"clip-path":`url(#${uid}-field)`});
    const footprints=svg("g",{"pointer-events":"none"});
    const beams=svg("g",{"pointer-events":"none","data-map-layer":"beams"});
    const sources=svg("g",{"data-map-layer":"sources"});
    const trajectory=svg("g",{"pointer-events":"none"});
    const centres=svg("g",{"data-map-layer":"pointings"});
    const sunDisk=svg("path",{fill:"#171e21","data-map-feature":"sun","pointer-events":"none"});
    const avoidance=svg("path",{fill:"none",stroke:RED,"stroke-width":1.25,"stroke-dasharray":"5 4",
        "data-map-feature":"avoidance","pointer-events":"none"});
    const origin=svg("path",{d:"M-5 0H5 M0 -5V5",fill:"none",stroke:"#9aa3a6","stroke-width":1.3,
        "data-map-feature":"noon-origin","pointer-events":"none"});
    sky.append(footprints,avoidance,beams,sources,sunDisk,origin,trajectory);
    const moveMainMarker=timeMarker(sky,"main");
    sky.append(centres);
    const border=svg("rect",{x:LEFT,y:TOP,width:SIDE,height:SIDE,fill:"none",stroke:"#aab8bc","pointer-events":"none"});
    chart.append(grid,sky,border);
    const warning=html("p","sky-warning");
    warning.setAttribute("role","status"); warning.hidden=true;
    const readout=html("div","sky-selection");
    readout.hidden=true;
    const sourceName=html("strong",""), detailsLink=html("button","","Source details ↓");
    detailsLink.type="button"; detailsLink.setAttribute("aria-controls","inspector");
    detailsLink.onclick=()=>document.getElementById("inspector")?.scrollIntoView({block:"center"});
    readout.append(sourceName);
    if (document.getElementById("inspector")) readout.append(detailsLink);
    column.append(chart,warning,readout);
    const rail=html("div","sky-rail"), context=html("div","sky-context");
    const inset=html("div","sky-inset");
    context.append(html("h3","sky-subhead","Full-day PSP track"),inset,
        html("p","sky-note","Local time (SAST). Pale blue marks the original map field. The arrow follows the orbit."));
    rail.append(context);
    const {limitLabel,windowLabel}=legend(rail);
    canvas.append(column,rail);
    const timePanel=createTimePanel(minute=>{
        model.pspMinute=minute;
        updateTimeLayers();
        updateCurrentSignals();
        callbacks.setPspMinute?.(minute);
    });
    host.append(toolbar,timePanel.panel,canvas);
    let model=null, view=initialView(), backdropKey="", coverageKey="", inside=true, drag=null, hover=null;
    let moveInsetMarker, displayedSample=null, windowTrack=[], solarKey="";
    let pending=null, frame=0;
    const icons=new Map();
    const scale=()=>SIDE/(view.halfWidth*2);
    const sx=x=>LEFT+SIDE/2+(x-view.x)*scale();
    const sy=y=>TOP+SIDE/2-(y-view.y)*scale();
    const bounds=(x,y)=>x>=LEFT && x<=LEFT+SIDE && y>=TOP && y<=TOP+SIDE;
    const degrees=p=>({x:view.x+(p.x-LEFT-SIDE/2)/scale(),y:view.y-(p.y-TOP-SIDE/2)/scale()});
    function drawSolarDiskAndLimit(sun) {
        const key=[model.date,sun.minute,model.minConstraint,view.x,view.y,view.halfWidth].join("/");
        if (key===solarKey) return;
        solarKey=key;
        const center=project(model.day,sun.ra,sun.dec);
        const solarFrame={sun};
        for(const [node,radius] of [[sunDisk,sun.radius],[avoidance,model.minConstraint]]) {
            const ring=[];
            // Constant great-circle distance about the instantaneous Sun, then
            // project each direction into the fixed noon frame for display.
            const count=Math.min(720,Math.max(100,Math.ceil(Math.PI*Math.sqrt(radius*scale()/0.25))));
            for(let i=0;i<count;i++) {
                const pa=i*2*Math.PI/count;
                const direction=unproject(solarFrame,radius*Math.sin(pa),radius*Math.cos(pa));
                ring.push(project(model.day,direction.ra,direction.dec));
            }
            node.setAttribute("d",path(ring,sx,sy,true));
            node.dataset.x=center.x; node.dataset.y=center.y; node.dataset.radius=radius;
        }
    }
    function updateTimeLayers() {
        const sample=byMinute(model.track,model.pspMinute??720);
        if (!sample) return;
        const sun=byMinute(model.sunTrack,sample.minute);
        drawSolarDiskAndLimit(sun);
        moveMainMarker(sample,sx,sy);
        if (sample!==displayedSample) {
            moveInsetMarker?.(sample);
            timePanel.show(model.date,sample,sun);
            displayedSample=sample;
        }
    }
    function position(event) {
        const p=chart.createSVGPoint();
        p.x=event.clientX; p.y=event.clientY;
        return p.matrixTransform(chart.getScreenCTM().inverse());
    }
    function makeBackdrop() {
        grid.replaceChildren(); footprints.replaceChildren(); trajectory.replaceChildren();
        grid.append(svg("rect",{x:LEFT,y:TOP,width:SIDE,height:SIDE,fill:"#fdfefd"}));
        const step=niceTick(view.halfWidth/3.8);
        const tickStyle={stroke:"#c4d0d0","stroke-width":.8,"stroke-dasharray":"1.8 3.4"};
        for (let i=Math.ceil((view.x-view.halfWidth-1e-9)/step);i*step<=view.x+view.halfWidth+1e-9;i++) {
            const x=sx(i*step);
            grid.append(line(x,TOP,x,TOP+SIDE,tickStyle),svg("text",{x,y:TOP+SIDE+17,class:"sky-axis-tick","text-anchor":"middle"},tickLabel(i*step,step)));
        }
        for (let i=Math.ceil((view.y-view.halfWidth-1e-9)/step);i*step<=view.y+view.halfWidth+1e-9;i++) {
            const y=sy(i*step);
            grid.append(line(LEFT,y,LEFT+SIDE,y,tickStyle),svg("text",{x:LEFT-8,y:y+4,class:"sky-axis-tick","text-anchor":"end"},tickLabel(i*step,step)));
        }
        grid.append(svg("text",{x:LEFT+SIDE/2,y:TOP+SIDE+39,class:"sky-axis-name","text-anchor":"middle"},"East offset (°) · increasing RA →"),
            svg("text",{transform:`translate(15 ${TOP+SIDE/2}) rotate(-90)`,class:"sky-axis-name","text-anchor":"middle"},"North offset (°) · increasing Dec →"));
        for (const poly of model.sparse ?? []) {
            const vertices=poly.polygon ?? poly.vertices ?? poly;
            if (!Array.isArray(vertices)) continue;
            footprints.append(svg("path",{d:path(vertices,sx,sy,true),fill:`url(#${uid}-hatch)`,stroke:"#b6c1c3","stroke-width":.6}));
        }
        origin.setAttribute("transform",`translate(${sx(0)} ${sy(0)})`);
        Object.assign(origin.dataset,{cx:sx(0),cy:sy(0),scale:scale()});
        drawTrack(trajectory,model.track,windowTrack,sx,sy,false);
        if (model.track?.length && !model.track.some(p=>bounds(sx(p.x),sy(p.y)))) {
            // A continuous path can cross between adjacent ephemeris samples.
            const segments=trajectory.querySelector('[data-track="full-day"]');
            const box=segments.getBBox();
            if (box.x+box.width<LEFT || box.x>LEFT+SIDE || box.y+box.height<TOP || box.y>TOP+SIDE) {
                trajectory.append(svg("text",{x:LEFT+8,y:TOP+SIDE-9,class:"sky-inset-label"},"PSP outside this view"));
            }
        }
    }
    function sourceIcons() {
        const live=new Set(), xf=scale();
        for (const src of model.sources ?? []) {
            if (Math.abs(src.x-view.x)>view.halfWidth || Math.abs(src.y-view.y)>view.halfWidth) continue;
            const id=String(src.id), isSelected=id===String(model.selectedSource);
            live.add(id);
            let entry=icons.get(id);
            if (!entry) {
                const group=svg("g",{"data-source-id":id,class:"sky-source",role:"button",tabindex:-1,"aria-label":"Source "+id});
                sources.append(group);
                entry={group}; icons.set(id,entry);
            }
            const style=[src.type,src.category,src.brightness,isSelected].join("/");
            if (entry.style!==style) {
                entry.group.replaceChildren();
                const radius=markerRadius(src.brightness), color=sourceColors[src.type] ?? "#455967";
                if (isSelected) entry.group.append(svg("circle",{r:Math.max(8,radius*1.5+2),stroke:"#1a3642",fill:"none","stroke-dasharray":"2 2","stroke-width":1.2}));
                // A transparent hit target keeps faint/small sources usable at high DPI.
                entry.group.append(svg("title",{},id+" · Category "+src.category),
                    svg("circle",{r:Math.max(4.7,radius*1.2),fill:"transparent"}),
                    symbol(src.type,radius,{fill:src.category==="A"?color:"none",stroke:color,"stroke-width":1.15,"stroke-linejoin":"round"}));
                if (!Number.isFinite(src.brightness)) entry.group.append(line(-radius,radius*1.65,radius,radius*1.65,{stroke:color,"stroke-width":1.3}));
                entry.style=style;
            }
            if (entry.scale!==xf || entry.cx!==view.x || entry.cy!==view.y || entry.x!==src.x || entry.y!==src.y) {
                entry.group.setAttribute("transform",`translate(${sx(src.x)} ${sy(src.y)})`);
                Object.assign(entry,{scale:xf,cx:view.x,cy:view.y,x:src.x,y:src.y});
            }
        }
        for (const [id,entry] of icons) if (!live.has(id)) {entry.group.remove(); icons.delete(id);}
        return live.size;
    }
    function drawPoints() {
        const beamFragment=document.createDocumentFragment(), pointFragment=document.createDocumentFragment();
        // Keep the selected centre reachable when two edited pointings overlap.
        const all=model.points ?? [];
        const selectedPoint=all.find(p=>String(p.id)===String(model.selectedPoint));
        const ordered=selectedPoint ? [...all.filter(p=>p!==selectedPoint),selectedPoint] : all;
        for (const p of ordered) {
            const id=String(p.id), selected=id===String(model.selectedPoint);
            const check=p.windowCheck;
            const unsafe=check.status==="Below constraint";
            const color=unsafe?RED:check.status==="Near boundary"?"#a0650c":BLUE;
            for (const f of [856,1712]) {
                if (!p.contours?.[f]?.length) continue;
                beamFragment.append(svg("path",{d:path(p.contours[f],sx,sy,true),fill:"none",stroke:BLUE,"stroke-width":selected?1.8:1.08,"stroke-dasharray":f===1712?"4 2.5":"none",opacity:selected?1:.83,"data-contour":id+"-"+f}));
            }
            const x=sx(p.x), y=sy(p.y);
            const summary=`${id} · ${check.status} · window minimum ${check.min.toFixed(5)}° at ${sastClock(check.minMinute,true)} SAST`;
            const group=svg("g",{transform:`translate(${x} ${y})`,class:"sky-centre","data-point-id":id,
                "data-window-check":check.status,tabindex:bounds(x,y)?0:-1,role:"button","aria-label":summary});
            group.append(svg("title",{},summary),
                svg("circle",{r:14,fill:"none",stroke:RED,"stroke-width":1.4,"stroke-dasharray":"3 2","data-current-alert":""}));
            group.append(svg("circle",{r:11,fill:selected?(unsafe?"#ffe4e6":"#e2f0fb"):"transparent","fill-opacity":selected?.94:0,stroke:selected?color:"none","stroke-width":1.4}));
            group.append(svg("path",{d:"M-6 0H6 M0 -6V6",stroke:"white","stroke-width":4}),
                svg("path",{d:"M-6 0H6 M0 -6V6",stroke:color,"stroke-width":2}));
            group.append(svg("text",{x:9,y:-7,fill:color,class:"sky-point-label"},unsafe?id+" !":id));
            pointFragment.append(group);
        }
        beams.replaceChildren(beamFragment); centres.replaceChildren(pointFragment);
        updateCurrentSignals();
    }
    function updateCurrentSignals(){
        const sun=byMinute(model.sunTrack,model.pspMinute);
        for(const marker of centres.children){
            const point=model.points.find(p=>String(p.id)===marker.dataset.pointId);
            const current=separation(sun.ra,sun.dec,point.ra,point.dec);
            const below=current<model.minConstraint-1e-12;
            marker.dataset.unsafe=below;
            marker.querySelector('[data-current-alert]').setAttribute("visibility",below?"visible":"hidden");
            marker.querySelector('title').textContent=marker.getAttribute("aria-label")+
                ` · current ${current.toFixed(5)}°`+(below?" (below limit)":"");
        }
    }
    function render(next) {
        if (next) {
            const changedDate=model?.date!==next.date;
            const changedWindow=changedDate || model?.windowStart!==next.windowStart || model?.windowEnd!==next.windowEnd;
            model=next;
            if (changedDate) view=initialView();
            if (changedWindow) {
                windowTrack=pspWindow(model);
                moveInsetMarker=contextTrack(inset,model.track,windowTrack,uid);
                windowLabel.textContent=sastClock(model.windowStart)+"–"+sastClock(model.windowEnd)+" SAST";
                displayedSample=null;
                backdropKey="";
            }
            limitLabel.textContent=model.minConstraint+"° avoidance";
        }
        if (!model) return;
        const key=[model.date,view.x,view.y,view.halfWidth].join("/");
        if (key!==backdropKey) {makeBackdrop(); backdropKey=key;}
        updateTimeLayers();
        drawPoints();
        const visibleCount=sourceIcons();
        const pick=model.sources?.find(src=>src.id===model.selectedSource);
        readout.hidden=!pick;
        if (pick) sourceName.textContent=pick.id+" · Category "+pick.category;
        if (key!==coverageKey) {
            inside=true;
            // Sample the perimeter and interior of the displayed window across the daily field union.
            for (let i=-4;i<=4 && inside;i++) for (let j=-4;j<=4 && inside;j++) {
                const x=view.x+i*view.halfWidth/4, y=view.y+j*view.halfWidth/4;
                inside=typeof model.coverage==="function"?model.coverage(x,y):Math.abs(x)<=4 && Math.abs(y)<=4;
            }
            coverageKey=key;
        }
        warning.hidden=inside;
        if (!inside) warning.textContent="This view extends beyond the cached catalogue footprint. Source counts there are incomplete.";
        callbacks.viewChange?.({...view,insideCoverage:inside,visibleCount});
    }
    function zoom(factor, anchor={x:view.x,y:view.y}) {
        if (!Number.isFinite(factor) || factor<=0) return;
        const halfWidth=Math.min(30,Math.max(.12,view.halfWidth/factor)), ratio=halfWidth/view.halfWidth;
        view={x:anchor.x+(view.x-anchor.x)*ratio,y:anchor.y+(view.y-anchor.y)*ratio,halfWidth};
        render();
    }
    function pan(dx,dy) {
        view={...view,x:view.x+dx,y:view.y+dy}; render();
    }
    function resetView() {view=initialView(); render();}
    function zoomToPoint() {
        const p=model?.points?.find(v=>String(v.id)===String(model.selectedPoint));
        if (p) {view={x:p.x,y:p.y,halfWidth:1.25}; render();}
    }
    const actionFns={"zoom-in":()=>zoom(1.5),"zoom-out":()=>zoom(1/1.5),reset:resetView,"zoom-to":zoomToPoint};
    toolbar.addEventListener("click",e=>actionFns[e.target.closest("[data-map-action]")?.dataset.mapAction]?.());
    chart.addEventListener("wheel",e=>{
        if (!model) return;
        const at=position(e);
        if (!bounds(at.x,at.y)) return;
        e.preventDefault();
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?500:1);
        zoom(Math.exp(-Math.max(-160,Math.min(160,delta))*.0022),degrees(at));
    },{passive:false});
    chart.addEventListener("keydown",e=>{
        if (!model) return;
        const centre=e.target.closest("[data-point-id]");
        if (centre && (e.key==="Enter" || e.key===" ")) {
            e.preventDefault(); callbacks.selectPoint?.(centre.dataset.pointId); return;
        }
        const delta=view.halfWidth*.25;
        const actions={ArrowRight:()=>pan(delta,0),ArrowLeft:()=>pan(-delta,0),ArrowUp:()=>pan(0,delta),ArrowDown:()=>pan(0,-delta),"+":()=>zoom(1.5),"=":()=>zoom(1.5),"-":()=>zoom(1/1.5),Home:resetView};
        if (Object.hasOwn(actions,e.key)) {e.preventDefault(); actions[e.key]();}
    });
    function hovered(id) {
        if (id!==hover) {hover=id; callbacks.hoverSource?.(id);}
    }
    chart.addEventListener("pointerdown",e=>{
        if (!model || drag || !e.isPrimary || e.button!==0) return;
        const at=position(e);
        if (!bounds(at.x,at.y)) return;
        const point=e.target.closest("[data-point-id]")?.dataset.pointId;
        const source=e.target.closest("[data-source-id]")?.dataset.sourceId;
        const centre=point ? model.points.find(p=>String(p.id)===point) : null;
        drag={id:e.pointerId,point,source,centre:centre?{x:centre.x,y:centre.y}:null,start:at,view:{...view},moved:false};
        chart.setPointerCapture(e.pointerId);
        chart.classList.add("sky-grabbing");
        if (point) callbacks.selectPoint?.(point);
        e.preventDefault();
    });
    function applyDrag(at, finished) {
        if (!drag) return;
        const {point,start,centre}=drag;
        if (point && centre) {
            const x=centre.x+(at.x-start.x)*2*drag.view.halfWidth/SIDE;
            const y=centre.y-(at.y-start.y)*2*drag.view.halfWidth/SIDE;
            callbacks.movePoint?.(point,x,y,finished);
        } else {
            view={...drag.view,x:drag.view.x-(at.x-start.x)/scale(),y:drag.view.y+(at.y-start.y)/scale()};
            render();
        }
    }
    chart.addEventListener("pointermove",e=>{
        if (!drag) {
            hovered(e.target.closest("[data-source-id]")?.dataset.sourceId ?? null);
            return;
        }
        if (e.pointerId!==drag.id) return;
        const at=position(e);
        if (!drag.moved && Math.hypot(at.x-drag.start.x,at.y-drag.start.y)<2) return;
        drag.moved=true; pending=at;
        if (!frame) frame=requestAnimationFrame(()=>{frame=0; if (pending) applyDrag(pending,false); pending=null;});
    });
    function finishDrag(e, cancelled) {
        if (!drag || e.pointerId!==drag.id) return;
        cancelAnimationFrame(frame); frame=0; pending=null;
        if (drag.moved && !cancelled) applyDrag(position(e),true);
        else if (!drag.moved && !cancelled && drag.source) callbacks.selectSource?.(drag.source);
        drag=null; chart.classList.remove("sky-grabbing");
        if (chart.hasPointerCapture(e.pointerId)) chart.releasePointerCapture(e.pointerId);
    }
    chart.addEventListener("pointerup",e=>finishDrag(e,false));
    chart.addEventListener("pointercancel",e=>finishDrag(e,true));
    chart.addEventListener("pointerleave",()=>{if (!drag) hovered(null);});
    return {render,zoom,pan,resetView,zoomToPoint,getView:()=>({...view})};
}
