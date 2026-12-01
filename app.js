"use strict";

const $=id=>document.getElementById(id);
const source=$("source"), output=$("output");
const inputCtx=source.getContext("2d",{willReadFrequently:true});
const outputCtx=output.getContext("2d");
const sliderDefs=[
  ["zoom","画幅缩放",25,300,100],["brightness","亮度",25,200,100],
  ["contrast","对比度",25,200,100],["shadow","暗部曲线",25,200,100],
  ["saturation","饱和度",0,200,100],["vibrance","自然饱和度",0,200,100],
];
function setAdjustment(id, value) {
  const range = $(id);
  range.value = value;
  $(id + "Value").value = range.value;
}
for (const [id, name, min, max, initial] of sliderDefs) {
  const row = $("adjustmentTemplate").content.cloneNode(true);
  const label = row.querySelector("label");
  const range = row.querySelector("input[type=range]");
  const number = row.querySelector("input[type=number]");
  const [low, high] = row.querySelectorAll(".adjustment-limits span");
  label.htmlFor = id;
  label.textContent = name;
  if (id === "zoom") {
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "linkbtn adjustment-reset";
    reset.textContent = "重置";
    reset.setAttribute("aria-label", "重置画幅缩放");
    reset.onclick = () => { setAdjustment(id, initial); schedule(); };
    label.after(reset);
  }
  low.textContent = min + "%";
  high.textContent = max + "%";
  Object.assign(range, {id, min, max, value:initial});
  Object.assign(number, {id:id + "Value", min, max, value:initial});
  number.setAttribute("aria-label", name + "百分比");
  range.oninput = () => { number.value = range.value; schedule(); };
  range.ondblclick = () => { setAdjustment(id, initial); schedule(); };
  number.oninput = () => {
    if (Number.isFinite(number.valueAsNumber) && number.validity.valid) {
      range.value = number.value;
      schedule();
    }
  };
  number.onblur = () => {
    const previous = range.value;
    setAdjustment(id, Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : previous);
    if (range.value !== previous) schedule();
  };
  number.onkeydown = event => { if (event.key === "Enter") number.blur(); };
  $("sliders").append(row);
}
for(const p of EINK.profiles) $("profile").add(new Option(p.name,String(p.id)));
$("profile").add(new Option("自定义尺寸与色板","0"));
$("profile").value="5";
$("mode").add(new Option("柔和色域映射","soft"),$("mode").options[2]);
const commonSizes=["128x80","152x152","168x168","200x200","250x122","264x176","296x128","296x152","296x160","296x168","360x240","400x168","400x300","480x280","512x368","528x792","552x768","600x448","640x400","800x480","800x600","880x528","960x680","1304x984","1872x1404"];
for (const size of commonSizes) $("sizePreset").add(new Option(size.replace("x"," × "),size));
const inkNames=["黑","白","黄","红","绿","蓝"];
for(const id of ["passA","passB"]) inkNames.forEach((name,i)=>$(id).add(new Option(i+" · "+name,i)));
$("passB").value="1";

let image=landscapeSample(), filename="Alpine Lake · 示例图";
let customPalette=["#000000","#ffffff","#dc0000"];
let panX=0,panY=0, revision=0, timer=0, worker=null, result=null;
let screenAngle = Number($("screenOrientation").value);
let port=null, sending=null, portBusy=false, importing=0;
const workerSource=[floydSteinbergUniform,convertDitherV001,convertDitherV002,spatialMixPlanner,blueNoiseRanks,
  riemersmaDither,graphicRegions,mapPanelLightness,convertImage].map(fn=>fn.toString()).join("\n")+
";onmessage=e=>{try{const r=convertImage(e.data);postMessage(r,[r.idx.buffer,r.rgba.buffer])}catch(e){postMessage({error:e.message})}}";
const workerURL=URL.createObjectURL(new Blob([workerSource],{type:"text/javascript"}));
const serialAvailable=Boolean(navigator.serial && window.isSecureContext);
if (!serialAvailable) $("serialState").textContent="图片可正常导出。串口发送需在支持 Web Serial 的桌面浏览器中以 HTTPS 或本机地址打开。";

