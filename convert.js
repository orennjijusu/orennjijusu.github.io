"use strict";

// The converter and its opt-in variant are embedded in the file:// Blob worker.
function convertImage({pixels, w, h, palette, options}) {
  const clip = v => Math.max(0, Math.min(255,v));
  const lum = (r,g,b) => .299*r+.587*g+.114*b;
  const rgb = palette.map(hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
  const light = rgb.map(c => lum(...c));
  const neutral = rgb.map((c,i)=>i).filter(i=>Math.max(...rgb[i])-Math.min(...rgb[i]) < 30).sort((a,b)=>light[a]-light[b]);
  const {method, pattern, cell=4, brightness=100, shadow=100, contrast=100,
    saturation=100, vibrance=100, invert=false, strength=100, serpentine=true} = options;
  const weights=options.weights || rgb.map(()=>1);
  const kernels = {
    floyd: { divisor: 16, taps: [[1,0,7],[-1,1,3],[0,1,5],[1,1,1]] },
    jarvis: { divisor: 48, taps: [[1,0,7],[2,0,5],[-2,1,3],[-1,1,5],[0,1,7],[1,1,5],[2,1,3],[-2,2,1],[-1,2,3],[0,2,5],[1,2,3],[2,2,1]] },
    stucki: { divisor: 42, taps: [[1,0,8],[2,0,4],[-2,1,2],[-1,1,4],[0,1,8],[1,1,4],[2,1,2],[-2,2,1],[-1,2,2],[0,2,4],[1,2,2],[2,2,1]] },
    // Atkinson distributes 1/8 to each of six neighbors and discards the remaining 1/4.
    atkinson: { divisor: 8, taps: [
      [1,0,1], [2,0,1],
      [-1,1,1], [0,1,1], [1,1,1],
      [0,2,1],
    ] },
    burkes: { divisor: 32, taps: [
      [1,0,8], [2,0,4],
      [-2,1,2], [-1,1,4], [0,1,8], [1,1,4], [2,1,2],
    ] },
    sierra: { divisor: 32, taps: [
      [1,0,5], [2,0,3],
      [-2,1,2], [-1,1,4], [0,1,5], [1,1,4], [2,1,2],
      [-1,2,2], [0,2,3], [1,2,2],
    ] },
    sierraLite: { divisor: 4, taps: [[1,0,2], [-1,1,1], [0,1,1]] },
    "sierra2-v0.0.3": { divisor: 16, taps: [[1,0,4],[2,0,3],[-2,1,1],[-1,1,2],[0,1,3],[1,1,2],[2,1,1]] },
    "shiau-fan-v0.0.3": { divisor: 16, taps: [[1,0,8],[-3,1,1],[-2,1,1],[-1,1,2],[0,1,4]] },
  };
  const kernel = kernels[method];
  const diffusionScale = kernel ? strength / 100 / kernel.divisor : 0;
  const unit=n=>Math.max(0,Math.min(1,n));
  // Project a target onto a triangle, falling back to the nearest edge.
  const delta=(a,b)=>a.map((v,k)=>v-b[k]);
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const along=(a,v,t)=>a.map((n,k)=>n+v[k]*t);
  function triangle(target,a,b,c) {
    const ab=delta(b,a), ac=delta(c,a), ap=delta(target,a);
    const uu=dot(ab,ab), vv=dot(ac,ac), uv=dot(ab,ac);
    const pu=dot(ap,ab), pv=dot(ap,ac), det=uu*vv-uv*uv;
    const u=(vv*pu-uv*pv)/det, v=(uu*pv-uv*pu)/det;
    const candidates=[];
    if(u>=0 && v>=0 && u+v<=1) candidates.push(along(along(a,ab,u),ac,v));
    else for(const [start,end] of [[a,b],[a,c],[b,c]]) {
      const edge=delta(end,start);
      candidates.push(along(start,edge,unit(dot(delta(target,start),edge)/dot(edge,edge))));
    }
    let best;
    for(const point of candidates) {
      const diff=delta(point,target), error=dot(diff,diff);
      if(!best || error<best.error) best={point,error};
    }
    return best;
  }
  const softInk=new Map((options.softPairs || []).map((pair,i)=>[10*pair[0]+pair[1],rgb[i]]));
  function softClip(r,g,b) {
    const max=Math.max(r,g,b), vivid=unit((max-Math.min(r,g,b)-18)/90);
    const green=g>Math.max(r,b)+8 && vivid>0;
    const jade=green && g-r>12 && r>40 && Math.abs(g-b)<75 && lum(r,g,b)>80;
    let vertices,strength,bias=0;
    if(jade) {
      vertices=[44];strength=unit((g-r-12)/30)*unit((75-Math.abs(g-b))/40);
    } else {
      if(!vivid || r>Math.max(g,b)+8 || green || Math.min(r,g)>b+18) return [r,g,b];
      const magenta=unit((Math.min(r,b)-g-8)/90)*vivid;
      const cyan=unit((Math.min(g,b)-r-8)/90)*vivid*unit(1-Math.abs(g-b)/120);
      if(magenta>.2) { vertices=[31,35]; strength=magenta; bias=.04; }
      else if(cyan>.2) { vertices=[44,45]; strength=cyan; bias=.15; }
      else return [r,g,b];
      bias*=unit(strength/.5);
      strength=unit((strength-.2)/.5);
    }
    const original=[r,g,b], anchor=softInk.get(vertices[0]===31 ? 55 : 44);
    const target=along(original,delta(anchor,original),bias);
    const projected=[11,40].map(code=>{
      const hits=vertices.map(v=>triangle(target,softInk.get(code),softInk.get(55),softInk.get(v)));
      return hits.reduce((a,b)=>a.error<b.error ? a : b).point;
    });
    const bright=unit((unit((max-35)/220)-.3)/.15+.5);
    const blended=along(projected[1],delta(projected[0],projected[1]),bright);
    return along(original,delta(blended,original),strength);
  }
  const work = new Float32Array(w*h*3);
  for (let i=0; i<w*h; i++) {
    let r=pixels[4*i], g=pixels[4*i+1], b=pixels[4*i+2];
    if (invert) { r=255-r; g=255-g; b=255-b; }
    let gray=lum(r,g,b);
    const adjusted=clip((Math.pow(clip(gray*brightness/100)/255,shadow/100)-.5)*contrast/100*255+127.5);
    const factor=gray>.5 ? adjusted/gray : 1;
    r=clip(r*factor); g=clip(g*factor); b=clip(b*factor);
    gray=lum(r,g,b);
    const sat=saturation/100;
    r=clip(gray+(r-gray)*sat); g=clip(gray+(g-gray)*sat); b=clip(gray+(b-gray)*sat);
    gray=lum(r,g,b);
    const vib=1+(vibrance/100-1)*(1-Math.max(r,g,b)/255);
    work[3*i]=clip(gray+(r-gray)*vib);
    work[3*i+1]=clip(gray+(g-gray)*vib);
    work[3*i+2]=clip(gray+(b-gray)*vib);
    if (softInk.size) work.set(softClip(work[3*i],work[3*i+1],work[3*i+2]),3*i);
  }
  if (options.toneMap && options.calibration) mapPanelLightness(work, options.calibration);
  if (method === "floyd-uniform-v0.0.5") return floydSteinbergUniform(work,w,h,rgb,strength);
  function bayer(x,y,size) {
    let value=0;
    for (let bit=1;bit<size;bit*=2) {
      const a=Number(Boolean(x&bit)), b=Number(Boolean(y&bit));
      value=value*4+((a^b)*2+b);
    }
    return (value+.5)/(size*size);
  }
  function threshold(x,y) {
    if (pattern==="line") return (((x+y) % cell)+.5)/cell;
    if (pattern==="checker") return ((Math.floor(x/cell)+Math.floor(y/cell))%2)*.5+.25;
    if (pattern==="maze") {
      const flip=(Math.floor(x/cell)^Math.floor(y/cell))&1;
      return (((cell+(x%cell)+(flip ? -(y%cell) : y%cell))%cell)+.5)/cell;
    }
    return bayer(x,y,cell);
  }
  function hue(r,g,b) {
    const max=Math.max(r,g,b), delta=max-Math.min(r,g,b);
    if(delta<1) return 0;
    const sector=max===r ? (g-b)/delta : max===g ? 2+(b-r)/delta : 4+(r-g)/delta;
    return (sector*60+360)%360;
  }
  const chromatic=rgb.map((c,i)=>({i,h:hue(...c),u:-.147*c[0]-.289*c[1]+.436*c[2],v:.615*c[0]-.515*c[1]-.100*c[2]}))
    .filter(c=>!neutral.includes(c.i));
  const rand=(x,y)=>((Math.imul(x,374761393)+Math.imul(y,668265263))&0x7fffffff)/2147483648;
  function halftone(r,g,b,x,y) {
    const v=lum(r,g,b);
    let gray=0;
    if (neutral.length) {
      let upper=neutral.findIndex(i=>light[i]>v);
      if (upper<0) upper=neutral.length;
      const lo=neutral[Math.max(0,upper-1)], hi=neutral[Math.min(upper,neutral.length-1)];
      const share=(v-light[lo])/Math.max(1,light[hi]-light[lo]);
      gray=(bayer(x,y,4)-.5/16)<share ? hi : lo;
    }
    const hold=options.chroma ?? .5, tolerance=options.tolerance ?? .5;
    if(!chromatic.length || hold<=0) return gray;
    const u=-.147*r-.289*g+.436*b, vv=.615*r-.515*g-.100*b, angle=hue(r,g,b);
    const distances=[];
    let best=-1,d1=Infinity,pure=Infinity;
    for(const c of chromatic) {
      const cd=(u-c.u)**2+(vv-c.v)**2;
      const dist=(4*(v-light[c.i])**2+hold*cd)/weights[c.i];
      distances[c.i]=dist;
      const diff=Math.abs(angle-c.h);
      if(dist<d1 && Math.min(diff,360-diff)<60) {best=c.i;d1=dist;pure=cd;}
    }
    if(best<0) return neutral.length ? gray : chromatic[0].i;
    if(neutral.length && (pure>10000 || rand(x,y)>=1/(1+d1/(1+tolerance*10000)))) return gray;
    if(!d1) return best;
    let second=best,d2=Infinity;
    for(const c of chromatic) if(c.i!==best && distances[c.i]<d2){second=c.i;d2=distances[c.i];}
    const s1=1/(1+d1),s2=1/(1+d2);
    return rand(x+y*w,x*7+y*3)<s1/(s1+s2) ? best : second;
  }

  if (method === "jarvis-v0.0.1" || method === "ordered-v0.0.1") {
    return convertDitherV001(work, w, h, rgb, options, kernels.jarvis, threshold);
  }
  if (["jarvis-v0.0.2","ordered-v0.0.2","multicolor-v0.0.3","blue-noise-v0.0.3","riemersma-v0.0.3","protected-v0.0.3"].includes(method)) {
    return convertDitherV002(work, w, h, rgb, options, kernels.jarvis, threshold, bayer);
  }

  // Project source colors onto measured lines between pairs of E6 drive states.
  // Hue restrictions and the paper-white transform follow workers/gen_worker.py.
  const calibration=options.calibration;
  const segments=[];
  if (calibration) {
    const red=[20,30,31,32,33,34,35], green=[41,42,43,44,45], blue=[5,25,35,45,55];
    const groups=[
      [[11,33],[11,...red]], [[11,44],[11,...green]], [[11,55],[11,...blue]],
      [[11,22,33],[11,22,23,33,...red]], [[11,33,55],[11,...red,...blue]],
    ];
    for (let a=0;a<rgb.length;a++) for (let b=a+1;b<rgb.length;b++) {
      const s=calibration.states[a], t=calibration.states[b];
      const v=t[3].map((n,k)=>n-s[3][k]);
      const norm=v.reduce((sum,n)=>sum+n*n,0);
      if (norm<1e-12) continue;
      const codeA=10*s[0]+s[1], codeB=10*t[0]+t[1];
      const allowed=[0,0];
      groups.forEach((byLevel,k)=>byLevel.forEach((codes,level)=>{
        if(codes.includes(codeA) && codes.includes(codeB)) allowed[level]|=1<<k;
      }));
      segments.push({a,b,origin:s[3],v,norm,allowed});
    }
  }
  const linear=Array.from({length:256},(_,i)=>i<=10 ? i/255/12.92 : ((i/255+.055)/1.055)**2.4);
  const mixCache=new Map();
  function measuredMix(r,g,b) {
    r=Math.round(r); g=Math.round(g); b=Math.round(b);
    const key=(r<<16)|(g<<8)|b;
    const cached=mixCache.get(key);
    if (cached) return cached;
    const target=calibration.matrix.map(m=>m[0]*linear[r]+m[1]*linear[g]+m[2]*linear[b]);
    const high=Math.max(r,g,b);
    let hues=0;
    if (high-Math.min(r,g,b)>24) {
      if(r>g*1.1+8 && r>b*1.05+8) hues|=1;
      if(g>r*1.1+8 && g>b*1.1+8) hues|=2;
      if(b>r*1.1+8 && b>g*1.1+8) hues|=4;
      if(Math.min(r,g)>b*1.1+8) hues|=8;
      if(Math.min(r,b)>g*1.1+8) hues|=16;
    }
    const level=high>156 ? 0 : 1;
    let error=Infinity, best;
    for (const s of segments) {
      if(hues && !(hues&s.allowed[level])) continue;
      const dx=target[0]-s.origin[0],dy=target[1]-s.origin[1],dz=target[2]-s.origin[2];
      const t=Math.max(0,Math.min(1,(dx*s.v[0]+dy*s.v[1]+dz*s.v[2])/s.norm));
      const d=(dx-t*s.v[0])**2+(dy-t*s.v[1])**2+(dz-t*s.v[2])**2;
      if (d<error) { error=d; best=[s.a,s.b,t]; }
    }
    if(mixCache.size<8192) mixCache.set(key,best);
    return best;
  }
  const fractionError=calibration && kernel ? new Float32Array(w*h) : null;
  const idx=new Uint8Array(w*h);
  const rgba=new Uint8ClampedArray(w*h*4);
  for (let y=0; y<h; y++) {
    const dir=kernel && serpentine && y%2 ? -1 : 1;
    for (let col=0; col<w; col++) {
      const x=dir===1 ? col : w-1-col, i=y*w+x, j=3*i;
      const r=clip(work[j]),g=clip(work[j+1]),b=clip(work[j+2]);
      let best=0, second=0, d1=Infinity, d2=Infinity;
      let mixError=0;
      if (calibration) {
        const [a,bState,t]=measuredMix(r,g,b);
        const f=Math.max(0,Math.min(1,t+(fractionError?.[i] || 0)));
        const level=method==="ordered" ? threshold(x,y) : method==="luma" ? bayer(x,y,32) : .5;
        best=f>level ? bState : a;
        mixError=f-Number(best===bState);
      } else {
        if (method==="luma") best=halftone(r,g,b,x,y);
        else {
          for (let n=0; n<rgb.length; n++) {
            const c=rgb[n];
            const d=((r-c[0])**2+(g-c[1])**2+(b-c[2])**2)/weights[n];
            if (d<d1) { second=best; d2=d1; best=n; d1=d; }
            else if (d<d2) { second=n; d2=d; }
          }
          if (method==="ordered" && d1>0 && threshold(x,y)>=d2/(d1+d2)) best=second;
        }
      }
      idx[i]=best;
      const c=rgb[best];
      rgba[4*i]=c[0]; rgba[4*i+1]=c[1]; rgba[4*i+2]=c[2]; rgba[4*i+3]=255;
      if (kernel) {
        const er=(r-c[0])*diffusionScale, eg=(g-c[1])*diffusionScale, eb=(b-c[2])*diffusionScale;
        for (const [dx,dy,weight] of kernel.taps) {
          const nx=x+dir*dx, ny=y+dy;
          if (nx<0 || nx>=w || ny>=h) continue;
          const k=ny*w+nx;
          if (fractionError) fractionError[k]+=mixError*weight*diffusionScale;
          else {
            work[k*3]+=er*weight; work[k*3+1]+=eg*weight; work[k*3+2]+=eb*weight;
          }
        }
      }
    }
  }
  return {idx,rgba};
}
// Port of Algorithm/jarvis.py fs_uniform_dither with the desktop worker's left-to-right scan.
function floydSteinbergUniform(work, w, h, palette, strength) {
  const idx=new Uint8Array(w*h), rgba=new Uint8ClampedArray(w*h*4);
  const f32=Math.fround;
  function closest(j) {
    let best=0, min=Infinity;
    for (let k=0;k<palette.length;k++) {
      const ink=palette[k];
      const r=f32(work[j]-ink[0]), g=f32(work[j+1]-ink[1]), b=f32(work[j+2]-ink[2]);
      const d=f32(f32(f32(r*r)+f32(g*g))+f32(b*b));
      if (d<min) { min=d; best=k; }
    }
    return best;
  }
  if (strength<100) {
    // GenWorker blends toward the nearest ink before diffusion at reduced strength.
    const blend=f32(1-strength/100);
    for (let j=0;j<work.length;j+=3) {
      const ink=palette[closest(j)];
      for (let c=0;c<3;c++) work[j+c]+=f32(f32(ink[c]-work[j+c])*blend);
    }
  }
  const step=new Int16Array(3);
  function spread(j) {
    for (let c=0;c<3;c++) work[j+c]=Math.min(255, Math.max(0, work[j+c]+step[c]));
  }
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const i=y*w+x, j=3*i;
    const best=closest(j), ink=palette[best];
    idx[i]=best;
    for (let c=0;c<3;c++) {
      const error=Math.trunc(f32(work[j+c]+0.5))-ink[c];
      step[c]=(2*error)>>4;
      rgba[4*i+c]=ink[c];
    }
    rgba[4*i+3]=255;
    if (x+1<w) spread(j+3);
    if (y+1<h) {
      const below=j+3*w;
      if (x>0) spread(below-3);
      spread(below);
      if (x+1<w) spread(below+3);
    }
  }
  return {idx,rgba};
}

