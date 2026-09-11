/* 맞춤형 지표 생성(빌더) — app.js 이후 로드, 전역 헬퍼 재사용
   구성: (분자 합산) ÷ (분모) × 계수 → 미리보기 → 추이·지도 → URL 공유 */
"use strict";

const B={ num:[], den:null, coef:1, name:"", unit:"", built:null, trRegions:[] };
const B_MAXR=5;                                   // 추이에 겹쳐볼 수 있는 지역 수
/* 계수 표기는 배수만 표시함(천 명당·백분율 등 해석 문구는 붙이지 않음 —
   같은 배수라도 분모에 따라 의미가 달라져 오해 소지가 있음) */
const COEFS=[["×1",1],["×100",100],["×1,000",1000],
  ["×100,000",100000],["÷1,000",0.001],["÷1,000,000",0.000001]];
const coefLabel=k=>(COEFS.find(c=>c[1]===k)||["×"+k])[0];

/* ---------- 가용연도 유틸 ---------- */
const yrsOf=code=>(item(code)?.years_sgg)||[];
function interYears(codes){
  if(!codes.length) return S.cat.years.slice();
  let s=new Set(yrsOf(codes[0]));
  codes.slice(1).forEach(c=>{ const t=new Set(yrsOf(c)); s=new Set([...s].filter(y=>t.has(y))); });
  return [...s].sort((a,b)=>a-b);
}
function yearsBadge(ys){
  if(!ys.length) return "없음";
  const mn=ys[0], mx=ys.at(-1), all=S.cat.years;
  if(ys.length===all.length) return "전기간";
  if(ys.length===mx-mn+1) return mn===mx?`${mn}만`:`${mn}~${mx}`;
  return `${mn}~${mx}(${ys.length}개년)`;
}

/* ---------- 표시 자릿수(소수점 포함, 쉼표 제외) ---------- */
function dispLen(v){
  if(v==null||!isFinite(v)) return 0;
  const a=Math.abs(v); let s;
  if(a>=1000||Number.isInteger(v)) s=Math.round(a).toString();
  else if(a>=1) s=a.toFixed(2);
  else s=a.toPrecision(3);
  if(s.includes(".")) s=s.replace(/0+$/,"").replace(/\.$/,"");
  if(s.includes("e")) s=Math.round(a).toString();
  return s.length+(v<0?1:0);
}

/* ---------- 계산 엔진(순수) ---------- */
function computeCustom(num, den, coef, sm){
  const years=interYears(den?[...num,den]:num);
  const values={}, reasons={};
  for(const r of sggAll()){
    const va=[], ra=[];
    for(const y of years){
      let s=0, nd=false;
      for(const c of num){ const v=valAt(sm[c],r.code,y);
        if(v==null){ nd=true; break; } s+=v; }
      if(nd){ va.push(null); ra.push("nd"); continue; }
      if(den){
        const d=valAt(sm[den],r.code,y);
        if(d==null){ va.push(null); ra.push("nd"); continue; }
        if(d===0){ va.push(null); ra.push("dz"); continue; }
        s=s/d;
      }
      va.push(s*coef); ra.push(null);
    }
    values[r.code]=va; reasons[r.code]=ra;
  }
  return {years, values, reasons};
}
function statsAt(cc, yi){
  const valid=[]; let nd=0, dz=0;
  for(const r of sggAll()){
    const v=cc.values[r.code][yi], rs=cc.reasons[r.code][yi];
    if(v!=null) valid.push(v); else if(rs==="dz") dz++; else nd++;
  }
  valid.sort((a,b)=>a-b);
  return {valid, nd, dz};
}
const maxAbsAll=cc=>Math.max(0,...Object.values(cc.values).flat()
  .filter(v=>v!=null).map(Math.abs));

