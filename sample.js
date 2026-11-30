"use strict";

// A reproducible landscape specimen to exercise gradients, flat inks, thin
// lines and small type even before the user chooses a local image.
function landscapeSample() {
  const canvas=document.createElement("canvas");
  canvas.width=640; canvas.height=900;
  const g=canvas.getContext("2d");
  const gradient=(y1,y2,stops)=>{
    const grad=g.createLinearGradient(0,y1,0,y2);
    for (const [pos,color] of stops) grad.addColorStop(pos,color);
    return grad;
  };
  function shape(points,fill) {
    g.fillStyle=fill; g.beginPath(); g.moveTo(...points[0]);
    for (const p of points.slice(1)) g.lineTo(...p);
    g.closePath(); g.fill();
  }
  let seed=9127;
  const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
  g.fillStyle="#f8f1df"; g.fillRect(0,0,640,900);
  g.save();g.beginPath();g.rect(23,23,594,728);g.clip();
  g.fillStyle=gradient(23,555,[[0,"#246e9a"],[.55,"#85bcc8"],[1,"#f0d6af"]]);g.fillRect(23,23,594,728);
  g.fillStyle="#ffd470";g.beginPath();g.arc(465,226,66,0,2*Math.PI);g.fill();
  shape([[0,435],[87,337],[132,348],[184,294],[235,334],[319,237],[380,304],[442,267],[483,308],[560,246],[642,359],[649,570],[0,570]],"#82a9af");
  shape([[0,500],[95,421],[143,390],[179,402],[230,342],[255,350],[307,267],[323,254],[381,341],[414,329],[463,393],[500,370],[552,408],[595,361],[650,427],[650,590],[0,590]],"#62899c");
  const peak=[[0,502],[62,471],[122,407],[144,414],[199,353],[216,363],[302,243],[316,256],[340,291],[362,320],[378,313],[433,392],[453,384],[505,435],[562,429],[640,493],[640,568],[0,568]];
  shape(peak,gradient(250,556,[[0,"#374861"],[1,"#405f72"]]));
  shape([[93,450],[122,407],[144,414],[199,353],[216,363],[302,243],[273,320],[238,354],[254,349],[209,394],[225,367],[194,381],[174,406],[155,417],[145,434],[127,422]],"#f5eedc");
  shape([[300,247],[340,291],[362,320],[378,313],[415,370],[381,339],[373,348],[351,323],[336,324],[344,338],[320,313],[307,305],[310,286],[287,310]],"#d4dedd");
  shape([[301,250],[289,302],[265,332],[281,323],[243,366],[259,333]],"#a1b5be");
  shape([[0,536],[76,505],[120,495],[176,512],[237,480],[300,502],[345,481],[409,488],[463,462],[546,482],[640,457],[640,575],[0,575]],"#436d72");
  g.fillStyle=gradient(522,751,[[0,"#a4d3cb"],[.45,"#69afaf"],[1,"#27698a"]]);g.fillRect(0,532,640,226);
  for(let i=0;i<260;i++) {
    const y=535+random()*225,x=random()*640;
    g.fillStyle=i%3 ? "#c2dfcf85" : "#25576655";
    g.fillRect(x,y,3+random()*45,1+random()*1.8);
  }
  function tree(x,y,h) {
    g.fillStyle="#193e49"; g.fillRect(x-h*.021,y-h*.9,h*.042,h*.9);
    for(let j=0;j<4;j++){
      const bottom=y-h*(.58-j*.16), half=h*(.105+j*.032);
      shape([[x,bottom-h*(.42-j*.04)],[x-half,bottom],[x+half,bottom]],"#193e49");
    }
  }
  shape([[0,516],[65,509],[139,520],[175,536],[247,541],[162,549],[95,541],[0,549]],"#264e54");
  for(let i=0;i<42;i++){const x=random()*159;tree(x,514+x*.115,7+random()*35);}
  shape([[0,689],[49,674],[103,683],[150,678],[222,699],[261,707],[311,711],[223,729],[181,739],[113,740],[88,762],[0,762]],"#245458");
  for(const [x,y,h] of [[24,695,92],[58,687,123],[83,690,81],[112,693,104],[145,691,51],[179,698,66]]) tree(x,y,h);
  g.restore();
  g.fillStyle="#213b48";g.font="bold 61px Georgia,serif";g.fillText("Alpine Lake",32,828);
  g.fillRect(34,848,571,2);
  g.font="16px Consolas,monospace";g.fillText("ALPINE LANDSCAPES",34,878);
  g.textAlign="right";g.fillText("COLOR STUDY  /  01",605,878);
  return canvas;
}