// Experimental palette selection and error diffusion. Original method IDs never enter here.
function convertDitherV001(source, w, h, rgb, options, jarvis, threshold) {
  const {calibration, strength = 100, serpentine = true} = options;
  const ordered = options.method === "ordered-v0.0.1";
  const linear = Array.from({length:256}, (_, i) => i <= 10 ? i / 3294.6 : ((i / 255 + .055) / 1.055) ** 2.4);
  function toWorkingColor(r, g, b, out) {
    if (calibration) {
      for (let k = 0; k < 3; k++) {
        const row = calibration.matrix[k];
        out[k] = row[0]*linear[r] + row[1]*linear[g] + row[2]*linear[b];
      }
    } else {
      out[0] = linear[r]; out[1] = linear[g]; out[2] = linear[b];
    }
    return out;
  }
  const inks = calibration ? calibration.states.map(state => state[3])
    : rgb.map(([r,g,b]) => toWorkingColor(r, g, b, []));
  const pairs = [];
  if (ordered) {
    for (let a = 0; a < inks.length; a++) for (let b = a+1; b < inks.length; b++) {
      const start = inks[a], end = inks[b];
      const dx = end[0]-start[0], dy = end[1]-start[1], dz = end[2]-start[2];
      const length2 = dx*dx + dy*dy + dz*dz;
      if (length2 > 0) pairs.push({a,b,start,dx,dy,dz,inverse:1/length2});
    }
  }
  const mixCache = new Map();
  function bestMixture(color, key) {
    const cached = mixCache.get(key);
    if (cached) return cached;
    let bestError = Infinity, first = 0, second = 0, fraction = 0;
    for (const pair of pairs) {
      const x = color[0]-pair.start[0], y = color[1]-pair.start[1], z = color[2]-pair.start[2];
      const t = Math.max(0, Math.min(1, (x*pair.dx + y*pair.dy + z*pair.dz) * pair.inverse));
      const error = (x-t*pair.dx)**2 + (y-t*pair.dy)**2 + (z-t*pair.dz)**2;
      if (error < bestError) {
        bestError = error; first = pair.a; second = pair.b; fraction = t;
      }
    }
    const mix = {first, second, fraction};
    if (mixCache.size < 8192) mixCache.set(key, mix);
    return mix;
  }
  // The Jarvis kernel reaches at most two rows ahead.
  const rowStride = w*3;
  const errors = ordered ? null : new Float32Array(3*rowStride);
  const diffusion = strength / (100*jarvis.divisor);
  const lo = [0,1,2].map(k => Math.min(...inks.map(c=>c[k])));
  const hi = [0,1,2].map(k => Math.max(...inks.map(c=>c[k])));
  const color = [0,0,0];
  const idx = new Uint8Array(w*h), rgba = new Uint8ClampedArray(w*h*4);
  for (let y = 0; y < h; y++) {
    const dir = !ordered && serpentine && y%2 ? -1 : 1;
    for (let col = 0; col < w; col++) {
      const x = dir === 1 ? col : w-col-1;
      const i = y*w+x, j = 3*i;
      const r = Math.round(source[j]), g = Math.round(source[j+1]), b = Math.round(source[j+2]);
      toWorkingColor(r, g, b, color);
      let best = 0;
      if (ordered) {
        const mix = bestMixture(color, (r<<16)|(g<<8)|b);
        best = threshold(x,y) < mix.fraction ? mix.second : mix.first;
      } else {
        const slot = (y%3)*rowStride+3*x;
        for (let k = 0; k < 3; k++) {
          color[k] = Math.min(hi[k], Math.max(lo[k], color[k]+errors[slot+k]));
          errors[slot+k] = 0;
        }
        let bestError = Infinity;
        for (let n = 0; n < inks.length; n++) {
          const c = inks[n];
          const error = ((color[0]-c[0])**2 + (color[1]-c[1])**2 + (color[2]-c[2])**2) / (options.weights?.[n] ?? 1);
          if (error < bestError) { bestError = error; best = n; }
        }
        if (diffusion > 0) {
          const ink = inks[best];
          for (const [dx,dy,weight] of jarvis.taps) {
            const nx = x+dir*dx, ny = y+dy;
            if (nx < 0 || nx >= w || ny >= h) continue;
            const neighbor = 3*(ny*w+nx);
            const edge = Math.abs(source[j]-source[neighbor]) + Math.abs(source[j+1]-source[neighbor+1]) + Math.abs(source[j+2]-source[neighbor+2]);
            // Use preprocessed source colors, so dots already drawn cannot create false edges.
            const share = diffusion*weight / (1+(edge/64)**2);
            const next = (ny%3)*rowStride+3*nx;
            for (let k = 0; k < 3; k++) errors[next+k] += (color[k]-ink[k])*share;
          }
        }
      }
      idx[i] = best;
      const ink = rgb[best];
      rgba[4*i] = ink[0]; rgba[4*i+1] = ink[1]; rgba[4*i+2] = ink[2]; rgba[4*i+3] = 255;
    }
  }
  return {idx,rgba};
}
function convertDitherV002(source, w, h, rgb, options, jarvis, threshold, bayer) {
  const {calibration, cell = 4, pattern, strength = 100, serpentine = true} = options;
  const ordered = options.method === "ordered-v0.0.2";
  const linear = Array.from({length:256}, (_, i) => i <= 10 ? i / 3294.6 : ((i / 255 + .055) / 1.055) ** 2.4);
  const paper = calibration?.matrix.map(row => row[0] + row[1] + row[2]);

  // Both transforms are linear in light so an area-weighted mixture stays on the segment.
  function measuredColor(x, y, z, out) {
    out[0] = y / paper[1];
    out[1] = x / paper[0] - out[0];
    out[2] = z / paper[2] - out[0];
    return out;
  }
  function sourceColor(r, g, b, out) {
    const R = linear[r], G = linear[g], B = linear[b];
    if (calibration) {
      const [x,y,z] = calibration.matrix;
      return measuredColor(x[0]*R + x[1]*G + x[2]*B, y[0]*R + y[1]*G + y[2]*B,
        z[0]*R + z[1]*G + z[2]*B, out);
    }
    out[0] = .2126*R + .7152*G + .0722*B;
    out[1] = R-G;
    out[2] = B-G;
    return out;
  }
  const inks = calibration ? calibration.states.map(s => measuredColor(...s[3], []))
    : rgb.map(c => sourceColor(...c, []));
  const idx = new Uint8Array(w*h), rgba = new Uint8ClampedArray(w*h*4);
  const target = [0,0,0];
  const multi = options.method === "multicolor-v0.0.3" || options.method === "blue-noise-v0.0.3";
  const blue = options.method === "blue-noise-v0.0.3";
  if (options.method === "riemersma-v0.0.3") {
    riemersmaDither(source, w, h, inks, sourceColor, idx, strength);
  } else if (ordered || multi) {
    // Checker and maze reverse in alternating cells. Rank ties inside the full repeat.
    const side = !blue && (pattern === "checker" || pattern === "maze") ? 2*cell : cell;
    const count = side*side;
    const sites = Array.from({length:count}, (_, i) => {
      const x = i%side, y = Math.floor(i/side);
      return {i, band:threshold(x,y), tie:bayer(x,y,side)};
    });
    sites.sort((a,b) => a.band-b.band || a.tie-b.tie);
    const ranks = new Uint16Array(count);
    sites.forEach((site, rank) => { ranks[site.i] = rank; });
    const blueRanks = blue ? blueNoiseRanks(64) : null;
    const planMix = multi ? spatialMixPlanner(inks, count, options.mixLimit ?? 3) : null;
    const pairs = [];
    for (let a = 0; a < inks.length; a++) for (let b = a+1; b < inks.length; b++) {
      const start = inks[a], end = inks[b];
      const dx = end[0]-start[0], dy = end[1]-start[1], dz = end[2]-start[2];
      const norm = dx*dx + dy*dy + dz*dz;
      if (norm > 0) pairs.push({a,b,start,dx,dy,dz,norm,scale:count/norm});
    }
    const cache = new Map();
    function chooseMixture() {
      let bestError = Infinity, bestVariance = Infinity;
      let a = 0, b = 0, dots = 0;
      for (const p of pairs) {
        const x = target[0]-p.start[0], y = target[1]-p.start[1], z = target[2]-p.start[2];
        const n = Math.max(0, Math.min(count, Math.round((x*p.dx + y*p.dy + z*p.dz)*p.scale)));
        const fraction = n/count;
        const error = (x-fraction*p.dx)**2 + (y-fraction*p.dy)**2 + (z-fraction*p.dz)**2;
        const variance = fraction*(1-fraction)*p.norm;
        if (error < bestError || (error === bestError && variance < bestVariance)) {
          bestError = error; bestVariance = variance;
          a = p.a; b = p.b; dots = n;
        }
      }
      return {a,b,dots};
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y*w+x, j = i*3;
      const r = Math.round(source[j]), g = Math.round(source[j+1]), b = Math.round(source[j+2]);
      const key = (r<<16) | (g<<8) | b;
      let mix = cache.get(key);
      if (!mix) {
        sourceColor(r,g,b,target);
        mix = multi ? planMix(target) : chooseMixture();
        if (cache.size < 8192) cache.set(key, mix);
      }
      const rank = blue ? Math.floor(blueRanks[(y%64)*64+x%64]*count/4096) : ranks[(y%side)*side + x%side];
      if (multi) {
        let stop = 0;
        while (rank >= mix[stop+1]) stop += 2;
        idx[i] = mix[stop];
      } else idx[i] = rank < mix.dots ? mix.b : mix.a;
    }
  } else {
    const lo = [0,1,2].map(k => Math.min(...inks.map(c => c[k])));
    const hi = [0,1,2].map(k => Math.max(...inks.map(c => c[k])));
    const protectedSeed = options.method === "protected-v0.0.3" ? graphicRegions(source,w,h) : null;
    const row = 3*w, errors = new Float32Array(3*row);
    const diffusion = strength / (100*jarvis.divisor);
    for (let y = 0; y < h; y++) {
      const dir = serpentine && y%2 ? -1 : 1;
      for (let col = 0; col < w; col++) {
        const x = dir === 1 ? col : w-1-col;
        const i = y*w+x, j = 3*i, slot = (y%3)*row + 3*x;
        const seed = protectedSeed?.[i] || 0;
        const sample = seed ? 3*(seed-1) : j;
        sourceColor(Math.round(source[sample]), Math.round(source[sample+1]), Math.round(source[sample+2]), target);
        for (let k = 0; k < 3; k++) {
          target[k] = Math.max(lo[k], Math.min(hi[k], target[k] + errors[slot+k]));
          errors[slot+k] = 0;
        }
        let best = 0, bestError = Infinity;
        for (let n = 0; n < inks.length; n++) {
          const ink = inks[n];
          const error = ((target[0]-ink[0])**2 + (target[1]-ink[1])**2 + (target[2]-ink[2])**2) / (options.weights?.[n] ?? 1);
          if (error < bestError) { best = n; bestError = error; }
        }
        idx[i] = best;
        if (!diffusion || seed) continue;
        for (const [dx,dy,weight] of jarvis.taps) {
          const nx = x+dir*dx, ny = y+dy;
          if (nx < 0 || nx >= w || ny >= h || protectedSeed?.[ny*w+nx]) continue;
          const neighbor = 3*(ny*w+nx);
          const edge = Math.abs(source[j]-source[neighbor]) + Math.abs(source[j+1]-source[neighbor+1]) + Math.abs(source[j+2]-source[neighbor+2]);
          const share = diffusion*weight / (1+(edge/64)**2);
          const next = (ny%3)*row + 3*nx;
          for (let k = 0; k < 3; k++) errors[next+k] += (target[k]-inks[best][k])*share;
        }
      }
    }
  }
  for (let i = 0; i < idx.length; i++) {
    const ink = rgb[idx[i]];
    rgba[4*i] = ink[0]; rgba[4*i+1] = ink[1]; rgba[4*i+2] = ink[2]; rgba[4*i+3] = 255;
  }
  return {idx,rgba};
}
// Start with the closest realizable pair, then exchange integer dots between inks.
// Every accepted exchange reduces squared error in the same linear working space.
function spatialMixPlanner(inks, count, limit) {
  limit = Math.min(inks.length, Math.max(2, Math.min(4, limit)));
  const directions = inks.map(a => inks.map(b => {
    const x=b[0]-a[0], y=b[1]-a[1], z=b[2]-a[2];
    return {x,y,z,norm:x*x+y*y+z*z};
  }));
  return target => {
    let first=0, second=0, dots=0, best=Infinity, variance=Infinity;
    for (let a=0;a<inks.length;a++) for (let b=a+1;b<inks.length;b++) {
      const d=directions[a][b];
      if (!d.norm) continue;
      const x=target[0]-inks[a][0], y=target[1]-inks[a][1], z=target[2]-inks[a][2];
      const n=Math.min(count,Math.max(0,Math.round(count*(x*d.x+y*d.y+z*d.z)/d.norm)));
      const t=n/count;
      const error=(x-t*d.x)**2+(y-t*d.y)**2+(z-t*d.z)**2;
      const spread=t*(1-t)*d.norm;
      if (error<best || (error===best && spread<variance)) {
        first=a; second=b; dots=n; best=error; variance=spread;
      }
    }
    const qty=new Uint16Array(inks.length);
    qty[first]=count-dots; qty[second]+=dots;
    let used=first!==second && dots>0 && dots<count ? 2 : 1;
    const residual=target.map((v,k)=>count*v-qty[first]*inks[first][k]-(second===first ? 0 : qty[second]*inks[second][k]));
    for (let iteration=0;iteration<12 && limit>2;iteration++) {
      let gain=1e-12, from=0, to=0, move=0;
      for (let a=0;a<inks.length;a++) {
        if (!qty[a]) continue;
        for (let b=0;b<inks.length;b++) {
          const d=directions[a][b];
          if (!d.norm) continue;
          const dot=residual[0]*d.x+residual[1]*d.y+residual[2]*d.z;
          const n=used===limit && !qty[b] ? qty[a] : Math.min(qty[a],Math.max(0,Math.round(dot/d.norm)));
          const improvement=n*(2*dot-n*d.norm);
          if (improvement>gain) { gain=improvement; from=a; to=b; move=n; }
        }
      }
      if (!move) break;
      if (!qty[to]) used++;
      qty[to]+=move; qty[from]-=move;
      if (!qty[from]) used--;
      const d=directions[from][to];
      residual[0]-=move*d.x; residual[1]-=move*d.y; residual[2]-=move*d.z;
    }
    const stops=[];
    let sum=0;
    for (let n=0;n<qty.length;n++) if (qty[n]) { sum+=qty[n]; stops.push(n,sum); }
    return stops;
  };
}