/* ---------- 변수 목록 ---------- */
function bList(){
  const box=$("#b-list"); box.innerHTML="";
  const q=($("#b-q").value||"").trim(), area=$("#b-area").value;
  const sel=[...B.num, ...(B.den?[B.den]:[])];
  const I=sel.length?new Set(interYears(sel)):null;
  const rows=S.cat.items.filter(i=>(area==="ALL"||i.area===area))
    .filter(i=>!q||i.name.includes(q)||i.code.toLowerCase().includes(q.toLowerCase()));
  rows.forEach(i=>{
    const ys=i.years_sgg, comm=I?ys.filter(y=>I.has(y)):ys;
    const off=I&&!comm.length;
    const cls= ys.length===S.cat.years.length?"yb-full":(ys.length===1?"yb-one":"yb-part");
    const lb=el("label", off?"boff":null);
    lb.draggable=!off;
    lb.ondragstart=e=>{ e.dataTransfer.setData("text/plain",i.code);
      e.dataTransfer.effectAllowed="copy"; };
    const badge=off?`<span class="yb yb-off">공통 연도 없음</span>`
      :`<span class="yb ${cls}">${yearsBadge(ys)}</span>`+
       (I&&comm.length<ys.length?` <span class="yb yb-part">공통 ${yearsBadge(comm)}</span>`:"");
    lb.append(el("span",null,
      `${i.name} <span class="cd">${i.code}${i.unit?` · ${i.unit}`:""}</span><br>${badge}`));
    const bt=el("span","badd");
    const b1=el("button",null,"분자+"), b2=el("button",null,"분모");
    b1.type=b2.type="button"; b1.disabled=b2.disabled=off;
    b1.onclick=()=>place(i.code,"num"); b2.onclick=()=>place(i.code,"den");
    bt.append(b1,b2); lb.append(bt);
    box.append(lb);
  });
  if(!rows.length) box.append(el("div",null,"조건에 맞는 항목이 없다."));
}

/* ---------- 슬롯 배치 ---------- */
function place(code, slot){
  const sel=[...B.num, ...(B.den?[B.den]:[])];
  const cand= slot==="num" ? [...new Set([...B.num,code]), ...(B.den?[B.den]:[])]
                           : [...B.num, code];
  if(sel.length && !interYears([...new Set(cand)]).length)
    return alert("이 데이터를 추가하면 공통 연도가 없어 조합할 수 없다.");
  if(slot==="num"){ if(!B.num.includes(code)) B.num.push(code); }
  else B.den=code;
  refresh();
}
function unplace(code, slot){
  if(slot==="num") B.num=B.num.filter(c=>c!==code); else B.den=null;
  refresh();
}
function slotChips(){
  const nb=$("#b-num"), db=$("#b-den");
  nb.innerHTML= B.num.length?"":`<span class="ph">여기에 드래그 (합산 가능)</span>`;
  B.num.forEach(c=>{ const ch=el("span","vchip",
      `${item(c).name}<span class="x">×</span>`);
    ch.querySelector(".x").onclick=()=>unplace(c,"num"); nb.append(ch); });
  db.innerHTML= B.den?"":`<span class="ph">여기에 드래그 (없으면 합계 지표)</span>`;
  if(B.den){ const ch=el("span","vchip",
      `${item(B.den).name}<span class="x">×</span>`);
    ch.querySelector(".x").onclick=()=>unplace(B.den,"den"); db.append(ch); }
}

/* ---------- 미리보기(실시간) ---------- */
let bSeq=0;
async function refresh(){
  const seq=++bSeq;                                       // 조기 종료 경로도 이전 호출을 무효화함
  slotChips(); bList(); $("#b-results").style.display="none"; B.built=null;
  const codes=[...B.num, ...(B.den?[B.den]:[])];
  const pv=$("#b-prev"), wn=$("#b-warn");
  if(!B.num.length){ pv.innerHTML=`<span class="cd">분자에 1개 이상 배치하면 미리보기가 표시된다.</span>`;
    wn.style.display="none"; $("#b-go").disabled=true; return; }
  const years=interYears(codes);
  if(!years.length){ pv.innerHTML=`<b style="color:${RED}">공통 연도 없음</b> — 조합 불가`;
    wn.style.display="none"; $("#b-go").disabled=true; return; }
  pv.innerHTML=`<span class="cd">계산 중…</span>`;
  let sm;
  try{ const arr=await Promise.all(codes.map(getSeries));
    sm=Object.fromEntries(arr.map(s=>[s.code,s])); }
  catch(e){ if(seq===bSeq) pv.textContent="데이터 로드 오류: "+e.message; return; }
  if(seq!==bSeq) return;                                  // 최신 상태만 반영
  B.coef=parseFloat($("#b-coef").value);
  const cc=computeCustom(B.num,B.den,B.coef,sm);
  const yi=cc.years.length-1, {valid,nd,dz}=statsAt(cc,yi);
  const u=$("#b-unit").value.trim();
  const st= valid.length
    ? `평균 <b>${fmt(mean(valid),u)}</b> · 중앙값 ${fmt(quantile(valid,.5),u)} · `+
      `범위 ${fmt(valid[0],u)} ~ ${fmt(valid.at(-1),u)}`
    : `<b style="color:${RED}">유효 값 없음</b>`;
  pv.innerHTML=
    `가용 연도 <b>${yearsBadge(cc.years)}</b> · 기준 ${cc.years[yi]}년<br>${st}<br>`+
    `유효 <b>${valid.length}</b>/229 · 데이터 없음 ${nd} · 산출 불가(분모 0) ${dz}`;
  // 자릿수 경고(경고형: 진행 차단하지 않음)
  const L=dispLen(maxAbsAll(cc));
  if(L>10){
    const raw=maxAbsAll(cc)/B.coef;
    const cand=COEFS.filter(c=>dispLen(raw*c[1])<=10).sort((a,b)=>b[1]-a[1])[0];
    wn.style.display="block";
    wn.innerHTML=`⚠ 최대값 표시 자릿수 ${L}자로 10자 초과 — 그래프·지도의 축·범례 판독성이
      떨어질 수 있음.`+(cand?` 권장: <b>${cand[0]}</b> 적용 시 ${dispLen(raw*cand[1])}자
      <button type="button" id="b-fix">적용</button>`:"");
    const fx=$("#b-fix"); if(fx) fx.onclick=()=>{ $("#b-coef").value=String(cand[1]); refresh(); };
  } else wn.style.display="none";
  B.built={years:cc.years, values:cc.values, reasons:cc.reasons,
    name:($("#b-name").value.trim()||autoName()), unit:u, formula:formulaText()};
  $("#b-go").disabled=false;
}
const autoName=()=>{
  const n=B.num.map(c=>item(c).name).join("+");
  return (B.den?`${n} / ${item(B.den).name}`:n).slice(0,40); };
