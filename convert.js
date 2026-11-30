"use strict";

// Self-contained so the same function can run in a Blob worker from file://.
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
if (typeof module !== "undefined") module.exports = convertImage;
