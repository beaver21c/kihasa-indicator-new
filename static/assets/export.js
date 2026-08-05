/* 지표 데이터 엑셀 내보내기 — 화면별로 시트를 조립함(xlsx.js가 파일을 만듦).
   모든 화면이 같은 형식을 따름:
     시트1 "지표정보"  지표 메타(연도·산식·설명·출처 등 원자료 내용)
     시트2 "지표"      세로 지역(코드·시도·시군구), 가로 연도, 값
     시트3~            해당 화면에서 비교에 쓰인 결과들
   app.js 이후에 로드되며 전역 헬퍼(S, item, sggAll, regName, valAt, groupCodes,
   basisLabel, boxStats, quantile, mean)를 그대로 사용함. */
"use strict";

const XL_NOTE="자료: 보건복지부·한국보건사회연구원, 「지역사회보장지표」";
const XL_AVG ="화면의 평균은 시·군·구 단순평균(unweighted)이며 시·도 공식 소계값과 산출 방식이 다름";

const _now=()=>{ const d=new Date(), p=n=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} `+
         `${p(d.getHours())}:${p(d.getMinutes())}`; };

/* ---------- 시트1: 지표정보 ---------- */
/* extra = [[항목, 내용], ...] 화면별 추가 정보 */
function xlInfoSheet(code, extra){
  const it=item(code)||{}, rows=[["항목","내용"]];
  const add=(k,v)=>{ if(v!=null && v!=="") rows.push([k,v]); };
  add("지표명", it.name); add("지표코드", code);
  add("구분", it.kind);
  add("영역", it.area? `${it.area}. ${it.area_name||""}`.trim() : "");
  add("단위", it.unit); add("산식", it.formula); add("설명", it.desc);
  add("출처", it.source); add("활용", it.usage);
  const ys=it.years_sgg||[];
  add("시·군·구 수록 연도", ys.length? `${ys[0]}~${ys.at(-1)} (${ys.length}개년)` : "");
  add("수록 연도 목록", ys.join(", "));
  (extra||[]).forEach(([k,v])=>add(k,v));
  rows.push([]);
  add("내려받은 시각", _now());
  add("데이터 기준", (S.cat&&S.cat.generated_at||"").slice(0,10));
  add("주의", XL_AVG); add("자료", XL_NOTE);
  return {name:"지표정보", rows};
}

/* ---------- 시트2: 지표(지역 × 연도) ---------- */
/* getVal(regionCode, year) → 값 */
function xlMatrixSheet(name, years, getVal, opt){
  const o=opt||{};
  const regs=(o.regions)||S.regions;
  const rows=[["지역코드","구분","시·도","시·군·구","7대유형",...years.map(y=>`${y}년`)]];
  regs.forEach(r=>{
    const t7=(S.cat.type7_labels||{})[r.type7]||"";
    rows.push([r.code, r.level, r.sido, r.sigungu||"", t7,
      ...years.map(y=>{ const v=getVal(r.code,y); return v==null?"":v; })]);
  });
  return {name, rows};
}

/* ---------- 비교집단 통계 시트 ---------- */
function xlStatSheet(name, header, statRows){
  return {name, rows:[header, ...statRows]};
}

/* 한 지표(공식 지표·구성데이터)의 표준 내보내기 —
   지역별 지표 현황 / 맞춤형 지표 구성 행의 [data저장] 버튼이 사용함 */
async function exportIndicator(code, year, region, basis){
  const sr=await getSeries(code), it=item(code)||{};
  const grp=groupCodes(basis, region);
  const grpSet=new Set(grp);
  const vals=grp.map(c=>valAt(sr,c,year)).filter(v=>v!=null).sort((a,b)=>a-b);
  const stt=boxStats(vals), sv=valAt(sr,region,year);

  // 전국·비교집단 순위(내림차순)
  const sgg=sggAll();
  const nat=sgg.map(r=>({c:r.code,v:valAt(sr,r.code,year)})).filter(x=>x.v!=null)
    .sort((a,b)=>b.v-a.v);
  const inGrp=nat.filter(x=>grpSet.has(x.c));
  const rankOf=(arr,c)=>{ const i=arr.findIndex(x=>x.c===c); return i<0?"":i+1; };

  const sheets=[
    xlInfoSheet(code,[
      ["기준 연도", year],
      ["선택 지역", `${region} ${regName(region)}`],
      ["비교 기준", basisLabel(basis)],
      ["비교집단 규모(n)", stt?stt.n:0],
      ["선택 지역 값", sv==null?"(결측)":sv],
      ["전국 순위", sv==null?"":`${rankOf(nat,region)} / ${nat.length}`],
      ["비교집단 내 순위", sv==null?"":`${rankOf(inGrp,region)} / ${inGrp.length}`],
    ]),
    xlMatrixSheet("지표", sr.years, (c,y)=>valAt(sr,c,y)),
  ];

  if(stt) sheets.push(xlStatSheet("비교집단_통계",
    ["구분","값"],
    [["기준 연도",year],["비교 기준",basisLabel(basis)],["대상 지역 수(n)",stt.n],
     ["최솟값(Min)",stt.min],["1사분위(Q1)",stt.q1],["평균",stt.avg],
     ["3사분위(Q3)",stt.q3],["최댓값(Max)",stt.max],
     ["선택 지역 값", sv==null?"(결측)":sv]]));

  // 비교집단에 속한 지역별 값·순위
  const gRows=grp.map(c=>{
    const v=valAt(sr,c,year);
    return [c, regName(c), v==null?"":v, v==null?"":rankOf(inGrp,c),
            v==null?"":rankOf(nat,c), c===region?"◆ 선택 지역":""];
  }).sort((a,b)=>(a[3]||9e9)-(b[3]||9e9));
  sheets.push({name:"비교집단_지역값",
    rows:[["지역코드","지역명",`${year}년 값`,"비교집단 내 순위","전국 순위","비고"],...gRows]});

  downloadXlsx(`${it.name||code}_${regName(region)}_${year}.xlsx`, sheets);
}

/* 연도별 추이 분석 — 화면에 그려진 구성 그대로 */
async function exportTrend(code, y0, y1){
  const sr=await getSeries(code), it=item(code)||{};
  const years=sr.years.filter(y=>y>=y0&&y<=y1);
  const multi=S.tMode==="multi";
  const picked=multi?S.tRegions:[S.tRegion];
  const sheets=[
    xlInfoSheet(code,[
      ["분석 기간", `${y0}~${y1}`],
      ["비교 모드", multi?"복수 지역 직접 비교":"단일 지역 vs 비교집단"],
      ["대상 지역", picked.map(c=>`${c} ${regName(c)}`).join(" / ")],
      ...(multi?[]:[["비교 기준", basisLabel(S.tBasis)]]),
      ["전국 평균 기준선", S.tNat?"표시":"미표시"],
    ]),
    xlMatrixSheet("지표", sr.years, (c,y)=>valAt(sr,c,y)),
  ];

  // 화면에 그린 지역들의 기간 내 값
  sheets.push({name:"선택지역_추이",
    rows:[["지역코드","지역명",...years.map(y=>`${y}년`)],
      ...picked.filter(Boolean).map(c=>[c, regName(c),
        ...years.map(y=>{const v=valAt(sr,c,y); return v==null?"":v;})])]});

  // 비교집단 연도별 분포(단일 지역 모드) / 전국 평균
  if(!multi && S.tRegion){
    const grp=groupCodes(S.tBasis, S.tRegion);
    sheets.push({name:"비교집단_연도별통계",
      rows:[["연도","대상 지역 수(n)","최솟값","Q1","평균","Q3","최댓값"],
        ...years.map(y=>{
          const a=grp.map(c=>valAt(sr,c,y)).filter(v=>v!=null).sort((x,z)=>x-z);
          const s=boxStats(a);
          return s?[y,s.n,s.min,s.q1,s.avg,s.q3,s.max]:[y,0,"","","","",""];
        })]});
  }
  if(S.tNat){
    const all=sggAll().map(r=>r.code);
    sheets.push({name:"전국평균",
      rows:[["연도","전국 시·군·구 단순평균","대상 지역 수(n)"],
        ...years.map(y=>{
          const a=all.map(c=>valAt(sr,c,y)).filter(v=>v!=null);
          return [y, a.length?mean(a):"", a.length];
        })]});
  }
  downloadXlsx(`추이_${it.name||code}_${y0}-${y1}.xlsx`, sheets);
}

/* ---------- 데이터 기반 신규지표(빌더) ----------
   카탈로그에 없는 지표이므로 지표정보에 산식·구성 변수를 직접 채움.
   kind: "cmp"(지역 비교) | "trend"(추이) | "map"(지도) */
function xlBuiltInfo(bb, extra){
  const rows=[["항목","내용"]];
  const add=(k,v)=>{ if(v!=null&&v!=="") rows.push([k,v]); };
  add("지표명", bb.name); add("구분", "이용자 정의 지표(비공식)");
  add("단위", bb.unit); add("산식", bb.formula);
  add("분자", (B.num||[]).map(c=>`${item(c)?.name||c} [${c}]`).join(" + "));
  add("분모", B.den? `${item(B.den)?.name||B.den} [${B.den}]` : "(없음)");
  add("계수", coefLabel(B.coef));
  add("산출 가능 연도", bb.years.length? `${bb.years[0]}~${bb.years.at(-1)} (${bb.years.length}개년)`:"");
  add("연도 목록", bb.years.join(", "));
  (extra||[]).forEach(([k,v])=>add(k,v));
  rows.push([]);
  add("주의", "공식 지표가 아니며 이용자가 정의한 산식으로 계산된 값임");
  add("내려받은 시각", _now());
  add("데이터 기준", (S.cat&&S.cat.generated_at||"").slice(0,10));
  add("자료", XL_NOTE);
  return {name:"지표정보", rows};
}
/* 산출값 행렬(지역 × 연도) — 시군구만 값이 있음 */
function xlBuiltMatrix(bb){
  const sgg=sggAll();
  return {name:"지표",
    rows:[["지역코드","시·도","시·군·구","7대유형",...bb.years.map(y=>`${y}년`)],
      ...sgg.map(r=>[r.code, r.sido, r.sigungu||"",
        (S.cat.type7_labels||{})[r.type7]||"",
        ...bb.years.map((_,i)=>{ const v=(bb.values[r.code]||[])[i]; return v==null?"":v; })])]};
}
/* 원자료(분자·분모로 쓰인 변수)를 시트로 덧붙임 — 검산용 */
async function xlSourceSheets(bb){
  const codes=[...(B.num||[]), ...(B.den?[B.den]:[])];
  const out=[];
  for(const c of codes){
    const sr=await getSeries(c);
    out.push(xlMatrixSheet(`원자료_${c}`, sr.years, (rc,y)=>valAt(sr,rc,y),
      {regions:sggAll()}));
  }
  return out;
}
async function exportBuilt(kind, ctx){
  const bb=B.built; if(!bb) return;
  const base=[xlBuiltInfo(bb, ctx.info||[]), xlBuiltMatrix(bb)];
  const sheets=base.concat(ctx.sheets||[], await xlSourceSheets(bb));
  downloadXlsx(`${ctx.prefix}_${bb.name||"이용자정의지표"}.xlsx`, sheets);
}

/* 지역별 현황 지도 — 표시된 지역·계급 구간 포함 */
async function exportMap(code, year, region, basis, viewRows, brk, method, kLabel){
  const sr=await getSeries(code), it=item(code)||{};
  const grp=groupCodes(basis, region), grpSet=new Set(grp);
  const sgg=sggAll();
  const nat=sgg.map(r=>({c:r.code,v:valAt(sr,r.code,year)})).filter(x=>x.v!=null)
    .sort((a,b)=>b.v-a.v);
  const inGrp=nat.filter(x=>grpSet.has(x.c));
  const rankOf=(arr,c)=>{ const i=arr.findIndex(x=>x.c===c); return i<0?"":i+1; };
  const sv=valAt(sr,region,year);

  const sheets=[
    xlInfoSheet(code,[
      ["기준 연도", year],
      ["나의 지역", `${region} ${regName(region)}`],
      ["나의 지역 값", sv==null?"(결측)":sv],
      ["비교 기준", basisLabel(basis)],
      ["전국 순위", sv==null?"":`${rankOf(nat,region)} / ${nat.length}`],
      ["비교집단 내 순위", sv==null?"":`${rankOf(inGrp,region)} / ${inGrp.length}`],
      ["지도 표시 지역 수", viewRows.length],
      ["분류 방식", method], ["계급 수", kLabel],
    ]),
    xlMatrixSheet("지표", sr.years, (c,y)=>valAt(sr,c,y)),
    {name:"지도_표시값",
     rows:[["지역코드","지역명",`${year}년 값`,"계급","전국 순위","비고"],
       ...viewRows.map(r=>[r.code, r.name, r.v==null?"":r.v,
         r.v==null?"(값 없음)":classIdx(r.v,brk)+1,
         r.v==null?"":rankOf(nat,r.code), r.code===region?"◆ 나의 지역":""])]},
    {name:"계급구간",
     rows:[["계급","상한값","해당 지역 수"],
       ...brk.map((b,i)=>[i+1, b,
         viewRows.filter(r=>r.v!=null&&classIdx(r.v,brk)===i).length])]},
  ];
  downloadXlsx(`지도_${it.name||code}_${year}.xlsx`, sheets);
}