const formulaText=()=>
  `(${B.num.map(c=>`${item(c).name}[${c}]`).join(" + ")})`+
  (B.den?` ÷ ${item(B.den).name}[${B.den}]`:"")+` ${coefLabel(B.coef)}`;

/* ---------- 결과: 지역 비교 (지역맞춤 화면과 동일 구성) ---------- */
function bCompare(){
  const bb=B.built; if(!bb) return;
  const host=$("#b-cmp"); host.innerHTML="";
  const yi=Math.min(+$("#b-c-year").value||0, bb.years.length-1);
  const year=bb.years[yi], rg=$("#b-sgg").value, basis=$("#b-basis").value;
  const showVal=$("#b-c-val").checked, size=S.fs.bcmp;
  $("#b-cmp-head").innerHTML=reportHead(rg,year,basis,"이용자 정의 지표")+legendHTML();

  const grp=groupCodes(basis,rg);
  const vals=grp.map(c=>(bb.values[c]||[])[yi]).filter(v=>v!=null).sort((a,b)=>a-b);
  const stt=boxStats(vals), sv=(bb.values[rg]||[])[yi];

  const row=el("div","indRow");
  const c1=el("div","c-nm");
  c1.append(el("div","nm", bb.name||"(이름 없음)"));
  c1.append(el("div","un",
    `단위: ${bb.unit||"–"} <span class="dim">· ${bb.formula}</span>`));
  const c2=el("div","c-vl");
  c2.append(el("div","big", fmtRef(sv)));
  c2.append(el("div","avg", `평균 <b>${fmtRef(stt&&stt.avg)}</b>`));
  const c3=el("div","c-pl");
  row.append(c1,c2,c3); host.append(row);

  if(!stt){ c3.append(el("div","nostat",`${year}년 비교집단 유효 값 없음`)); return; }
  const pd=el("div"); c3.append(pd);
  pd.style.width="100%";
  pd.style.height=(78+(showVal?Math.round((size||9)*1.6):0)*2)+"px";
  c3.append(el("div","dist",
    `<span>Min ${fmtRef(stt.min)}</span><span>Q1 ${fmtRef(stt.q1)}</span>`+
    `<span>평균 ${fmtRef(stt.avg)}</span><span>Q3 ${fmtRef(stt.q3)}</span>`+
    `<span>Max ${fmtRef(stt.max)}</span><span>N ${stt.n}</span>`));
  Plotly.newPlot(pd, boxTraces(stt,sv,regName(rg),showVal,size),
    boxLayout(stt,showVal,size), BOXCFG);
}

/* 추이 비교 지역 칩 */
function bTrChips(){
  const host=$("#b-tr-chips"); if(!host) return;
  host.innerHTML="";
  B.trRegions.forEach(c=>{
    const ch=el("span","chip on",`${regName(c)}<span class="x">×</span>`);
    ch.onclick=()=>{ B.trRegions=B.trRegions.filter(x=>x!==c);
      bTrChips(); if(B.built) bTrend(); };
    host.append(ch);
  });
}

