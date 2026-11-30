"use strict";

// D50 data from Utils/e6_calibration.py, including its visual primary anchors.
const E6Measurement = {
  matrix: [[0.1496424525976181,0.13214640319347382,0.049079932272434235],[0.08069740235805511,0.2599647045135498,0.02197779156267643],[0.002770480699837208,0.027822881937026978,0.2621341347694397]],
  states: [
    [0,0,"#2f1e30",[0.00758927,0.00640988,0.00819097]],
    [0,3,"#bbd8df",[0.2023201,0.235567,0.2140754]],
    [0,5,"#2a389f",[0.0261141,0.0201622,0.0927638]],
    [1,1,"#fefefe",[0.33086881,0.3626399,0.2927275]],
    [2,0,"#3b266a",[0.0164546,0.0119635,0.0385905]],
    [2,2,"#fedc00",[0.24421881,0.26675248,0.02268314]],
    [2,3,"#9c8a68",[0.0909891,0.096679,0.0447441]],
    [2,5,"#3b3278",[0.0202056,0.0161455,0.0510929]],
    [3,0,"#3f2260",[0.0155927,0.0109675,0.0318194]],
    [3,1,"#731f5f",[0.03344933,0.020237,0.03129]],
    [3,2,"#701e5a",[0.0314367,0.0190516,0.0280337]],
    [3,3,"#dc0000",[0.10709816,0.05775462,0.00198282]],
    [3,4,"#701f65",[0.03289727,0.01984982,0.03559427]],
    [3,5,"#422b6c",[0.0190532,0.0142472,0.0403556]],
    [4,0,"#3c296c",[0.0173659,0.0130487,0.040375]],
    [4,1,"#415a72",[0.03000182,0.03507464,0.04746045]],
    [4,2,"#415a72",[0.0301055,0.0350542,0.0478427]],
    [4,3,"#424c72",[0.0264843,0.0274727,0.0468748]],
    [4,4,"#00be00",[0.06804454,0.13386045,0.0143265]],
    [4,5,"#34347e",[0.0202134,0.0166217,0.0559345]],
    [5,5,"#0050dc",[0.04572697,0.03658369,0.18983966]]
  ]
};

function readPanelCalibration(record, profileId) {
  if (record?.version!==1 || record.profileId!==profileId) throw Error("标定文件的版本或目标屏型不匹配。");
  const triplet=a=>Array.isArray(a) && a.length===3 && a.every(v=>Number.isFinite(v) && v>=0 && v<=2);
  const matrix=record.matrix;
  if (!Array.isArray(matrix) || matrix.length!==3 || !matrix.every(r=>triplet(r) && r.reduce((a,b)=>a+b)>0))
    throw Error("需要有效的 3 × 3 线性 RGB 到 XYZ 矩阵。");
  if (!Array.isArray(record.states) || record.states.length!==E6Measurement.states.length)
    throw Error("双帧驱动状态数量与模板不一致。");
  const states=E6Measurement.states.map(([a,b])=>{
    const s=record.states.find(v=>Array.isArray(v) && v[0]===a && v[1]===b);
    if (!s || typeof s[2]!=="string" || !/^#[0-9a-f]{6}$/i.test(s[2]) || !triplet(s[3])) throw Error("缺少驱动状态或其 RGB、XYZ 数值无效。");
    return [a,b,s[2],s[3]];
  });
  const black=states.find(s=>s[0]===0 && s[1]===0)[3][1], white=states.find(s=>s[0]===1 && s[1]===1)[3][1];
  if (black>=white || white>1.001*matrix[1].reduce((a,b)=>a+b))
    throw Error("黑点 Y 必须低于白点，且白点 Y 不能高于矩阵参考白。");
  return {version:1,profileId,matrix,states};
}