// Void-and-cluster threshold ranks. Gaussian density wraps across all four tile edges.
function blueNoiseRanks(side) {
  const size=side*side, occupied=new Uint8Array(size), density=new Float64Array(size);
  const offsets=[];
  for (let y=-5;y<=5;y++) for (let x=-5;x<=5;x++) offsets.push([x,y,Math.exp(-(x*x+y*y)/4.5)]);
  function change(i, value) {
    const delta=value-occupied[i], x=i%side, y=Math.floor(i/side);
    occupied[i]=value;
    for (const [dx,dy,weight] of offsets) density[((y+dy+side)%side)*side+(x+dx+side)%side]+=delta*weight;
  }
  function extremum(full) {
    let best=full ? -Infinity : Infinity, index=-1;
    for (let i=0;i<size;i++) if (occupied[i]===full && (full ? density[i]>best : density[i]<best)) {
      index=i; best=density[i];
    }
    return index;
  }
  let seed=723415;
  const seeds=Math.floor(size/10);
  for (let n=0;n<seeds;) {
    seed^=seed<<13; seed^=seed>>>17; seed^=seed<<5;
    const i=(seed>>>0)%size;
    if (!occupied[i]) {change(i,1);n++;}
  }
  for (let n=0;n<size;n++) {
    const cluster=extremum(1); change(cluster,0);
    const hole=extremum(0); change(hole,1);
    if (hole===cluster) break;
  }
  const initial=occupied.slice(), initialDensity=density.slice(), ranks=new Uint16Array(size);
  for (let rank=seeds-1;rank>=0;rank--) {
    const i=extremum(1); ranks[i]=rank; change(i,0);
  }
  occupied.set(initial); density.set(initialDensity);
  for (let rank=seeds;rank<size/2;rank++) {
    const i=extremum(0); ranks[i]=rank; change(i,1);
  }
  const half=occupied.slice();
  occupied.fill(0); density.fill(0);
  for (let i=0;i<size;i++) if (!half[i]) change(i,1);
  for (let rank=size/2;rank<size;rank++) {
    const i=extremum(1); ranks[i]=rank; change(i,0);
  }
  return ranks;
}

