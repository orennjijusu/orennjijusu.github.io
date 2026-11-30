"use strict";

const BoardSerial = (() => {
  const text = new TextEncoder();
  function packet(seq, data) {
    const bytes = new Uint8Array(7+data.length);
    const view = new DataView(bytes.buffer);
    bytes[0]=80;
    view.setUint16(1,seq,true);
    view.setUint16(3,data.length,true);
    bytes.set(data,5);
    let sum=0;
    for (let i=1; i<bytes.length-2; i++) sum+=bytes[i];
    view.setUint16(bytes.length-2,sum & 65535,true);
    return bytes;
  }
  class Deadline extends Error {}
  class Receiver {
    constructor(reader, signal, log) {
      this.reader=reader;
      this.signal=signal;
      this.log=log;
      this.buffer=[];
      this.pending=null;
      this.abort=()=>this.fail(new Error("已取消传输，请等待设备返回空闲状态后重试"));
      signal.addEventListener("abort",this.abort);
      this.pump=this.read();
    }
    fail(error) {
      this.error=error;
      this.pending?.reject(error);
    }
    async read() {
      try {
        while (!this.closed) {
          const {value,done}=await this.reader.read();
          if (done) break;
          for (const b of value) this.buffer.push(b);
          if (this.buffer.length>16384) throw Error("串口应答超过限制，请检查波特率");
          this.pending?.resolve();
        }
        if (!this.closed) throw Error("串口已断开");
      } catch (e) { this.fail(e); }
    }
    take() {
      const b=this.buffer;
      if (!b.length) return null;
      if ([65,78,66,82].includes(b[0])) {
        if (b.length<4) return null;
        if ((b[1]^b[2])===b[3]) {
          const [tag,lo,hi]=b.splice(0,4);
          return {tag:String.fromCharCode(tag),seq:lo+(hi<<8)};
        }
      }
      const end=b.indexOf(10);
      if (end<0) return null;
      const line=String.fromCharCode(...b.splice(0,end+1)).trim();
      if (line) this.log(line);
      if (/^ERR\b/i.test(line)) throw Error(line);
      return {line};
    }
    async wait(match,ms,description) {
      const deadline=Date.now()+ms;
      while (true) {
        if (this.signal.aborted) this.abort();
        if (this.error) throw this.error;
        let event;
        while ((event=this.take())) if (match(event)) return event;
        const remaining=deadline-Date.now();
        if (remaining<=0) throw new Deadline(description+"超时");
        let timer;
        try {
          await new Promise((resolve,reject)=>{
            this.pending={resolve,reject};
            timer=setTimeout(()=>reject(new Deadline(description+"超时")),remaining);
          });
        } finally { clearTimeout(timer); this.pending=null; }
      }
    }
    async close() {
      this.closed=true;
      this.signal.removeEventListener("abort",this.abort);
      try { await this.reader.cancel(); } finally {
        await this.pump;
        this.reader.releaseLock();
      }
    }
  }

  async function send(port, profile, frame, {signal,log,progress,sleep}) {
    if (!profile.id || frame.length!==profile.bytes) throw Error("目标屏与帧长不匹配");
    const reader=port.readable.getReader();
    const receiver=new Receiver(reader,signal,log);
    let writer;
    try {
      writer=port.writable.getWriter();
      const write=async bytes=>{
        if (signal.aborted) throw Error("已取消传输");
        await writer.write(bytes);
      };
      const line=(part,ms)=>receiver.wait(e=>e.line?.includes(part),ms,part+" ");
      await write(text.encode(profile.id+"\r"));
      await line("init OK",60000);
      await write(text.encode("p\r"));
      await line("waiting for 4-byte length",5000);
      const length=new Uint8Array(4);
      new DataView(length.buffer).setUint32(0,frame.length,true);
      await write(length);
      await line("packets",30000);
      for (let pos=0,seq=0; pos<frame.length; pos+=512,seq++) {
        const block=packet(seq,frame.subarray(pos,pos+512));
        const atRefresh=pos<frame.length/2 && pos+512>=frame.length/2;
        const timeout=atRefresh ? 6000 : (pos===0 || pos+512>=frame.length ? 5000 : 1000);
        let confirmed=false;
        for (let attempt=0; attempt<4 && !confirmed; attempt++) {
          await write(block);
          let reply;
          try {
            reply=await receiver.wait(e=>e.seq===seq && ["A","N","B"].includes(e.tag),timeout,"分包应答 ");
          } catch(e) { if (!(e instanceof Deadline)) throw e; }
          if (reply?.tag==="B") {
            log("设备正在切换第二遍刷新");
            await receiver.wait(e=>e.seq===seq && e.tag==="R",30000,"切换刷新 ");
            confirmed=true;
          } else if (reply?.tag==="A") confirmed=true;
          else log("包 "+seq+" 未确认（第 "+(attempt+1)+" 次）");
        }
        if (!confirmed) throw Error("包 "+seq+" 多次未获确认");
        progress(Math.min(pos+512,frame.length),frame.length);
      }
      await line("P done",60000);
      if (sleep) {
        await write(text.encode("s\r"));
        await line("sleep",60000);
      }
    } finally {
      writer?.releaseLock();
      await receiver.close();
    }
  }
  return {packet,send};
})();
if (typeof module !== "undefined") module.exports=BoardSerial;