/* ---------- 결과: 추이 ---------- */
function bTrend(){
  const bb=B.built, yrs=bb.years;
  // 비교집단은 사이드바의 [나의 지역 · 비교 기준]을 따름(지역중심 탭과 동일 기준)
  const myRg=$("#b-sgg").value, basis=$("#b-basis").value;
  const grp=groupCodes(basis, myRg);
  const per=yrs.map((_,i)=>{ const a=[];
    for(const c of grp){ const v=(bb.values[c]||[])[i]; if(v!=null) a.push(v); }
    return a.sort((x,y)=>x-y); });
  const tr=[];
  if($("#b-tr-band").checked){
    tr.push({type:"scatter",x:yrs,y:per.map(a=>quantile(a,.75)),line:{width:0},
      hoverinfo:"skip",showlegend:false});
    tr.push({type:"scatter",x:yrs,y:per.map(a=>quantile(a,.25)),line:{width:0},
      fill:"tonexty",fillcolor:"rgba(0,69,124,.13)",name:"Q1~Q3 밴드",hoverinfo:"skip"});
  }
  tr.push({type:"scatter",mode:"lines+markers",x:yrs,y:per.map(mean),
    name:`${basisLabel(basis)} 평균(단순)`,line:{color:REFC.avg,width:2.4},marker:{size:6}});
  // 비교선: 기본은 나의 지역, 추가로 다른 시군구를 하나 더 겹쳐볼 수 있음
  tr.push({type:"scatter",mode:"lines+markers",x:yrs,
    y:yrs.map((_,i)=>(bb.values[myRg]||[])[i]),name:`◆ ${regName(myRg)}`,
    line:{color:REFC.target,width:2.6},marker:{size:7,color:REFC.target}});
  // 추가 비교 지역(최대 5) — 연도별 추이 탭과 같은 방식
  B.trRegions.filter(c=>c!==myRg).forEach((c,i)=>tr.push({type:"scatter",
    mode:"lines+markers",x:yrs,y:yrs.map((_,j)=>(bb.values[c]||[])[j]),name:regName(c),
    line:{color:PAL[i%PAL.length],width:2.1,dash:"dashdot"},
    marker:{size:6,color:PAL[i%PAL.length]}}));
  const layout={height:344, margin:{l:56,r:16,t:8,b:96},
    font:{family:"Noto Sans KR",size:11.5},
    xaxis:{dtick:1,gridcolor:"#eef1f5"},
    yaxis:{title:{text:bb.unit||"",font:{size:11}},gridcolor:"#eef1f5",
      zeroline:false,hoverformat:",.2f"},
    legend:{orientation:"h",y:-.2,font:{size:10.5}}, hovermode:"x unified",
    paper_bgcolor:"rgba(0,0,0,0)", plot_bgcolor:"rgba(0,0,0,0)",
    annotations:[{xref:"paper",yref:"paper",x:0,y:-.46,showarrow:false,xanchor:"left",
      font:{size:9.5,color:"#8a94a3"},
      text:`이용자 정의 지표(비공식) · 산식: ${bb.formula} · 결측 연도는 선 단절로 표시`}]};
  const showVal=$("#b-tr-val").checked, fz=S.fs.btrend;
  if(showVal){ layout.margin.t=10+Math.round(fz*1.3);
               layout.height=344+Math.round(fz*2.2); }
  Plotly.newPlot("b-trend",withValues(tr,showVal,fz),layout,{...PLOTCFG,
    toImageButtonOptions:{...PLOTCFG.toImageButtonOptions,filename:`맞춤지표_추이_${bb.name}`}});
}