function profile() {
  const id=Number($("profile").value);
  if (id) return EINK.profiles.find(p=>p.id===id);
  const w=$("width").valueAsNumber,h=$("height").valueAsNumber;
  if (![w,h].every(v=>Number.isInteger(v)&&v>=16&&v<=2000)) throw Error("自定义宽高须为 16–2000 的整数");
  const p={id,w,h,colors:customPalette,scan:$("scan").value,packing:$("packing").value,
    flipX:$("flipX").checked,flipY:$("flipY").checked,negative:$("negative").checked};
  p.bytes=EINK.customLayout(p).bytes;
  return p;
}
function hexRgb(color) { return [1,3,5].map(i=>parseInt(color.slice(i,i+2),16)); }
function toHex(rgb) { return "#"+rgb.map(n=>Math.round(n).toString(16).padStart(2,"0")).join(""); }
const panelSettings = new Map();
for (const id of [4,5]) {
  let data={};
  try {
    const saved=JSON.parse(localStorage.getItem("eink-panel-v1-"+id));
    if (saved) data={toneMap:saved.toneMap===true, calibration:saved.calibration && readPanelCalibration(saved.calibration,id)};
  } catch { /* A blocked store or an invalid profile uses the shared reference. */ }
  panelSettings.set(id,data);
}
function savePanel(id, changes) {
  const data={...panelSettings.get(id),...changes};
  panelSettings.set(id,data);
  try { localStorage.setItem("eink-panel-v1-"+id,JSON.stringify(data)); }
  catch { $("calMessage").textContent="本次设置已生效。浏览器存储不可用，关闭页面后需重新设置。"; }
  schedule();
}
$("toneMap").onchange=()=>savePanel(profile().id,{toneMap:$("toneMap").checked});
$("exportCalibration").onclick=()=>{
  const id=profile().id;
  const record={version:1,profileId:id,...(panelSettings.get(id).calibration || E6Measurement)};
  const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:"application/json"}));
  const link=document.createElement("a"); link.href=url; link.download="E6-"+id+"-calibration.json";
  link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
};
$("importCalibration").onclick=()=>$("calFile").click();
let calibrationRevision=0;
$("calFile").onchange=async event=>{
  const file=event.target.files[0], id=profile().id, ticket=++calibrationRevision;
  event.target.value="";
  if (!file) return;
  try {
    if (file.size>65536) throw Error("标定文件超过 64 KB。");
    const cal=readPanelCalibration(JSON.parse(await file.text()),id);
    if (ticket!==calibrationRevision) return;
    $("calMessage").textContent="已载入本屏标定。";
    savePanel(id,{calibration:cal});
  } catch(e) { if (ticket===calibrationRevision) $("calMessage").textContent="导入失败："+e.message; }
};
$("clearCalibration").onclick=()=>{
  calibrationRevision++; $("calMessage").textContent="已恢复共享参考。";
  savePanel(profile().id,{calibration:null,toneMap:false});
};
function approx(a,b,calibration=E6Measurement) {
  const state=[...calibration.states,...EINK.extended].find(p=>p[0]===a && p[1]===b);
  if (state) return state[2];
  const ink=EINK.profiles[4].colors;
  const first=hexRgb(ink[a]),second=hexRgb(ink[b]);
  return toHex(first.map((n,k)=>(n+second[k])/2));
}
function settings(p) {
  const e6=p.id===4 || p.id===5;
  const mode=e6 ? $("mode").value : "base";
  const diagnostic=["chart","black","solid"].includes(mode);
  let pairs=null;
  if(mode==="extended" || mode==="soft") pairs=EINK.extended;
  const panel=panelSettings.get(p.id);
  const calibration=panel?.calibration || E6Measurement;
  if(mode==="measured") pairs=calibration.states;
  if(mode==="chart") pairs=Array.from({length:36},(_,i)=>[Math.floor(i/6),i%6]);
  if(mode==="black") pairs=[[0,0],[4,0]];
  if(mode==="solid") pairs=[[Number($("passA").value),Number($("passB").value)]];
  const palette=pairs ? pairs.map(([a,b,color])=>color || approx(a,b,calibration)) : p.colors;
  const orientation = screenAngle;
  const view = orientation % 180 === 0 ? {w:p.w, h:p.h} : {w:p.h, h:p.w};
  return {e6,mode,diagnostic,pairs,palette,orientation,view,calibration};
}
function setButtons() {
  const busy=Boolean(sending) || portBusy;
  $("connect").disabled=busy || !serialAvailable;
  $("send").disabled=busy || !result?.p.id || !serialAvailable;
  $("send").textContent=port ? "发送到设备" : "连接并发送";
  $("connect").classList.toggle("connected",Boolean(port));
  $("portLabel").textContent=port ? "断开设备" : "连接设备";
  $("download").disabled=!result;
  $("cancel").hidden=!sending;
}
function showPalette(colors,custom) {
  const signature=(custom?"custom:":"preset:")+colors.join(",");
  if($("palette").dataset.signature===signature) return;
  $("palette").dataset.signature=signature;
  $("palette").replaceChildren();
  colors.forEach((hex,i)=>{
    let el;
    if(custom) {
      el=document.createElement("input"); el.type="color"; el.value=hex;
      el.setAttribute("aria-label","色板索引 "+i);
      el.onchange=()=>{customPalette[i]=el.value; schedule();};
    } else {
      el=document.createElement("canvas"); el.width=24; el.height=24; el.className="swatch";
      const ctx=el.getContext("2d"); ctx.fillStyle=hex; ctx.fillRect(0,0,24,24);
    }
    el.title=i+" · "+hex; $("palette").append(el);
  });
}
function sync(p,s) {
  if(!p.id) $("sizePreset").value=p.w+"x"+p.h;
  $("addColor").disabled=customPalette.length>=7;$("removeColor").disabled=customPalette.length<=2;
  $("mode").hidden=$("modeLabel").hidden=!s.e6;
  $("panelCalibration").hidden=s.mode!=="measured";
  if (s.mode==="measured") {
    const panel=panelSettings.get(p.id);
    $("toneMap").checked=Boolean(panel.toneMap);
    $("clearCalibration").disabled=!panel.calibration && !panel.toneMap;
    $("calSource").textContent=panel.calibration ? "使用此屏型在本浏览器导入的标定。" : "使用内置共享参考。可导出模板，填入本屏实测数据后导入。";
  }
  $("pairInputs").hidden=s.mode!=="solid";
  $("reverseLabel").hidden=!s.pairs;
  $("resolution").textContent=s.view.w+" × "+s.view.h;
  $("byteSize").textContent=p.bytes.toLocaleString()+" B";
  $("paletteCount").textContent=s.palette.length+(s.pairs ? " 个驱动状态" : " 色");
  showPalette(s.palette,!p.id);
  $("method").disabled=s.diagnostic;
  const selectedMethod=$("method").selectedOptions[0];
  const note=$("methodNote");
  const description="版本说明 · "+selectedMethod.dataset.note;
  if(note.textContent!==description) note.textContent=description;
  note.hidden=s.diagnostic;
  $("diffusion").hidden=s.diagnostic || !$("diffusionMethods").contains(selectedMethod);
  const spatial=$("spatialMethods").contains(selectedMethod);
  $("ordered").hidden=s.diagnostic || (!spatial && !$("orderedMethods").contains(selectedMethod));
  $("mixControls").hidden=s.diagnostic || !spatial;
  $("pattern").parentElement.hidden=selectedMethod.value==="blue-noise-v0.0.3";
  $("cellLabel").textContent=selectedMethod.value==="blue-noise-v0.0.3" ? "配比网格边长" : "周期";
  $("serpentine").parentElement.hidden=["riemersma-v0.0.3","floyd-uniform-v0.0.5"].includes(selectedMethod.value);
  $("lumaOptions").hidden=s.diagnostic || s.mode==="measured" || $("method").value!=="luma";
  $("filename").textContent=filename;
  $("sourceInfo").textContent=image.width+" × "+image.height+" px";
}
function imagePlacement(w,h,zoom) {
  const angle=Number($("rotation").value), swap=angle%180!==0;
  const iw=swap ? image.height : image.width, ih=swap ? image.width : image.height;
  const fit=$("fit").value;
  const factor=(fit==="cover" ? Math.max : Math.min)(w/iw,h/ih);
  const sx=(fit==="stretch" ? w/iw : factor)*zoom/100;
  const sy=(fit==="stretch" ? h/ih : factor)*zoom/100;
  return {angle,sx,sy,width:iw*sx,height:ih*sy};
}
function compose({w,h}) {
  source.width=w;source.height=h;
  inputCtx.fillStyle="#ffffff"; inputCtx.fillRect(0,0,w,h);
  const placement=imagePlacement(w,h,Number($("zoom").value));
  inputCtx.save();inputCtx.translate(w*(.5+panX),h*(.5+panY));
  inputCtx.scale(placement.sx,placement.sy);inputCtx.rotate(placement.angle*Math.PI/180);
  inputCtx.imageSmoothingQuality="high";
  inputCtx.drawImage(image,-image.width/2,-image.height/2);
  inputCtx.restore();
}
function diagnosticPixels({w,h},s) {
  const idx=new Uint8Array(w*h);
  for(let y=0; y<h; y++) for(let x=0; x<w; x++) {
    if(s.mode==="chart") idx[y*w+x]=Math.floor(y*6/h)*6+Math.floor(x*6/w);
    if(s.mode==="black") idx[y*w+x]=Number(x>=w/2);
  }
  return idx;
}
function complete(p,s,idx,rgba) {
  const reverse=Boolean(s.pairs && $("reverse").checked);
  const frame=EINK.encode(p,idx,s.pairs,reverse,s.orientation);
  if (!rgba || reverse) {
    const rgb=s.palette.map((color,i)=>hexRgb(reverse ? approx(s.pairs[i][1],s.pairs[i][0],s.mode==="measured" || s.diagnostic ? s.calibration : E6Measurement) : color));
    rgba=new Uint8ClampedArray(idx.length*4);
    idx.forEach((v,i)=>{const c=rgb[v];rgba[4*i]=c[0];rgba[4*i+1]=c[1];rgba[4*i+2]=c[2];rgba[4*i+3]=255;});
  }
  const {w,h}=s.view;
  output.width=w;output.height=h;outputCtx.putImageData(new ImageData(rgba,w,h),0,0);
  const housing = $("screenHousing");
  housing.style.setProperty("--screen-ratio", String(w / h));
  housing.dataset.angle = String(s.orientation);
  result={p,frame,view:s.view,orientation:s.orientation};
  $("status").textContent=s.diagnostic || reverse ? "已就绪 · 双帧颜色为估算" : "已就绪";
  setButtons();
}
function schedule() {
  const zoom = $("zoom").value;
  $("compositionScale").textContent = zoom + "%";
  $("resetComposition").disabled = panX === 0 && panY === 0 && zoom === "100" &&
    $("rotation").value === "0" && $("fit").value === "cover";
  const version=++revision;
  clearTimeout(timer); if(worker) {worker.terminate();worker=null;}
  result=null;setButtons();
  const custom=$("profile").value==="0";
  $("customLayout").hidden=$("customSize").hidden=$("customColors").hidden=!custom;
  let p,s;
  try { p=profile(); s=settings(p); sync(p,s);compose(s.view); }
  catch(e) {
    $("byteSize").textContent="—"; $("resolution").textContent="—";
    $("status").textContent=e.message;
    return;
  }
  $("status").textContent="正在转换…";
  timer=setTimeout(()=>{
    try {
      const {w,h}=s.view;
      if(s.diagnostic) {complete(p,s,diagnosticPixels(s.view,s),null);return;}
      const options={method:$("method").value,pattern:$("pattern").value,cell:Number($("cell").value),
        strength:Number($("strength").value),serpentine:$("serpentine").checked,invert:$("invert").checked,
        chroma:Number($("chroma").value)/100,tolerance:Number($("tolerance").value)/100};
      for(const [id] of sliderDefs) options[id]=Number($(id).value);
      options.mixLimit=Number($("mixLimit").value);
      if(s.mode==="measured") {
        options.calibration=s.calibration;
        options.toneMap=Boolean(panelSettings.get(p.id).toneMap);
      }
      if(s.mode==="soft") options.softPairs=EINK.extended;
      const pixels=inputCtx.getImageData(0,0,w,h).data;
      worker=new Worker(workerURL);
      worker.onmessage=({data})=>{
        if(version!==revision) return;
        worker.terminate();worker=null;
        try {if(data.error) throw Error(data.error);complete(p,s,data.idx,data.rgba);}
        catch(e) { $("status").textContent=e.message; }
      };
      worker.onerror=e=>{if(version===revision){worker.terminate();worker=null;$("status").textContent="转换失败："+e.message;}};
      worker.postMessage({pixels,w,h,palette:s.palette,options},[pixels.buffer]);
    } catch(e) {$("status").textContent="转换失败："+e.message;}
  },75);
}
function resetComposition() {
  panX = panY = 0;
  $("fit").value = "cover";
  $("rotation").value = "0";
  setAdjustment("zoom", 100);
}
function resetControls() {
  resetComposition();
  $("invert").checked = false;
  for (const [id, , , ,value] of sliderDefs) {
    if (id !== "zoom") setAdjustment(id, value);
  }
}
$("sizePreset").onchange=()=>{
  if (!$("sizePreset").value) return;
  const [w,h]=$("sizePreset").value.split("x");
  $("width").value=w;$("height").value=h;schedule();
};
$("reset").onclick=()=>{resetControls();schedule();};
$("resetComposition").onclick = () => {
  resetComposition();
  if (gesture) rebaseGesture();
  schedule();
};
$("resetRotation").onclick = () => { $("rotation").value = "0"; schedule(); };
$("screenOrientation").onchange = event => {
  const next = Number(event.target.value);
  const delta = (next - screenAngle + 360) % 360;
  screenAngle = next;
  const photo = $("rotation");
  photo.value = String((Number(photo.value) + delta) % 360);
  // Pan is a fraction of the displayed width and height; turn it with the photo.
  for (let angle = 0; angle < delta; angle += 90) [panX, panY] = [-panY, panX];
  schedule();
};
for (const id of ["profile","mode","passA","passB","reverse","method","serpentine","pattern","cell","mixLimit","rotation","fit","invert","scan","packing","flipX","flipY","negative"]) {
  $(id).addEventListener("change",()=>{
    if(id==="profile") { panX=panY=0; calibrationRevision++; $("calMessage").textContent=""; }
    schedule();
  });
}
for(const id of ["width","height","strength","tolerance","chroma"]) {
  $(id).addEventListener("input",()=>{if($(id+"Value")) $(id+"Value").value=$(id).value+"%";schedule();});
}
const viewButtons=document.querySelectorAll("button[data-view]");
viewButtons.forEach(button=>button.onclick=()=>{
  stage.dataset.view=button.dataset.view;
  $("layoutSwitch").hidden=button.dataset.view!=="both";
  viewButtons.forEach(b=>b.setAttribute("aria-pressed",String(b===button)));
  if (gesture) {
    if (!gesture.mount.getClientRects().length) contacts.clear();
    rebaseGesture();
  }
});
const layoutButtons=$("layoutSwitch").querySelectorAll("button");
const layoutKey="eink-preview-layout";
function setPreviewLayout(layout) {
  stage.dataset.layout=layout;
  for (const button of layoutButtons) button.setAttribute("aria-pressed",String(button.dataset.layout===layout));
  if (gesture) rebaseGesture();
}
for (const button of layoutButtons) button.onclick=()=>{
  setPreviewLayout(button.dataset.layout);
  try { localStorage.setItem(layoutKey,button.dataset.layout); } catch { /* Layout also works without storage. */ }
};
const previewLayers = document.querySelectorAll(".preview-layer");
const viewport = {x:0, y:0, zoom:100};
function updateView(x, y, zoom) {
  Object.assign(viewport, {x, y, zoom});
  for (const layer of previewLayers) {
    layer.style.transform = `translate(${100*x}%, ${100*y}%) scale(${zoom/100})`;
  }
  $("viewScale").textContent = zoom + "%";
  $("resetView").disabled = x === 0 && y === 0 && zoom === 100;
}
$("resetView").onclick = () => updateView(0, 0, 100);