function riemersmaDither(source,w,h,inks,sourceColor,idx,strength) {
  let side=1;
  while (side<Math.max(w,h)) side*=2;
  const history=new Float64Array(16*3), weights=Array.from({length:16},(_,i)=>16**(-i/15)*strength/100);
  const color=[0,0,0], adjusted=[0,0,0];
  let cursor=0, lastX=-2, lastY=-2;
  for (let step=0;step<side*side;step++) {
    let x=0,y=0, t=step;
    for (let span=1;span<side;span*=2) {
      const rx=(t>>1)&1, ry=(t^rx)&1;
      if (!ry) {
        if (rx) { x=span-1-x; y=span-1-y; }
        const swap=x; x=y; y=swap;
      }
      x+=span*rx; y+=span*ry; t>>=2;
    }
    if (x>=w || y>=h) continue;
    if (Math.abs(lastX-x)+Math.abs(lastY-y)!==1) history.fill(0);
    lastX=x; lastY=y;
    const i=y*w+x, j=3*i;
    sourceColor(Math.round(source[j]),Math.round(source[j+1]),Math.round(source[j+2]),color);
    for (let k=0;k<3;k++) {
      let error=0;
      for (let n=0;n<16;n++) error+=history[3*((cursor+15-n)&15)+k]*weights[n];
      adjusted[k]=color[k]+error;
    }
    let best=0, distance=Infinity;
    for (let n=0;n<inks.length;n++) {
      const c=inks[n], d=(adjusted[0]-c[0])**2+(adjusted[1]-c[1])**2+(adjusted[2]-c[2])**2;
      if (d<distance) { best=n; distance=d; }
    }
    idx[i]=best;
    for (let k=0;k<3;k++) history[3*cursor+k]=color[k]-inks[best][k];
    cursor=(cursor+1)&15;
  }
}