/* ---------- 결과: 지도 ---------- */
let bMapSeq=0;                                            // 비동기 렌더 경합 방지(refresh와 동일)
async function bMap(){
  const seq=++bMapSeq;
  const bb=B.built;
  const yi=+$("#b-m-year").value, method=$("#b-m-method").value,
        k=+$("#b-m-k").value, rev=$("#b-m-rev").value==="1",
        pal=$("#b-m-pal").value, lblMode=$("#b-m-label").value;
  let geo; try{ geo=await getGeo(); }
  catch(e){ if(seq===bMapSeq) $("#b-msub").textContent="경계 로드 오류: "+e.message; return; }
  if(seq!==bMapSeq) return;                               // 더 늦게 호출된 렌더가 있으면 버림
  // 표시 범위·배경은 지도 탭과 동일 체계를 사용함
  const myRg=$("#b-sgg").value, basis=$("#b-basis").value,
        vmode=$("#b-m-view").value, onBase=$("#b-m-base").value==="osm";
  const grpSet=new Set(groupCodes(basis, myRg));
  const vSet=new Set(viewCodes(vmode, myRg));
  const all=sggAll().map(r=>({code:r.code, name:`${r.sido} ${r.sigungu}`,
    short:r.sigungu, v:bb.values[r.code][yi], rs:bb.reasons[r.code][yi]}));
  let rows=all.filter(r=>vSet.has(r.code)); if(!rows.length) rows=all;
  const has=rows.filter(r=>r.v!=null),
        nd=rows.filter(r=>r.v==null&&r.rs!=="dz"),
        dz=rows.filter(r=>r.rs==="dz");
  if(!has.length){ $("#b-msub").textContent=`${bb.years[yi]}년 · 유효 값 없음`;
    Plotly.purge("b-mplot"); $("#b-mlegend").innerHTML=""; return; }
  const brk=classBreaks(has.map(r=>r.v),method,k), cols=rampColors(brk.length,rev,pal);
  const cs=cols.flatMap((c,i)=>[[i/cols.length,c],[(i+1)/cols.length,c]]);
  const CT=choroType(onBase);
  const op=onBase?{marker:{line:{color:"#fff",width:.6},opacity:.78}}
                 :{marker:{line:{color:"#fff",width:.5}}};
  const data=[];
  const grayLayer=(rs,col,lab)=>({type:CT,geojson:geo,
    locations:rs.map(r=>r.code),z:rs.map(()=>0),
    colorscale:[[0,col],[1,col]],showscale:false, ...op,
    customdata:rs.map(r=>[r.name]),
    hovertemplate:`%{customdata[0]}<br>${lab}<extra></extra>`});
  if(nd.length) data.push(grayLayer(nd,"#e6eaef","데이터 없음"));
  if(dz.length) data.push(grayLayer(dz,"#c9ced6","산출 불가(분모 0)"));
  data.push({type:CT,geojson:geo,locations:has.map(r=>r.code),
    z:has.map(r=>classIdx(r.v,brk)),zmin:-.5,zmax:cols.length-.5,
    colorscale:cs,showscale:false, ...op,
    customdata:has.map(r=>[r.name,fmt(r.v,bb.unit)]),
    hovertemplate:"%{customdata[0]}<br>%{customdata[1]}<extra></extra>"});
  // 라벨(지역명·값)
  const lblRows=[
    ...has.map(r=>({code:r.code, short:r.short, vTxt:fmt(r.v,bb.unit),
                    fill:cols[classIdx(r.v,brk)]})),
    ...(lblMode==="name"||lblMode==="both"
        ? [...nd,...dz].map(r=>({code:r.code, short:r.short, vTxt:"", fill:"#e6eaef"})) : [])];
  const lt=mapLabelTrace(geo, lblRows, lblMode, S.fs.bmap, onBase);
  if(lt) data.push(lt);
  // 나의 지역 강조
  const mine=rows.find(r=>r.code===myRg);
  if(mine) data.push({type:CT,geojson:geo,locations:[myRg],
    z:[mine.v!=null?classIdx(mine.v,brk):0],zmin:-.5,zmax:cols.length-.5,
    colorscale:mine.v!=null?cs:[[0,"#e6eaef"],[1,"#e6eaef"]],showscale:false,
    marker:{line:{color:REFC.target,width:2.6}, ...(onBase?{opacity:.9}:{})},
    customdata:[[mine.name,fmt(mine.v,bb.unit)]],
    hovertemplate:"%{customdata[0]}<br>%{customdata[1]}<extra></extra>"});
  const layout=mapBaseLayout(onBase, geo, rows.map(r=>r.code), 600);
  layout.margin={l:0,r:0,t:6,b:34};
  layout.annotations=[{xref:"paper",yref:"paper",x:0,y:-.02,showarrow:false,
    xanchor:"left", font:{size:9.5,color:"#8a94a3"},
    text:`이용자 정의 지표(비공식) · 산식: ${bb.formula}`}];
  // 배경 지도 모드는 타일 로딩까지 기다리므로 범례·부제를 먼저 그림
  const gdP=Plotly.newPlot("b-mplot",data,layout,
    {...PLOTCFG, topojsonURL:"assets/topojson/",
     toImageButtonOptions:{...PLOTCFG.toImageButtonOptions,
       filename:`맞춤지표_지도_${bb.years[yi]}`}});
  const cnt=cols.map((_,i)=>has.filter(r=>classIdx(r.v,brk)===i).length);
  let lo=Math.min(...has.map(r=>r.v));
  $("#b-mlegend").innerHTML=`<div class="mapLegend">`+cols.map((c,i)=>{
    const hi=brk[i], lab=`${fmt(lo,"")} ~ ${fmt(hi,"")}`; lo=hi;
    return `<span class="it"><span class="sw" style="background:${c}"></span>${lab}
      <span class="cd">(${cnt[i]})</span></span>`;}).join("")+
    (nd.length?`<span class="it"><span class="sw" style="background:#e6eaef"></span>
      데이터 없음 <span class="cd">(${nd.length})</span></span>`:"")+
    (dz.length?`<span class="it"><span class="sw" style="background:#c9ced6"></span>
      산출 불가 <span class="cd">(${dz.length})</span></span>`:"")+`</div>`;
  const mtd={jenks:"자연분류(Fisher–Jenks)",quantile:"등분위",equal:"등간격"}[method];
  const vLab=(VIEW_OPTS.find(o=>o[0]===vmode)||[,""])[1];
  $("#b-msub").textContent=
    `${bb.years[yi]}년 · ◆ ${regName(myRg)} · 표시 ${vLab}(${rows.length}) · `+
    `${basisLabel(basis)} 비교 · ${mtd} ${cols.length}계급 · 유효 ${has.length}/${rows.length}`;
  const gd=await gdP;
  if(seq!==bMapSeq) return;                               // 이전 호출의 클릭 핸들러 중복 등록 방지
  gd.on("plotly_click",ev=>{
    const p=ev.points?.[0], v=has.find(r=>r.code===p?.location); if(!v) return;
    const rank=[...has].sort((a,b)=>b.v-a.v).findIndex(r=>r.code===v.code)+1;
    $("#b-minfo").innerHTML=`<b style="color:${RED}">${v.name}</b> — ${fmt(v.v,bb.unit)}
      · ${basisLabel(basis)} 내 ${rank}위/${has.length} (내림차순)`; });
}