function previewFrame(mount) {
  const edit = $("mouseMode").value === "compose";
  const rect = (edit ? mount.querySelector("canvas") : mount).getBoundingClientRect();
  return edit
    ? {edit, rect, x:panX, y:panY, zoom:Number($("zoom").value), min:Number($("zoom").min), max:Number($("zoom").max)}
    : {...viewport, edit, rect, min:25, max:800};
}

// Offsets are fractions of the canvas. Attraction and release use visible CSS pixels.
function snapAxis(raw, previous, edge, pixels, held) {
  if (held!==null && Math.abs(raw-held)*pixels<=14) return held;
  let closest=null, distance=Infinity;
  for (const target of [edge,-edge]) {
    const gap=Math.abs(raw-target)*pixels;
    if (gap<=8 && gap<distance && (target-previous)*(raw-previous)>0) {
      closest=target; distance=gap;
    }
  }
  return closest;
}

function movePreview(frame, from, to, requestedZoom, snap=null) {
  const zoom = Math.min(frame.max, Math.max(frame.min, Math.round(requestedZoom)));
  const ratio = zoom / frame.zoom;
  const {left, top, width, height} = frame.rect;
  // The image point under the initial midpoint must follow the moving midpoint.
  const anchorX = (from.x - left) / width - 0.5;
  const anchorY = (from.y - top) / height - 0.5;
  let x = frame.x + (to.x - from.x) / width + (1 - ratio) * (anchorX - frame.x);
  let y = frame.y + (to.y - from.y) / height + (1 - ratio) * (anchorY - frame.y);
  if (!frame.edit) { updateView(x, y, zoom); return; }
  if (snap) {
    snap.x=snapAxis(x,snap.rawX,snap.left,width,snap.x);
    snap.y=snapAxis(y,snap.rawY,snap.top,height,snap.y);
    snap.rawX=x; snap.rawY=y;
    stage.dataset.snapX=snap.x===null ? "" : snap.left===0 ? "both" : snap.x===snap.left ? "left" : "right";
    stage.dataset.snapY=snap.y===null ? "" : snap.top===0 ? "both" : snap.y===snap.top ? "top" : "bottom";
    x=snap.x ?? x; y=snap.y ?? y;
  }
  if (panX === x && panY === y && Number($("zoom").value) === zoom) return;
  panX = x; panY = y;
  setAdjustment("zoom", zoom);
  schedule();
}