// Four-connected flat components with predominantly high-contrast boundaries.
function graphicRegions(source,w,h) {
  const size=w*h, visited=new Uint8Array(size), mask=new Int32Array(size), queue=new Int32Array(size);
  function difference(a,b) {
    return Math.max(Math.abs(source[a]-source[b]),Math.abs(source[a+1]-source[b+1]),Math.abs(source[a+2]-source[b+2]));
  }
  for (let seed=0;seed<size;seed++) {
    if (visited[seed]) continue;
    let tail=1, boundary=0, sharp=0;
    queue[0]=seed; visited[seed]=1;
    function inspect(next,current) {
      if (difference(3*seed,3*next)<=3) {
        if (!visited[next]) {visited[next]=1;queue[tail++]=next;}
      } else {boundary++; if (difference(3*current,3*next)>=40) sharp++;}
    }
    for (let head=0;head<tail;head++) {
      const i=queue[head], x=i%w;
      if (x>0) inspect(i-1,i);
      if (x+1<w) inspect(i+1,i);
      if (i>=w) inspect(i-w,i);
      if (i+w<size) inspect(i+w,i);
    }
    if (tail>=4 && boundary>=4 && sharp>=.6*boundary) {
      for (let n=0;n<tail;n++) mask[queue[n]]=seed+1;
    }
  }
  return mask;
}