/* ---------- 생성·공유·복원 ---------- */
function bGo(){
  if(!B.built) return;
  B.built.name=($("#b-name").value.trim()||autoName());
  B.built.unit=$("#b-unit").value.trim();
  $("#b-results").style.display="";
  $("#b-rtitle").innerHTML=`${B.built.name}${B.built.unit?
    ` <span class="meta">(${B.built.unit})</span>`:""}
    <span class="unoff">이용자 정의(비공식)</span>`;
  [["#b-m-year"],["#b-c-year"]].forEach(([id])=>{
    const sel=$(id); sel.innerHTML="";
    B.built.years.forEach((y,i)=>sel.add(new Option(y+"년",i)));
    sel.value=String(B.built.years.length-1);
  });
  bCompare(); bTrend(); bMap();
  $("#b-results").scrollIntoView({behavior:"smooth"});
}
function shareURL(){
  const st={n:B.num,d:B.den,k:B.coef,nm:$("#b-name").value.trim(),
    u:$("#b-unit").value.trim()};
  const url=location.origin+location.pathname+
    "#f="+encodeURIComponent(JSON.stringify(st));
  (navigator.clipboard?.writeText(url)||Promise.reject())
    .then(()=>{ $("#b-share").textContent="복사됨 ✓";
      setTimeout(()=>$("#b-share").textContent="🔗 링크 복사",1500); })
    .catch(()=>prompt("아래 주소를 복사할 것:",url));
}
function restoreHash(){
  if(!location.hash.startsWith("#f=")) return false;
  try{
    const st=JSON.parse(decodeURIComponent(location.hash.slice(3)));
    const ok=c=>!!item(c);
    B.num=(st.n||[]).filter(ok); B.den=ok(st.d)?st.d:null;
    if(COEFS.some(c=>c[1]===st.k)) $("#b-coef").value=String(st.k);
    $("#b-name").value=st.nm||""; $("#b-unit").value=st.u||"";
    return B.num.length>0;
  }catch(e){ return false; }
}