const stage = $("stage");
const contacts = new Map();
let gesture = null;
function contactGeometry() {
  const [a, b] = contacts.values();
  if (!b) return {x:a.x, y:a.y, distance:0};
  return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.hypot(a.x-b.x, a.y-b.y)};
}
function rebaseGesture() {
  delete stage.dataset.snapX;
  delete stage.dataset.snapY;
  if (!contacts.size) { gesture = null; return; }
  gesture.start = contactGeometry();
  const frame=previewFrame(gesture.mount);
  gesture.frame=frame;
  gesture.snap=null;
  if (frame.edit && contacts.size===1 && $("edgeSnap").checked) {
    const placement=imagePlacement(source.width,source.height,frame.zoom);
    // Position of the image center when its left/top edge meets the matching canvas edge.
    const offset=(imageSize,canvasSize)=>Math.abs(imageSize-canvasSize)<1e-8 ? 0 : (imageSize/canvasSize-1)/2;
    gesture.snap={left:offset(placement.width,source.width), top:offset(placement.height,source.height),
      rawX:frame.x,rawY:frame.y,x:null,y:null};
  }
}
$("edgeSnap").onchange=rebaseGesture;
$("mouseMode").onchange=()=>{
  $("edgeSnapControl").hidden=$("mouseMode").value!=="compose";
  rebaseGesture();
};
stage.onpointerdown = event => {
  const mount = event.target.closest(".mount");
  if (!mount || event.button !== 0 || (gesture && gesture.type !== event.pointerType)) return;
  if (!gesture) gesture = {mount, type:event.pointerType};
  contacts.set(event.pointerId, {x:event.clientX, y:event.clientY});
  stage.setPointerCapture(event.pointerId);
  rebaseGesture();
};
stage.onpointermove = event => {
  if (!contacts.has(event.pointerId)) return;
  contacts.set(event.pointerId, {x:event.clientX, y:event.clientY});
  const current = contactGeometry();
  const {start, frame} = gesture;
  const scale = start.distance > 0 ? current.distance / start.distance : 1;
  movePreview(frame, start, current, frame.zoom * scale, gesture.snap);
  if (start.distance === 0 && current.distance > 0) rebaseGesture();
};
function endContact(event) {
  if (contacts.delete(event.pointerId)) rebaseGesture();
}
stage.onpointerup = stage.onpointercancel = endContact;
stage.onlostpointercapture = event => { if (event.target === stage) endContact(event); };
stage.addEventListener("wheel", event => {
  const mount = event.target.closest(".mount");
  if (!mount || !event.deltaY) return;
  event.preventDefault();
  const frame = previewFrame(mount);
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? mount.clientHeight : 1;
  const delta = event.deltaY * unit;
  const scaled = Math.round(frame.zoom * Math.exp(-delta * 0.002));
  const anchor = {x:event.clientX, y:event.clientY};
  movePreview(frame, anchor, anchor, scaled === frame.zoom ? frame.zoom - Math.sign(delta) : scaled);
  if (gesture) rebaseGesture();
}, {passive:false});

