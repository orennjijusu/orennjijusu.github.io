"use strict";

// Codes and scan order follow the six EINK_TestBoard FrameData drivers.
const EINK = (() => {
  const colors = ["#000000", "#ffffff", "#ffdc00", "#dc0000", "#00be00", "#0050dc"];
  const profiles = [
    {id:1, name:'1.54″ 黑白', w:200, h:200, colors:colors.slice(0,2), bytes:5000},
    {id:2, name:'4.2″ 黑白', w:400, h:300, colors:colors.slice(0,2), bytes:15000},
    {id:3, name:'3.97″ 四色', w:552, h:768, colors:["#000000","#ffffff","#ffff00","#ff0000"], bytes:105984},
    {id:4, name:'3.68″ E6 六色', w:528, h:792, colors, bytes:418176},
    {id:5, name:'3.98″ E6 六色', w:552, h:768, colors, bytes:423936},
    {id:6, name:'5.79″ 黑白红', w:272, h:792, colors:["#000000","#ffffff","#c80000"], bytes:54400},
  ];
  const extended = [
    [0,0,"#301e30"],[1,1,colors[1]],[2,2,colors[2]],[3,3,colors[3]],
    [4,4,colors[4]],[5,5,colors[5]],[4,0,"#161018"],[2,0,"#69232a"],
    [3,0,"#7d282a"],[3,1,"#a03737"],[3,4,"#782a2a"],[2,5,"#4b3746"],
    [3,5,"#5c2d34"],[4,5,"#3a4b46"],
  ];
  // Custom layouts pack a continuous bit stream, MSB first. Banded layouts
  // explicitly pad the last band, while the final byte of a plane is zero-filled.
  function customLayout(p) {
    const scan=p.scan || "rows", format=p.packing || "auto";
    const minBits=p.colors.length<=2 ? 1 : p.colors.length<=4 ? 2 : 4;
    const layer=format==="planes";
    const bits=layer ? 1 : format==="auto" ? minBits : Number(format);
    if (!layer && bits<minBits) throw Error("所选位深不足以表示当前色板");
    const planes=layer ? p.colors.map((c,i)=>i).filter(i=>p.colors[i].toLowerCase()!=="#ffffff") : [null];
    if (!planes.length) throw Error("分层格式至少需要一种非白色墨色");
    const count=scan==="ybands" ? p.w*8*Math.ceil(p.h/8) : scan==="xbands" ? p.h*8*Math.ceil(p.w/8) : p.w*p.h;
    const stride=Math.ceil(count*bits/8);
    return {bits,planes,stride,bytes:planes.length*stride};
  }
  function encodeCustom(p,idx) {
    const {bits,planes,stride,bytes}=customLayout(p);
    const out=new Uint8Array(bytes), {w,h}=p;
    const mapX=x=>p.flipX ? w-1-x : x, mapY=y=>p.flipY ? h-1-y : y;
    for (const [plane,color] of planes.entries()) {
      let bit=0;
      function put(x,y) {
        const v=x<w && y<h ? idx[mapY(y)*w+mapX(x)] : -1;
        const n=color===null ? Math.max(v,0) : Number(v===color);
        out[plane*stride+(bit>>3)] |= n << (8-bits-bit%8);
        bit+=bits;
      }
      switch(p.scan) {
        case "columns": case "interlace":
          for(let i=0;i<w;i++) {
            const x=p.scan==="columns" ? i : i%2 ? w-1-(i>>1) : i>>1;
            for(let y=0;y<h;y++) put(x,y);
          }
          break;
        case "ybands":
          for(let y=0;y<h;y+=8) for(let x=0;x<w;x++) for(let k=0;k<8;k++) put(x,y+k);
          break;
        case "xbands":
          for(let x=0;x<w;x+=8) for(let y=0;y<h;y++) for(let k=0;k<8;k++) put(x+k,y);
          break;
        case "split":
          for(const [start,end] of [[0,Math.ceil(w/2)],[Math.ceil(w/2),w]])
            for(let y=0;y<h;y++) for(let x=start;x<end;x++) put(x,y);
          break;
        default:
          for(let y=0;y<h;y++) for(let x=0;x<w;x++) put(x,y);
      }
    }
    if (p.negative) for(let i=0;i<bytes;i++) out[i]^=255;
    return out;
  }
  // Undo the panel's clockwise mounting rotation before its native scan or plane packing.
  function nativePixels(pixels, w, h, angle) {
    if (angle === 0) return pixels;
    if (angle === 180) return Uint8Array.from(pixels).reverse();
    if (angle !== 90 && angle !== 270) throw Error("屏幕方向须为 0°、90°、180° 或 270°");
    const native = new Uint8Array(pixels.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // In either quarter turn the displayed canvas has h columns.
        const displayIndex = angle === 90 ? x * h + (h - 1 - y) : (w - 1 - x) * h + y;
        native[y * w + x] = pixels[displayIndex];
      }
    }
    return native;
  }
  function encode(p, pixels, pairs, reversePass = false, orientation = 0) {
    const {id,w,h} = p;
    if (pixels.length !== w*h) throw Error("像素数量与屏幕尺寸不符");
    const idx = nativePixels(pixels, w, h, orientation);
    if (!id) return encodeCustom(p,idx);
    const out = new Uint8Array(p.bytes);
    let pos = 0;
    if (id === 1 || id === 2) {
      const width = id === 2 ? w / 2 : w;
      for (let left=0; left<w; left+=width) {
        for (let y=0; y<h; y++) for (let x=left; x<left+width; x+=8) {
          let byte = 0;
          for (let k=0; k<8; k++) byte = byte*2 + idx[y*w+x+k];
          out[pos++] = byte;
        }
      }
    } else if (id === 3) {
      for (let col=0; col<w; col++) {
        const x = col%2 ? w-1-(col>>1) : col>>1;
        for (let y=h-4; y>=0; y-=4) {
          let byte = 0;
          for (let k=0; k<4; k++) byte = byte*4 + idx[(y+k)*w+x];
          out[pos++] = byte;
        }
      }
    } else if (id === 4 || id === 5) {
      for (let pass=0; pass<2; pass++) {
        const phase = reversePass ? 1-pass : pass;
        for (let col=0; col<w; col++) for (let row=0; row<h; row+=2) {
          // The desktop 3.68" preset mounts the panel rotated by 180 degrees.
          const x = id === 4 ? w-1-col : col;
          const y = id === 4 ? h-1-row : row;
          const next = id === 4 ? y-1 : y+1;
          const a = idx[y*w+x], b = idx[next*w+x];
          out[pos++] = pairs ? (pairs[a][phase]<<4) | pairs[b][phase] : (a<<4) | b;
        }
      }
    } else if (id === 6) {
      for (const ink of [1,2]) for (const start of [0,392]) {
        for (let y=start; y<start+400; y+=8) for (let x=0; x<w; x++) {
          let byte = 0;
          for (let k=0; k<8; k++) byte = byte*2 + Number(idx[(y+k)*w+x] === ink);
          out[pos++] = byte;
        }
      }
    }
    if (pos !== out.length) throw Error("帧长度校验失败");
    return out;
  }
  function header(frame,w,h) {
    const hex = Array.from({length:256}, (_,n) => "0x"+n.toString(16).padStart(2,"0"));
    const rows = ["#pragma once","#include <stdint.h>","",
      "#define EINK_IMAGE_WIDTH "+w, "#define EINK_IMAGE_HEIGHT "+h,
      "static const uint8_t eink_image["+frame.length+"] = {"];
    for (let i=0; i<frame.length; i+=16) rows.push("    "+Array.from(frame.subarray(i,i+16), x=>hex[x]).join(", ")+",");
    return rows.join("\n")+"\n};\n";
  }
  return {profiles,extended,customLayout,encode,header};
})();
if (typeof module !== "undefined") module.exports = EINK;