function initBuilder(){
  const ar=$("#b-area"); ar.add(new Option("전체 영역","ALL"));
  Object.entries(S.cat.areas).forEach(([k,v])=>ar.add(new Option(`${k}. ${v}`,k)));
  COEFS.forEach(c=>$("#b-coef").add(new Option(c[0],String(c[1]))));
  ar.onchange=bList; $("#b-q").oninput=bList;
  $("#b-coef").onchange=refresh;
  ["b-name","b-unit"].forEach(id=>$("#"+id).onchange=()=>{ if(B.built){
    B.built.name=$("#b-name").value.trim()||autoName();
    B.built.unit=$("#b-unit").value.trim(); }});
  [["b-num","num"],["b-den","den"]].forEach(([id,slot])=>{
    const z=$("#"+id);
    z.ondragover=e=>{ e.preventDefault(); z.classList.add("over"); };
    z.ondragleave=()=>z.classList.remove("over");
    z.ondrop=e=>{ e.preventDefault(); z.classList.remove("over");
      const c=e.dataTransfer.getData("text/plain"); if(item(c)) place(c,slot); };
  });
  $("#b-go").onclick=bGo; $("#b-share").onclick=shareURL;
  // 결과 3종의 엑셀 내려받기 — 화면에 그린 구성 그대로를 시트로 옮김
  const dl=(id,fn)=>{ const b=$("#"+id); if(!b) return;
    b.onclick=()=>{ if(!B.built) return; b.disabled=true; const t=b.textContent;
      b.textContent="저장 중…";
      Promise.resolve().then(fn).catch(e=>alert("저장 실패: "+e.message))
        .finally(()=>{ b.disabled=false; b.textContent=t; }); }; };
  dl("b-cmp-dl", ()=>{
    const bb=B.built, yi=Math.min(+$("#b-c-year").value||0, bb.years.length-1);
    const year=bb.years[yi], rg=$("#b-sgg").value, basis=$("#b-basis").value;
    const grp=groupCodes(basis,rg);
    const vals=grp.map(c=>(bb.values[c]||[])[yi]).filter(v=>v!=null).sort((a,b)=>a-b);
    const s=boxStats(vals), sv=(bb.values[rg]||[])[yi];
    return exportBuilt("cmp",{prefix:"지역비교",
      info:[["기준 연도",year],["선택 지역",`${rg} ${regName(rg)}`],
            ["비교 기준",basisLabel(basis)],["비교집단 규모(n)",s?s.n:0],
            ["선택 지역 값",sv==null?"(결측)":sv]],
      sheets:[
        {name:"비교집단_통계",rows:[["구분","값"],["기준 연도",year],
          ["비교 기준",basisLabel(basis)],["대상 지역 수(n)",s?s.n:0],
          ["최솟값(Min)",s?s.min:""],["1사분위(Q1)",s?s.q1:""],["평균",s?s.avg:""],
          ["3사분위(Q3)",s?s.q3:""],["최댓값(Max)",s?s.max:""],
          ["선택 지역 값",sv==null?"(결측)":sv]]},
        {name:"비교집단_지역값",rows:[["지역코드","지역명",`${year}년 값`,"비고"],
          ...grp.map(c=>[c,regName(c),((bb.values[c]||[])[yi])??"",
            c===rg?"◆ 선택 지역":""])]}]});
  });
  dl("b-tr-dl", ()=>{
    const bb=B.built, rg=$("#b-sgg").value, basis=$("#b-basis").value;
    const grp=groupCodes(basis,rg);
    const picked=[rg,...B.trRegions.filter(c=>c!==rg)];
    return exportBuilt("trend",{prefix:"추이",
      info:[["기준 지역",`${rg} ${regName(rg)}`],["비교 기준",basisLabel(basis)],
            ["겹쳐본 지역",picked.map(c=>regName(c)).join(" / ")],
            ["Q1~Q3 밴드",$("#b-tr-band").checked?"표시":"미표시"]],
      sheets:[
        {name:"선택지역_추이",rows:[["지역코드","지역명",...bb.years.map(y=>`${y}년`)],
          ...picked.map(c=>[c,regName(c),
            ...bb.years.map((_,i)=>((bb.values[c]||[])[i])??"")])]},
        {name:"비교집단_연도별통계",
         rows:[["연도","대상 지역 수(n)","최솟값","Q1","평균","Q3","최댓값"],
          ...bb.years.map((y,i)=>{
            const a=grp.map(c=>(bb.values[c]||[])[i]).filter(v=>v!=null).sort((x,z)=>x-z);
            const s=boxStats(a);
            return s?[y,s.n,s.min,s.q1,s.avg,s.q3,s.max]:[y,0,"","","","",""];})]}]});
  });
  dl("b-map-dl", ()=>{
    const bb=B.built, yi=+$("#b-m-year").value, year=bb.years[yi];
    const rg=$("#b-sgg").value, basis=$("#b-basis").value;
    const vmode=$("#b-m-view").value, method=$("#b-m-method").value;
    const vSet=new Set(viewCodes(vmode, rg));
    const rows=sggAll().filter(r=>vSet.has(r.code))
      .map(r=>({code:r.code,name:`${r.sido} ${r.sigungu}`,
                v:(bb.values[r.code]||[])[yi], rs:(bb.reasons[r.code]||[])[yi]}));
    const has=rows.filter(r=>r.v!=null);
    const brk=has.length?classBreaks(has.map(r=>r.v),method,+$("#b-m-k").value):[];
    const mtd={jenks:"자연분류(Fisher–Jenks)",quantile:"등분위",equal:"등간격"}[method];
    return exportBuilt("map",{prefix:"지도",
      info:[["기준 연도",year],["나의 지역",`${rg} ${regName(rg)}`],
            ["지도 범위",(VIEW_OPTS.find(o=>o[0]===vmode)||[,""])[1]],
            ["표시 지역 수",rows.length],["분류 방식",mtd],
            ["계급 수",$("#b-m-k").value]],
      sheets:[
        {name:"지도_표시값",rows:[["지역코드","지역명",`${year}년 값`,"계급","비고"],
          ...rows.map(r=>[r.code,r.name,r.v??"",
            r.v==null?(r.rs==="dz"?"(분모 0)":"(값 없음)"):classIdx(r.v,brk)+1,
            r.code===rg?"◆ 나의 지역":""])]},
        {name:"계급구간",rows:[["계급","상한값","해당 지역 수"],
          ...brk.map((b,i)=>[i+1,b,has.filter(r=>classIdx(r.v,brk)===i).length])]}]});
  });
  $("#b-reset").onclick=()=>{ B.num=[]; B.den=null;
    $("#b-name").value=""; $("#b-unit").value=""; $("#b-coef").value="1"; refresh(); };
  // 지역 비교(지역맞춤과 동일 구성) — 사이드바 첫 줄 컨트롤
  const bsd=$("#b-sido"), bsg=$("#b-sgg");
  fillSido(bsd); bsd.value="경기도"; fillSgg(bsg,bsd.value); bsg.value="41110";
  // 나의 지역·비교 기준은 비교행·추이·지도에 모두 반영됨
  const syncAll=()=>{ if(!B.built) return; bCompare(); bTrend(); bMap(); };
  bsd.onchange=()=>{ fillSgg(bsg,bsd.value); syncAll(); };
  [bsg,$("#b-basis")].forEach(x=>x.onchange=syncAll);
  [$("#b-c-year"),$("#b-c-val")].forEach(x=>x.onchange=()=>{ if(B.built) bCompare(); });
  initStepper("fs-bcmp","bcmp",
    ()=>{ if(B.built&&$("#b-c-val").checked) bCompare(); },"값 글자");

  $("#b-tr-band").onchange=()=>B.built&&bTrend();
  $("#b-tr-val").onchange=()=>B.built&&bTrend();
  initStepper("fs-btrend","btrend",
    ()=>{ if(B.built&&$("#b-tr-val").checked) bTrend(); },"값 글자");
  fillPalette($("#b-m-pal"),"navy"); fillLabelSel($("#b-m-label"));
  fillViewSel($("#b-m-view")); fillBaseSel($("#b-m-base"));
  initStepper("fs-bmap","bmap",
    ()=>{ if(B.built&&$("#b-m-label").value!=="none") bMap(); },"라벨 글자");
  // 추이 겹쳐보기용 지역 추가(최대 5) — 칩으로 표시하고 클릭 시 제거
  const sd=$("#b-tr-sido"), sg=$("#b-tr-sgg");
  fillSido(sd); sd.value="경기도"; fillSgg(sg,sd.value);
  sd.onchange=()=>fillSgg(sg,sd.value);
  $("#b-tr-add").onclick=()=>{
    const c=sg.value; if(!c||B.trRegions.includes(c)) return;
    if(B.trRegions.length>=B_MAXR) return alert(`최대 ${B_MAXR}개 지역까지 비교 가능.`);
    B.trRegions.push(c); bTrChips(); if(B.built) bTrend();
  };
  bTrChips();
  ["b-m-year","b-m-method","b-m-k","b-m-rev","b-m-pal","b-m-label",
   "b-m-view","b-m-base"]
    .forEach(id=>$("#"+id).onchange=()=>B.built&&bMap());
  $("#b-msave").onclick=()=>{ const gd=document.getElementById("b-mplot");
    if(gd&&gd.data) Plotly.downloadImage(gd,{format:"png",scale:2,
      filename:`맞춤지표_지도`}); };
  const fromHash=restoreHash();
  bList(); slotChips();
  if(fromHash){ showTab("build");
    refresh().then(()=>{ if(B.built) bGo(); }); }
  else refresh();
}