async function loadImageSource(url, name, testChart = false) {
  const ticket=++importing;
  try {
    const next=new Image();next.src=url;await next.decode();
    if(ticket!==importing) return;
    if(!next.naturalWidth || !next.naturalHeight) throw Error("图片没有有效尺寸");
    image=next;
    filename=name;
    if(testChart && $("method").disabled) $("mode").value="base";
    $("chooseTestMethod").hidden=!testChart;
    resetControls(); updateView(0, 0, 100); schedule();
  } catch(e) { if(ticket===importing) $("status").textContent="无法读取图片，请尝试 PNG、JPEG 或 WebP。"; }
}
async function loadImage(file) {
  if(!file) return;
  const url=URL.createObjectURL(file);
  try { await loadImageSource(url, file.name); }
  finally { URL.revokeObjectURL(url); }
}
$("loadTestChart").onclick=()=>loadImageSource(ditherTestChartURL, "E6 抖动对照测试图", true);
$("import").onclick=()=>$("file").click();
$("file").onchange=e=>{loadImage(e.target.files[0]);e.target.value="";};
for(const type of ["dragenter","dragover"]) document.addEventListener(type,e=>{e.preventDefault();$("stage").classList.add("dragging");});
document.addEventListener("dragleave",e=>{if(!e.relatedTarget) $("stage").classList.remove("dragging");});
document.addEventListener("drop",e=>{e.preventDefault();$("stage").classList.remove("dragging");loadImage(e.dataTransfer.files[0]);});
$("addColor").onclick=()=>{if(customPalette.length<7) customPalette.push("#808080");schedule();};
$("removeColor").onclick=()=>{if(customPalette.length>2) customPalette.pop();schedule();};
$("extract").onclick=()=>{
  const mini=document.createElement("canvas");mini.width=80;mini.height=80;
  const ctx=mini.getContext("2d");ctx.drawImage(source,0,0,80,80);
  const pixels=ctx.getImageData(0,0,80,80).data;
  // Deterministic farthest-point initialization followed by Lloyd iterations.
  const points=[];
  for(let i=0;i<pixels.length;i+=4) points.push([pixels[i],pixels[i+1],pixels[i+2]]);
  const distance=(p,q)=>(p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2;
  const centers=[points[0]];
  while(centers.length<customPalette.length) {
    let far=-1,next;
    for(const p of points) {
      const d=Math.min(...centers.map(c=>distance(p,c)));
      if(d>far){far=d;next=p;}
    }
    if(far===0) break;
    centers.push(next);
  }
  for(let n=0;n<6;n++){
    const sums=centers.map(()=>[0,0,0,0]);
    for(const p of points) {
      let best=0;
      for(let k=1;k<centers.length;k++) if(distance(p,centers[k])<distance(p,centers[best])) best=k;
      for(let k=0;k<3;k++) sums[best][k]+=p[k];
      sums[best][3]++;
    }
    centers.forEach((_,k)=>{if(sums[k][3]) centers[k]=sums[k].slice(0,3).map(x=>x/sums[k][3]);});
  }
  const found=centers.map(toHex);
  if(found.length===1) found.push(found[0]==="#ffffff" ? "#000000" : "#ffffff");
  customPalette=found;schedule();
};
$("download").onclick=async()=>{
  if(!result) return;
  const {p,frame,view,orientation}=result, format=$("format").value;
  const size=format==="png" ? view : p;
  const base=filename.replace(/\.[^.]+$/,"").replace(/[^\w\u3400-\u9fff-]+/g,"_")+"_"+size.w+"x"+size.h+(orientation ? "_rot"+orientation : "");
  try {
    let blob;
    if(format==="png") blob=await new Promise(resolve=>output.toBlob(resolve,"image/png"));
    else if(format==="h") blob=new Blob([EINK.header(frame,p.w,p.h)],{type:"text/plain"});
    else blob=new Blob([frame],{type:"application/octet-stream"});
    if(!blob) throw Error("浏览器未能生成文件");
    const link=document.createElement("a");link.href=URL.createObjectURL(blob);link.download=base+"."+format;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  } catch(e) { $("status").textContent="导出失败："+e.message; }
};

async function choosePort() {
  const selected=await navigator.serial.requestPort();
  await selected.open({baudRate:921600,dataBits:8,stopBits:1,parity:"none",flowControl:"none"});
  port=selected;
  $("serialState").textContent="串口已连接 · 921600 / 8N1";
}
function portError(e) {
  $("serialState").textContent=e.name==="NotFoundError" ? "已取消选择设备" : e.message;
}
$("connect").onclick=async()=>{
  if(portBusy || sending) return;
  portBusy=true;setButtons();
  try {
    if(port) { await port.close();port=null;$("serialState").textContent="设备已断开"; }
    else await choosePort();
  } catch(e) {portError(e);} finally {portBusy=false;setButtons();}
};
function log(line) {
  $("console").hidden=false;
  $("log").textContent=($("log").textContent+"\n"+line).slice(-6000);
}
$("cancel").onclick=()=>sending?.abort();
$("send").onclick=async()=>{
  if(sending || !result?.p.id) return;
  const {p,frame}=result, sleep=$("sleep").checked;
  sending=new AbortController();setButtons();
  $("progress").value=0;$("progress").hidden=false;$("log").textContent="";
  try {
    if(!port) await choosePort();
    $("serialState").textContent="正在发送至 "+p.name;
    await BoardSerial.send(port,p,frame,{signal:sending.signal,sleep,log,
      progress:(n,total)=>{$("progress").value=n/total;$("serialState").textContent=p.name+" · "+Math.round(100*n/total)+"%";}});
    $("serialState").textContent="设备已确认接收 "+frame.length.toLocaleString()+" 字节";
  } catch(e) {portError(e);}
  finally {sending=null;setButtons();}
};
navigator.serial?.addEventListener("disconnect",e=>{
  if(e.target===port || e.port===port) {port=null;sending?.abort();$("serialState").textContent="设备已拔出";setButtons();}
});
async function showWebsiteUpdate() {
  if (location.origin!=="https://orennjijusu.github.io") return;
  const label=$("releaseLabel"), time=$("releaseTime");
  label.textContent="正在读取网站更新时间…";
  time.hidden=true;
  try {
    const response=await fetch(location.pathname,{method:"HEAD",cache:"no-cache"});
    const timestamp=Date.parse(response.headers.get("Last-Modified") || "");
    if (!response.ok || !Number.isFinite(timestamp)) throw Error("No deployment timestamp");
    const date=new Date(timestamp);
    const formatted=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",
      hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(date);
    time.dateTime=date.toISOString();
    time.textContent=formatted+"（北京时间）";
    label.textContent="网站更新于";
    time.hidden=false;
  } catch { label.textContent="网站更新时间暂不可用"; }
}
try {
  if (localStorage.getItem(layoutKey)==="vertical") setPreviewLayout("vertical");
} catch { /* Start with the horizontal layout when storage is unavailable. */ }
showWebsiteUpdate();
schedule();