function mapPanelLightness(source, calibration) {
  const row=calibration.matrix[1], reference=row[0]+row[1]+row[2];
  const lstar=y=>y>216/24389 ? 116*Math.cbrt(y)-16 : (24389/27)*y;
  const inverse=l=>l>8 ? ((l+16)/116)**3 : l*27/24389;
  const end=id=>lstar(calibration.states.find(s=>s[0]===id && s[1]===id)[3][1]/reference);
  const black=end(0), white=end(1);
  const linear=v=>v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4;
  const srgb=v=>255*(v<=.0031308 ? 12.92*v : 1.055*v**(1/2.4)-.055);
  const c=[0,0,0];
  for (let i=0;i<source.length;i+=3) {
    for (let k=0;k<3;k++) c[k]=linear(source[i+k]/255);
    const y=(row[0]*c[0]+row[1]*c[1]+row[2]*c[2])/reference;
    const target=Math.max(0,Math.min(1,inverse(black+(white-black)*lstar(y)/100)));
    const lift=target>y;
    const scale=lift ? (1-target)/Math.max(1e-12,1-y) : target/Math.max(1e-12,y);
    for (let k=0;k<3;k++) source[i+k]=srgb(lift ? 1-scale*(1-c[k]) : c[k]*scale);
  }
}
if (typeof module !== "undefined") module.exports = convertImage;
