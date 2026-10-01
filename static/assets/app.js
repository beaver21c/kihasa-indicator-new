/* 지역사회보장지표(개편) 종합분석 대시보드 — 순수 정적 SPA (빌드 불필요)
   데이터: data/catalog.json, data/regions.json, data/series/{코드}.json */
"use strict";

/* ---------- 공용 유틸 (node 테스트 겸용) ---------- */
function quantile(sorted, p){                 // sorted: 오름차순 배열
  if(!sorted.length) return null;
  const i=(sorted.length-1)*p, lo=Math.floor(i), hi=Math.ceil(i);
  return lo===hi ? sorted[lo] : sorted[lo]+(sorted[hi]-sorted[lo])*(i-lo);
}
function mean(a){ return a.length ? a.reduce((s,v)=>s+v,0)/a.length : null; }
function fmt(v,unit){
  if(v==null) return "—";
  const u=unit?` ${unit}`:"";
  const av=Math.abs(v);
  if(av>=1e12) return (v/1e12).toLocaleString("ko-KR",{maximumFractionDigits:2})+"조"+u;
  if(av>=1e8)  return (v/1e8 ).toLocaleString("ko-KR",{maximumFractionDigits:1})+"억"+u;
  if(av>=1000||Number.isInteger(v)) return v.toLocaleString("ko-KR")+u;
  return v.toLocaleString("ko-KR",{maximumFractionDigits:2})+u;
}
if(typeof module!=="undefined") module.exports={quantile,mean,fmt};   // node 검증용

/* ---------- 상태 ---------- */
const S={ cat:null, regions:[], cache:new Map(), tab:"home",
  region:null, basis:"전국", year:null, area:"ALL",
  cSel:new Set(), cArea:"ALL", cQuery:"",
  tMode:"multi", tRegions:[], tRegion:null, tBasis:"광역",
  tSel:new Set(), tArea:"ALL", tQuery:"", tY0:null, tY1:null,
  tKind:"line", tBand:true, tNat:false, tVal:false,
  mCode:null, mArea:"ALL", mQuery:"", mGeo:null,
  mPal:"navy", mLabel:"none",
  /* 라벨 글자 크기(pt) — 화면별로 독립 조절 */
  /* 라벨 글자 크기(pt). 지도는 시·도 단위가 기본이라 9pt로 시작함 */
  fs:{ map:9, bmap:9, trend:9, btrend:9, bcmp:9 } };
const NAVY="#00457C", RED="#C8102E", GRAY="#8a94a3";
/* 지역중심·지역맞춤 색 토큰 — 기존 kihasa-indicator(constants.js COLORS)와 동일 */
const REFC={ target:"#c0392b", avg:"#1a4f8a", iqr:"#a8c5ff",
             whisker:"#94a3b8", caption:"#64748b", brand:"#1a4f8a" };
const PAL=["#C8102E","#00457C","#2E7D32","#7B1FA2","#E65100"];
const PLOTCFG={displaylogo:false, responsive:true,
  modeBarButtonsToRemove:["lasso2d","select2d","autoScale2d","zoomIn2d","zoomOut2d"],
  toImageButtonOptions:{format:"png",scale:2}};
const MAXC=20, MAXT=10, MAXR=5;

/* 핵심지표 22개 — 지역별 지표 현황 탭 기본 화면.
   영역별 핵심 지표만 추린 목록이며 순서는 제시안을 그대로 따름.
   지표마다 생산 주기가 달라(2025·2024 혼재) 연도는 고정하지 않고 각각 최신값을 씀. */
const KEY_CODES=["A1","A4","A10","B1","B2","B3","B6","B8","B10","B13","B14",
                 "C1","D2","D7","D11","D15","D17","F1","G4","H4","J3","J5"];

const $=s=>document.querySelector(s);
const el=(t,c,h)=>{const e=document.createElement(t); if(c)e.className=c; if(h!=null)e.innerHTML=h; return e;};

/* ---------- 지도 색상 팔레트 (지도·지표 만들기 공용) ---------- */
/* a=최저계급 색, b=최고계급 색, m=중간색(있으면 발산형) */
const MAPPAL={
  navy:  {n:"네이비(기본)",      a:[232,240,248], b:[0,55,107]},
  blue:  {n:"블루",              a:[227,242,253], b:[13,71,161]},
  teal:  {n:"틸(청록)",          a:[224,244,243], b:[0,77,84]},
  green: {n:"그린",              a:[232,245,233], b:[27,94,32]},
  olive: {n:"올리브",            a:[241,246,225], b:[85,107,17]},
  orange:{n:"오렌지",            a:[255,243,224], b:[191,74,0]},
  red:   {n:"레드",              a:[253,235,238], b:[150,12,35]},
  purple:{n:"퍼플",              a:[243,232,248], b:[74,20,110]},
  gray:  {n:"그레이(흑백 인쇄)", a:[242,242,242], b:[38,38,38]},
  rdbu:  {n:"발산: 파랑↔빨강",   a:[33,102,172], m:[247,247,247], b:[178,24,43]},
  brbg:  {n:"발산: 갈색↔청록",   a:[140,81,10],  m:[245,245,245], b:[1,102,94]}
};
function rampColors(k, rev, key){
  const p=MAPPAL[key]||MAPPAL.navy;
  const mix=(x,y,t)=>x.map((s,j)=>Math.round(s+(y[j]-s)*t));
  const arr=Array.from({length:k},(_,i)=>{
    const t=k===1?(p.m?.5:1):i/(k-1);
    const c=p.m ? (t<.5 ? mix(p.a,p.m,t*2) : mix(p.m,p.b,(t-.5)*2)) : mix(p.a,p.b,t);
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  });
  return rev?arr.reverse():arr;
}
const seqColors=(k,rev)=>rampColors(k,rev,"navy");        // 하위 호환
function fillPalette(sel, def){ sel.innerHTML="";
  Object.entries(MAPPAL).forEach(([k,v])=>sel.add(new Option(v.n,k)));
  sel.value=def||"navy"; }
/* 배경색 밝기로 라벨 글자색 결정(어두운 칸은 흰 글씨) */
const lumOf=rgb=>{ const m=String(rgb).match(/\d+/g);
  return m ? .299*+m[0]+.587*+m[1]+.114*+m[2] : 255; };

/* ---------- 지도 라벨(지역명·값) ---------- */
const LABEL_OPTS=[["both","지역명+값"],["name","지역명"],["value","값"],
                  ["none","라벨 없음"]];
/* 기본은 지역명+값 — 시·도 단위(20~30개)에서는 겹치지 않고 바로 읽힘 */
function fillLabelSel(sel){ sel.innerHTML="";
  LABEL_OPTS.forEach(([v,t])=>sel.add(new Option(t,v))); sel.value="both"; }
/* ---------- 라벨 글자 크기 조절기(− 값 +) ---------- */
const FS_MIN=4, FS_MAX=20, FS_STEP=.5;
function initStepper(id, key, onChange, cap){
  const host=$("#"+id); if(!host) return;
  host.classList.add("fsz");
  host.innerHTML=`<span class="cap">${cap||"글자"}</span>`+
    `<button type="button" class="fsb" data-d="-1" title="글자 작게">−</button>`+
    `<span class="fsv"></span>`+
    `<button type="button" class="fsb" data-d="1" title="글자 크게">+</button>`;
  const out=host.querySelector(".fsv"), bs=[...host.querySelectorAll(".fsb")];
  const show=()=>{ const v=S.fs[key];
    out.textContent=Number.isInteger(v)?v:v.toFixed(1);
    bs[0].disabled=v<=FS_MIN; bs[1].disabled=v>=FS_MAX; };
  let timer=null;                       // 연타는 한 번의 재렌더로 합침
  bs.forEach(b=>b.onclick=()=>{
    const n=S.fs[key]+(+b.dataset.d)*FS_STEP;
    S.fs[key]=Math.min(FS_MAX,Math.max(FS_MIN,Math.round(n*2)/2));
    show();
    clearTimeout(timer); timer=setTimeout(onChange,260);
  });
  show();
}

const _cenCache=new Map();
function featCentroid(f){                     // 최대 링 기준 폴리곤 무게중심
  const id=String(f.id ?? f.properties?.code);
  if(_cenCache.has(id)) return _cenCache.get(id);
  const g=f.geometry||{};
  const polys = g.type==="Polygon" ? [g.coordinates]
              : g.type==="MultiPolygon" ? g.coordinates : [];
  let best=null, bestA=-1;
  for(const poly of polys){
    const ring=poly&&poly[0]; if(!ring||ring.length<3) continue;
    let a=0,cx=0,cy=0;
    for(let i=0,n=ring.length-1;i<n;i++){
      const p0=ring[i], p1=ring[i+1];
      const cr=p0[0]*p1[1]-p1[0]*p0[1];
      a+=cr; cx+=(p0[0]+p1[0])*cr; cy+=(p0[1]+p1[1])*cr;
    }
    a*=.5;
    if(Math.abs(a)<1e-12) continue;
    if(Math.abs(a)>bestA){ bestA=Math.abs(a); best=[cx/(6*a), cy/(6*a)]; }
  }
  _cenCache.set(id,best); return best;
}
/* ---------- 지도 표시 범위·배경 (지도 탭·지표 만들기 공용) ---------- */
/* 지도에 그릴 범위는 두 가지뿐 — 기본은 나의 시·도, 필요하면 전국 */
const VIEW_OPTS=[["sido","나의 시·도"],["nation","전국"]];
const BASE_OPTS=[["none","도형만"],["osm","배경 지도(OpenStreetMap)"]];
function fillViewSel(sel){ sel.innerHTML="";
  VIEW_OPTS.forEach(([v,t])=>sel.add(new Option(t,v))); sel.value="sido"; }
function fillBaseSel(sel){ sel.innerHTML="";
  BASE_OPTS.forEach(([v,t])=>sel.add(new Option(t,v))); sel.value="none"; }
function viewCodes(mode, myCode){
  const all=sggAll();
  if(mode==="nation") return all.map(r=>r.code);
  const me=all.find(r=>r.code===myCode);           // 기본: 나의 시·도 전체
  return me ? all.filter(r=>r.sido===me.sido).map(r=>r.code) : all.map(r=>r.code);
}
/* 배경 지도 모드에서 쓰는 중심·배율 (geo의 fitbounds 대체) */
const _bboxCache=new Map();
function featBBox(f){
  const id=String(f.id ?? f.properties?.code);
  if(_bboxCache.has(id)) return _bboxCache.get(id);
  const g=f.geometry||{};
  const polys = g.type==="Polygon" ? [g.coordinates]
              : g.type==="MultiPolygon" ? g.coordinates : [];
  let b=null;
  for(const poly of polys) for(const ring of poly) for(const p of ring){
    if(!b) b=[p[0],p[1],p[0],p[1]];
    else { if(p[0]<b[0])b[0]=p[0]; if(p[1]<b[1])b[1]=p[1];
           if(p[0]>b[2])b[2]=p[0]; if(p[1]>b[3])b[3]=p[1]; }
  }
  _bboxCache.set(id,b); return b;
}
function mapboxView(geo, codes){
  const by=new Map(geo.features.map(f=>[String(f.id ?? f.properties?.code), f]));
  let b=null;
  codes.forEach(c=>{ const f=by.get(String(c)); if(!f) return;
    const x=featBBox(f); if(!x) return;
    if(!b) b=[...x];
    else { b[0]=Math.min(b[0],x[0]); b[1]=Math.min(b[1],x[1]);
           b[2]=Math.max(b[2],x[2]); b[3]=Math.max(b[3],x[3]); } });
  if(!b) return {center:{lon:127.8,lat:36.2}, zoom:6.2};
  const w=Math.max(b[2]-b[0],1e-4), h=Math.max(b[3]-b[1],1e-4);
  const z=Math.min(Math.log2(360/w), Math.log2(170/h))-0.35;
  return {center:{lon:(b[0]+b[2])/2, lat:(b[1]+b[3])/2},
          zoom:Math.max(5.2, Math.min(11, z))};
}
/* 배경 지도 여부에 따라 trace 종류·레이아웃을 바꿔 줌 */
const choroType=on=>on?"choroplethmapbox":"choropleth";
function mapBaseLayout(on, geo, codes, height){
  if(!on) return {height, margin:{l:0,r:0,t:6,b:0}, font:{family:"Noto Sans KR"},
    geo:{fitbounds:"locations", projection:{type:"mercator"}, visible:false,
         bgcolor:"rgba(0,0,0,0)"},
    paper_bgcolor:"rgba(0,0,0,0)", plot_bgcolor:"rgba(0,0,0,0)"};
  const v=mapboxView(geo, codes);
  return {height, margin:{l:0,r:0,t:6,b:0}, font:{family:"Noto Sans KR"},
    mapbox:{style:"open-street-map", center:v.center, zoom:v.zoom},
    paper_bgcolor:"rgba(0,0,0,0)", plot_bgcolor:"rgba(0,0,0,0)"};
}

/* rows: [{code, short, vTxt, fill}] — fill은 해당 칸 색(글자색 판정용) */
function mapLabelTrace(geo, rows, mode, size, onBase){
  if(!mode||mode==="none"||!geo?.features) return null;
  const byCode=new Map(geo.features.map(f=>[String(f.id ?? f.properties?.code), f]));
  const lon=[],lat=[],txt=[],col=[];
  rows.forEach(r=>{
    const f=byCode.get(String(r.code)); if(!f) return;
    const c=featCentroid(f); if(!c) return;
    const parts=[];
    if(mode!=="value") parts.push(r.short);
    if(mode!=="name" && r.vTxt) parts.push(r.vTxt);
    if(!parts.length) return;
    lon.push(c[0]); lat.push(c[1]); txt.push(parts.join("<br>"));
    col.push(lumOf(r.fill)<140 ? "#ffffff" : "#22303f");
  });
  if(!lon.length) return null;
  return {type:onBase?"scattermapbox":"scattergeo", mode:"text", lon, lat, text:txt,
    textfont:{size:size||7, color:col, family:"Noto Sans KR"},
    hoverinfo:"skip", showlegend:false};
}

/* ---------- 그래프 값 표시 ---------- */
function withValues(traces, on, size){
  if(!on) return traces;
  return traces.map(t=>{
    if(t.hoverinfo==="skip"||t.fill||(t.line&&t.line.width===0)) return t;
    if(!Array.isArray(t.y)) return t;
    const text=t.y.map(v=>v==null?"":fmt(v,""));
    const font={size:size||9,color:"#42505f",family:"Noto Sans KR"};
    if(t.type==="bar")
      return {...t, text, textposition:"outside", textfont:font, cliponaxis:false};
    const md=t.mode||"lines";
    return {...t, mode:md.includes("text")?md:md+"+text", text,
      textposition:"top center", textfont:font, cliponaxis:false};
  });
}

/* ---------- 데이터 로딩 ---------- */
async function loadJSON(u,opt){ const r=await fetch(u,opt);
  if(!r.ok) throw new Error(u+" → HTTP "+r.status); return r.json(); }
async function getSeries(code){
  if(S.cache.has(code)) return S.cache.get(code);
  const p=loadJSON(`data/series/${code}.json?v=${encodeURIComponent(S.cat.generated_at)}`);
  S.cache.set(code,p); return p;
}
const item=code=>S.cat.items.find(i=>i.code===code);
const sggAll=()=>S.regions.filter(r=>r.level==="시군구");
const regName=c=>{const r=S.regions.find(x=>x.code===c);
  return r ? (r.level==="시도"?r.sido:`${r.sido} ${r.sigungu}`) : c;};
function groupCodes(basis, base){                 // 비교집단(시군구 코드 배열)
  const all=sggAll(), b=S.regions.find(r=>r.code===base);
  if(basis==="광역") return all.filter(r=>b&&r.sido===b.sido).map(r=>r.code);
  if(basis==="유형") return all.filter(r=>b&&r.type7!=null&&r.type7===b.type7).map(r=>r.code);
  return all.map(r=>r.code);
}
const basisLabel=b=>({전국:"전국",광역:"광역(시·도) 내",유형:"시·군·구 유형별"})[b]||b;
function valAt(sr,code,year){ const a=sr.values[code]; if(!a) return null;
  const j=sr.years.indexOf(year); return j<0?null:a[j]; }

/* ---------- 셀렉트 구성 ---------- */
function fillSido(sel){ sel.innerHTML="";
  [...new Set(sggAll().map(r=>r.sido))].forEach(s=>sel.add(new Option(s,s))); }
function fillSgg(sel,sido){ sel.innerHTML="";
  sggAll().filter(r=>r.sido===sido).forEach(r=>sel.add(new Option(r.sigungu,r.code))); }
function fillYears(sel,years,def){ sel.innerHTML="";
  years.forEach(y=>sel.add(new Option(y+"년",y))); sel.value=def; }

/* ---------- 박스플롯 행 (지역중심·지역맞춤 공용) ----------
   기존 kihasa-indicator(React) 디자인과 동일한 도형 구성을 사용함:
   위스커(Min~Max 선 + 양끝 캡) + IQR 사각형(Q1~Q3) + 평균 원 + 선택지역 마름모.
   Plotly 기본 box trace가 아니라 shapes로 그리므로 굵기·색·비율이 참조본과 일치함. */
function boxStats(sorted){                     // sorted: 오름차순 배열
  if(!sorted.length) return null;
  const n=sorted.length;
  return {min:sorted[0], max:sorted[n-1], avg:mean(sorted),
          q1:quantile(sorted,.25), q3:quantile(sorted,.75), n};
}
/* 참조본 표기 규칙: 1000 이상 정수, 100 이상 소수1, 그 미만 소수2.
   1억 이상은 참조본에 없던 예산 규모이므로 기존 축약(억·조)을 유지함. */
function fmtRef(v){
  if(v==null||isNaN(v)) return "–";
  const a=Math.abs(v);
  if(a>=1e8) return fmt(v,"");
  if(a>=1000) return v.toLocaleString("ko-KR",{maximumFractionDigits:0});
  if(a>=100) return v.toFixed(1);
  return v.toFixed(2);
}
function boxTraces(st, selVal, selName, showVal, size){
  const fz=size||9;
  const d=[{type:"scatter",x:[st.avg],y:[0],mode:showVal?"markers+text":"markers",
    name:"비교평균",
    marker:{color:REFC.avg,size:13,line:{color:"#fff",width:1.5}},
    ...(showVal?{text:[fmtRef(st.avg)],textposition:"bottom center",
      textfont:{size:fz,color:REFC.avg,family:"Noto Sans KR"},cliponaxis:false}:{}),
    hovertemplate:"평균 %{x:.2f}<extra></extra>",showlegend:false}];
  if(selVal!=null&&!isNaN(selVal)) d.push({type:"scatter",x:[selVal],y:[0],
    mode:showVal?"markers+text":"markers", name:selName||"선택지역",
    marker:{color:REFC.target,size:14,symbol:"diamond",line:{color:"#fff",width:1.5}},
    ...(showVal?{text:[fmtRef(selVal)],textposition:"top center",
      textfont:{size:fz+.5,color:REFC.target,family:"Noto Sans KR"},cliponaxis:false}:{}),
    hovertemplate:(selName||"선택지역")+" %{x:.2f}<extra></extra>",showlegend:false});
  return d;
}
function boxLayout(st, showVal, size){
  const span=st.max-st.min;
  const pad=span*0.08 || Math.abs(st.max)*0.08 || 1;
  const p=showVal?Math.round((size||9)*1.6):0;   // 값 라벨 공간
  // 좌우 여백은 양 끝 눈금 숫자가 잘리지 않을 만큼 확보함(기존 8px에서는 잘렸음)
  return {height:78+p*2, margin:{l:26,r:26,t:6+p,b:22+p}, showlegend:false,
    paper_bgcolor:"#fff", plot_bgcolor:"#fff",
    font:{family:"Noto Sans KR, sans-serif",size:10,color:REFC.caption},
    xaxis:{range:[st.min-pad, st.max+pad], showgrid:false, zeroline:false,
      tickfont:{size:10,color:REFC.caption}},
    yaxis:{visible:false, range:[-1,1], fixedrange:true},
    shapes:[
      {type:"line",x0:st.min,x1:st.max,y0:0,y1:0,line:{color:REFC.whisker,width:2}},
      {type:"line",x0:st.min,x1:st.min,y0:-.18,y1:.18,line:{color:REFC.whisker,width:2}},
      {type:"line",x0:st.max,x1:st.max,y0:-.18,y1:.18,line:{color:REFC.whisker,width:2}},
      {type:"rect",x0:st.q1,x1:st.q3,y0:-.28,y1:.28,fillcolor:REFC.iqr,
       line:{width:0},layer:"below"}]};
}
const BOXCFG={displayModeBar:false, responsive:true};   // 참조본과 동일(모드바 없음)

/* 리포트 상단 지역 배너 + 범례 (참조본 동일 구성) */
function reportHead(region, year, basis, extra){
  const r=S.regions.find(x=>x.code===region)||{};
  const chip=t=>`<span class="rc">${t}</span>`;
  return `<div class="rptHead">
    <div class="ttl">${r.sido||""} ${r.sigungu||""}
      <span class="yr">· ${typeof year==="number"?year+"년":year}</span></div>
    <div class="sub">${chip(basisLabel(basis)+" 비교")}${
      r.type7!=null?chip((S.cat.type7_labels||{})[r.type7]||""):""}${
      extra?chip(extra):""}</div>
  </div>`;
}
const legendHTML=()=>`<div class="lgd">
  <span class="it"><i class="dia" style="background:${REFC.target}"></i>선택지역</span>
  <span class="it"><i class="dot" style="background:${REFC.avg}"></i>비교평균</span>
  <span class="it"><i class="box" style="background:${REFC.iqr}"></i>IQR (Q1~Q3)</span>
  <span class="it"><i class="ln" style="background:${REFC.whisker}"></i>Min~Max</span>
</div>`;

/* 지표별 최신 연도 — 비교집단에 유효값이 하나라도 있는 가장 최근 연도.
   지표마다 생산 주기가 달라(2025 / 2024 혼재) 연도를 고정하면 빈 행이 생김 */
function latestYearOf(sr, grp){
  for(let i=sr.years.length-1;i>=0;i--){
    const y=sr.years[i];
    if(grp.some(c=>valAt(sr,c,y)!=null)) return y;
  }
  return sr.years.at(-1);
}

/* year=null 이면 지표별 최신 연도를 각각 적용함(핵심지표 모드) */
async function renderBoxCards(host, codes, year, region, basis, groupByArea, showVal, size){
  // 비동기 렌더 경합 방지 — host별 순번을 올려 두고, await 뒤 최신 호출이 아니면 그리지 않음
  const seq=host._seq=(host._seq||0)+1;
  host.innerHTML=""; const st=el("div",null,"데이터 로딩 중…"); st.id="status"; host.append(st);
  let series;
  try{ series=await Promise.all(codes.map(getSeries)); }
  catch(e){ st.textContent="데이터 로드 오류: "+e.message; return; }
  if(seq!==host._seq) return;                      // 더 늦게 호출된 렌더가 있으면 버림
  host.innerHTML="";                               // 카드 추가 직전 한 번 더 비움(중복 카드 방지)
  const grp=groupCodes(basis,region), rName=regName(region);
  const perLatest=(year==null);
  let lastArea=null, sec=null;
  for(const sr of series){
    const it=item(sr.code);
    const yr=perLatest?latestYearOf(sr,grp):year;  // 지표마다 산출
    if(groupByArea && it && it.area_name!==lastArea){
      lastArea=it.area_name;
      // 영역 단위로 접을 수 있게 함(기본 펼침) — 76행이 한 번에 쌓이는 부담을 덜어 줌
      const dt=el("details","grp"); dt.open=true;
      const sm=el("summary","grpHead",`${it.area}. ${lastArea}`);
      sec=el("div","grpBody"); dt.append(sm,sec); host.append(dt);
    }
    const box=sec||host;
    const vals=grp.map(c=>valAt(sr,c,yr)).filter(v=>v!=null).sort((a,b)=>a-b);
    const stt=boxStats(vals);
    const sv=valAt(sr,region,yr);
    const areaLab=(!groupByArea&&it)?`${it.area}. ${it.area_name}`:"";

    const row=el("div","indRow");
    // 좌: 지표명 · 단위(· 연도 · 영역) · data저장
    const c1=el("div","c-nm");
    c1.append(el("div","nm",sr.name));
    c1.append(el("div","un",
      `단위: ${sr.unit||"–"} <span class="yr">${yr}년</span>`+
      (areaLab?` <span class="dim">· ${areaLab}</span>`:"")));
    const dl=el("button","dlBtn","⤓ data저장");
    dl.onclick=()=>{ dl.disabled=true; const t=dl.textContent; dl.textContent="저장 중…";
      exportIndicator(sr.code, yr, region, basis)
        .catch(e=>alert("저장 실패: "+e.message))
        .finally(()=>{ dl.disabled=false; dl.textContent=t; }); };
    c1.append(dl);
    // 중: 선택지역 값 / 비교평균
    const c2=el("div","c-vl");
    c2.append(el("div","big",fmtRef(sv)));
    c2.append(el("div","avg",`평균 <b>${fmtRef(stt&&stt.avg)}</b>`));
    // 우: 박스플롯 + 분포 요약
    const c3=el("div","c-pl");
    row.append(c1,c2,c3); box.append(row);

    if(!stt){
      c3.append(el("div","nostat",`${yr}년 비교집단 데이터 없음`));
      continue;
    }
    const pd=el("div"); c3.append(pd);
    pd.style.width="100%";
    pd.style.height=(78+(showVal?Math.round((size||9)*1.6):0)*2)+"px";
    c3.append(el("div","dist",
      `<span>Min ${fmtRef(stt.min)}</span><span>Q1 ${fmtRef(stt.q1)}</span>`+
      `<span>평균 ${fmtRef(stt.avg)}</span><span>Q3 ${fmtRef(stt.q3)}</span>`+
      `<span>Max ${fmtRef(stt.max)}</span><span>N ${stt.n}</span>`));
    Plotly.newPlot(pd, boxTraces(stt,sv,rName,showVal,size),
      boxLayout(stt,showVal,size), BOXCFG);
  }
  if(!series.length){ const e0=el("div",null,"표시할 지표가 없다."); e0.id="status"; host.append(e0); }
}

/* ---------- 리포트 전체 PNG 저장(카드 결합 단일 이미지) ---------- */
async function saveReportPNG(codes, year, region, basis, fname, btn, showVal, size){
  if(!codes.length) return alert("선택된 지표가 없다.");
  btn.disabled=true; const t0=btn.textContent; btn.textContent="저장 중…";
  try{
    const series=await Promise.all(codes.map(getSeries));
    const grp=groupCodes(basis,region), rName=regName(region);
    const perLatest=(year==null);              // 핵심지표 모드는 지표별 최신 연도
    /* 화면의 행 구조(좌: 지표명·단위·연도 / 중: 선택값·평균 / 우: 박스플롯·분포요약)를
       그대로 옮김. 좌·중 영역은 주석으로 그리고 플롯은 오른쪽 58%에만 배치함. */
    const W=980, PLOT_X0=.42, ROW=104;
    const n=series.length, data=[], ann=[], shp=[], layout={
      width:W, height:86+n*ROW, margin:{l:16,r:16,t:64,b:14}, showlegend:false,
      font:{family:"Noto Sans KR"}, paper_bgcolor:"#fff", plot_bgcolor:"#fff",
      grid:{rows:n,columns:1,pattern:"independent",ygap:.55},
      title:{text:`지역사회보장지표 — ${rName} `+
        `<span style="font-size:12px;color:#64748b">`+
        `(${perLatest?"지표별 최신 연도":year+"년"} · ${basisLabel(basis)} 비교)</span>`,
        font:{size:16,color:REFC.brand},x:.017,y:.985}};
    series.forEach((sr,i)=>{
      const ax=i? "x"+(i+1):"x", ay=i? "y"+(i+1):"y", sfx=i?i+1:"";
      const yr=perLatest?latestYearOf(sr,grp):year;
      const vals=grp.map(c=>valAt(sr,c,yr)).filter(v=>v!=null).sort((a,b)=>a-b);
      const stt=boxStats(vals), empty=!stt, sv=valAt(sr,region,yr);
      const A=(x,y,t,f,anch)=>ann.push({xref:ax+" domain",yref:ay+" domain",
        x,y,text:t,showarrow:false,xanchor:anch||"left",yanchor:"middle",font:f});
      // 플롯 영역을 오른쪽으로 밀어 좌측에 글자 자리를 만듦
      layout["xaxis"+sfx]={domain:[PLOT_X0,1], showgrid:false, zeroline:false,
        tickfont:{size:9,color:REFC.caption}, visible:!empty};
      layout["yaxis"+sfx]={visible:false, range:[-1,1]};

      // 좌: 지표명 / 단위·연도  (도메인 좌표를 음수로 줘 플롯 왼쪽 바깥에 배치)
      const L0=-PLOT_X0/(1-PLOT_X0);                 // 캔버스 왼쪽 끝
      A(L0, .78, `<b>${sr.name}</b>`, {size:12,color:"#1e293b"});
      A(L0, .30, `단위: ${sr.unit||"–"} · ${yr}년`, {size:9.5,color:"#94a3b8"});
      // 중: 선택 지역 값 / 비교평균
      A(L0*0.30, .80, fmtRef(sv), {size:15,color:"#b91c1c"}, "right");
      A(L0*0.30, .30, `평균 ${fmtRef(stt&&stt.avg)}`, {size:9.5,color:"#64748b"}, "right");

      if(!empty){
        boxTraces(stt, sv, rName, false, size)
          .forEach(tr=>data.push({...tr,xaxis:ax,yaxis:ay}));
        const pad=(stt.max-stt.min)*0.08 || Math.abs(stt.max)*0.08 || 1;
        layout["xaxis"+sfx].range=[stt.min-pad, stt.max+pad];
        const L=(x0,x1,y0,y1)=>({type:"line",xref:ax,yref:ay,x0,x1,y0,y1,
          line:{color:REFC.whisker,width:2}});
        shp.push(L(stt.min,stt.max,0,0), L(stt.min,stt.min,-.18,.18),
                 L(stt.max,stt.max,-.18,.18),
                 {type:"rect",xref:ax,yref:ay,x0:stt.q1,x1:stt.q3,y0:-.28,y1:.28,
                  fillcolor:REFC.iqr,line:{width:0},layer:"below"});
        // 우: 분포 요약(화면의 Min·Q1·평균·Q3·Max·N 줄)
        const f={size:8.5,color:"#94a3b8"};
        [["Min",stt.min,0],["Q1",stt.q1,.2],["평균",stt.avg,.4],
         ["Q3",stt.q3,.6],["Max",stt.max,.8],["N",stt.n,1]]
          .forEach(([k,v,x])=>A(x, -.62, `${k} ${k==="N"?v:fmtRef(v)}`, f,
            x===0?"left":(x===1?"right":"center")));
      }else{
        data.push({type:"scatter",x:[0],y:[0],mode:"markers",
          marker:{opacity:0},hoverinfo:"skip",showlegend:false,xaxis:ax,yaxis:ay});
        A(0, 0, `${yr}년 비교집단 데이터 없음`, {size:9.5,color:"#94a3b8"});
      }
      // 행 구분선
      shp.push({type:"line",xref:ax+" domain",yref:ay+" domain",
        x0:L0,x1:1,y0:-1.05,y1:-1.05,line:{color:"#f1f5f9",width:1}});
    });
    layout.annotations=ann; layout.shapes=shp;
    const url=await Plotly.toImage({data,layout},{format:"png",width:W,
      height:layout.height,scale:2});
    const a=document.createElement("a"); a.href=url; a.download=fname; a.click();
  }catch(e){ alert("저장 실패: "+e.message); }
  btn.disabled=false; btn.textContent=t0;
}

/* ---------- 탭 1: 지역중심 리포트 ---------- */
function initFocus(){
  const sd=$("#f-sido"), sg=$("#f-sgg"), yr=$("#f-year"), bs=$("#f-basis"), ar=$("#f-area");
  fillSido(sd); sd.value="경기도"; fillSgg(sg,sd.value); sg.value="41110";
  fillYears(yr,S.cat.years,S.cat.years.at(-1));
  ar.add(new Option("전체 영역","ALL"));
  Object.entries(S.cat.areas).forEach(([k,v])=>{ if(k!=="Z") ar.add(new Option(`${k}. ${v}`,k)); });
  const set=$("#f-set");
  /* 핵심지표 모드: 연도·영역 선택 없이 지표별 최신값만 봄(year=null)
     전체지표 모드: 기존과 동일하게 연도·영역을 골라 보며 2열로 배치함 */
  const isKey=()=>set.dataset.value==="key";
  const pickCodes=()=>isKey()
    ? KEY_CODES.filter(c=>item(c))
    : S.cat.items.filter(i=>i.kind==="지표")
        .filter(i=>S.area==="ALL"||i.area===S.area).map(i=>i.code);
  const go=()=>{ S.region=sg.value; S.basis=bs.value; S.year=+yr.value; S.area=ar.value;
    const key=isKey();
    $("#f-allopts").style.display=key?"none":"";
    $("#f-cards").classList.toggle("two",!key);   // 전체지표는 2열 배치
    const codes=pickCodes();
    $("#f-head").innerHTML=reportHead(S.region, key?"지표별 최신":S.year, S.basis,
        key?`핵심지표 ${codes.length}개`:`전체지표 ${codes.length}개`)+legendHTML();
    // 핵심지표는 영역 그룹 없이 제시 순서대로, 전체지표는 영역별로 묶어서 표시
    renderBoxCards($("#f-cards"), codes, key?null:S.year, S.region, S.basis, !key); };
  sd.onchange=()=>{ fillSgg(sg,sd.value); go(); };
  [sg,yr,bs,ar].forEach(x=>x.onchange=go);
  // 세그먼트 버튼(좌우 선택)
  set.querySelectorAll("button").forEach(b=>b.onclick=()=>{
    if(set.dataset.value===b.dataset.v) return;
    set.dataset.value=b.dataset.v;
    set.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));
    go();
  });
  $("#f-save").onclick=e=>{
    const key=isKey();
    saveReportPNG(pickCodes(), key?null:S.year, S.region, S.basis,
      `지역중심_${regName(S.region)}_${key?"핵심지표":S.year}.png`, e.target); };
  go();
}

/* ---------- 탭 2: 지역맞춤 리포트 ---------- */
function customList(){
  const box=$("#c-list"); box.innerHTML="";
  const q=S.cQuery.trim();
  const rows=S.cat.items.filter(i=>(S.cArea==="ALL"||i.area===S.cArea))
    .filter(i=>!q||i.name.includes(q)||i.code.toLowerCase().includes(q.toLowerCase()));
  $("#c-count").textContent=`지표 선택 (${S.cSel.size}/${MAXC}) · 검색결과 ${rows.length}건`;
  if(!rows.length){ box.append(el("div",null,"조건에 맞는 지표가 없다.")).style.padding="10px"; return; }
  rows.forEach(i=>{
    const lb=el("label"), ck=el("input"); ck.type="checkbox"; ck.checked=S.cSel.has(i.code);
    ck.onchange=()=>{ if(ck.checked){ if(S.cSel.size>=MAXC){ck.checked=false;
        return alert(`최대 ${MAXC}개까지 선택 가능.`);} S.cSel.add(i.code); }
      else S.cSel.delete(i.code); customRender(); customList(); };
    lb.append(ck, el("span",null,
      `${i.name} <span class="cd">${i.code} · ${i.kind}${i.unit?` · ${i.unit}`:""}</span>`));
    box.append(lb);
  });
}
function customRender(){
  const host=$("#c-cards");
  if(!S.cSel.size){ host._seq=(host._seq||0)+1;   // 로딩 중인 이전 렌더 무효화
    host.innerHTML=""; $("#c-head").innerHTML="";
    const e0=el("div",null,`좌측에서 지표를 선택하면 박스플롯이 표시된다 (최대 ${MAXC}개).`);
    e0.id="status"; host.append(e0); return; }
  const yr=+$("#c-year").value, rg=$("#c-sgg").value, bs=$("#c-basis").value;
  const chips=[...S.cSel].map(c=>`<span class="sc">${(item(c)||{}).name||c}`+
    `<button class="x" data-c="${c}" aria-label="제거">×</button></span>`).join("");
  $("#c-head").innerHTML=reportHead(rg,yr,bs,`선택 ${S.cSel.size}개`)
    +`<div class="selChips">${chips}</div>`+legendHTML();
  $("#c-head").querySelectorAll(".selChips .x").forEach(b=>b.onclick=()=>{
    S.cSel.delete(b.dataset.c); customList(); customRender(); });
  // 10개까지는 1열, 11개부터 2열로 깔아 세로 길이를 줄임
  host.classList.toggle("two", S.cSel.size>10);
  renderBoxCards(host,[...S.cSel],yr,rg,bs,false);
}
function initCustom(){
  const sd=$("#c-sido"), sg=$("#c-sgg"), yr=$("#c-year"), ar=$("#c-area");
  fillSido(sd); sd.value="경기도"; fillSgg(sg,sd.value); sg.value="41110";
  fillYears(yr,S.cat.years,S.cat.years.at(-1));
  ar.add(new Option("전체 영역(시트)","ALL"));
  Object.entries(S.cat.areas).forEach(([k,v])=>ar.add(new Option(`${k}. ${v}`,k)));
  sd.onchange=()=>{ fillSgg(sg,sd.value); customRender(); };
  [sg,yr,$("#c-basis")].forEach(x=>x.onchange=customRender);
  ar.onchange=()=>{ S.cArea=ar.value; customList(); };
  $("#c-q").oninput=e=>{ S.cQuery=e.target.value; customList(); };
  $("#c-clear").onclick=()=>{ S.cSel.clear(); customList(); customRender(); };
  $("#c-save").onclick=e=>saveReportPNG([...S.cSel],+yr.value,sg.value,$("#c-basis").value,
      `맞춤형지표_${regName(sg.value)}_${yr.value}.png`, e.target);
  // 처음 열었을 때 빈 화면 대신 첫 지표가 선택되어 있게 함
  if(!S.cSel.size){ const first=S.cat.items[0]; if(first) S.cSel.add(first.code); }
  customList(); customRender();
}

/* ---------- 탭 3: 연도별 추이 ---------- */
function trendTraces(sr, y0, y1){
  const yrs=sr.years.filter(y=>y>=y0&&y<=y1);
  const pick=code=>yrs.map(y=>valAt(sr,code,y));
  const tr=[];
  if(S.tMode==="multi"){
    S.tRegions.forEach((c,i)=>tr.push({type:S.tKind==="bar"?"bar":"scatter",
      mode:"lines+markers",x:yrs,y:pick(c),name:regName(c),
      line:{color:PAL[i%PAL.length],width:2.2},marker:{size:6,color:PAL[i%PAL.length]}}));
  }else{
    const grp=groupCodes(S.tBasis,S.tRegion);
    const per=yrs.map(y=>grp.map(c=>valAt(sr,c,y)).filter(v=>v!=null).sort((a,b)=>a-b));
    if(S.tBand){
      tr.push({type:"scatter",x:yrs,y:per.map(a=>quantile(a,.75)),line:{width:0},
        hoverinfo:"skip",showlegend:false});
      tr.push({type:"scatter",x:yrs,y:per.map(a=>quantile(a,.25)),line:{width:0},
        fill:"tonexty",fillcolor:"rgba(0,69,124,.13)",name:"Q1~Q3 밴드",
        hoverinfo:"skip"});
    }
    tr.push({type:"scatter",mode:"lines",x:yrs,y:per.map(mean),
      name:`${basisLabel(S.tBasis)} 평균(단순)`,line:{color:NAVY,width:2,dash:"dash"}});
    tr.push({type:S.tKind==="bar"?"bar":"scatter",mode:"lines+markers",x:yrs,
      y:pick(S.tRegion),name:regName(S.tRegion),
      line:{color:RED,width:2.6},marker:{size:7,color:RED}});
  }
  if(S.tNat){
    const all=sggAll().map(r=>r.code);
    tr.push({type:"scatter",mode:"lines",x:yrs,
      y:yrs.map(y=>mean(all.map(c=>valAt(sr,c,y)).filter(v=>v!=null))),
      name:"전국 평균(단순)",line:{color:GRAY,width:1.6,dash:"dot"}});
  }
  return {yrs,tr};
}
const trendLayout=(sr,big)=>({
  // 오른쪽 여백: 마지막 연도 눈금·값 라벨이 잘리지 않도록 확보함
  margin:{l:52,r:big?60:34,t:S.tVal?10+Math.round(S.fs.trend*1.3):8,b:30},
  height:(big?430:230)+(S.tVal?Math.round(S.fs.trend*2.2):0),
  font:{family:"Noto Sans KR",size:11.5},
  xaxis:{dtick:1,gridcolor:"#eef1f5"},
  yaxis:{title:{text:sr.unit||"",font:{size:11}},gridcolor:"#eef1f5",zeroline:false,
    hoverformat:",.2f"},
  legend:{orientation:"h",y:-.16,font:{size:10.5}},
  paper_bgcolor:"rgba(0,0,0,0)",plot_bgcolor:"rgba(0,0,0,0)",
  hovermode:"x unified", barmode:"group"});

/* 비동기 렌더 경합 방지 — 호출마다 순번을 올리고, await 뒤 최신 호출이 아니면 그리지 않음
   (옵션을 연달아 바꾸면 두 호출이 모두 빈 host에 카드를 붙여 같은 카드가 두 번 쌓였음) */
let _trendSeq=0;
async function trendRender(){
  const seq=++_trendSeq;                           // 안내 문구로 끝나는 호출도 이전 호출을 무효화함
  const host=$("#t-cards"); host.innerHTML="";
  const ok = S.tMode==="multi" ? S.tRegions.length : !!S.tRegion;
  if(!ok){ const e0=el("div",null,
      S.tMode==="multi"?"좌측에서 비교할 지역을 1곳 이상 추가.":"좌측에서 지역을 선택.");
    e0.id="status"; host.append(e0); return; }
  if(!S.tSel.size){ const e0=el("div",null,`좌측에서 지표를 선택 (최대 ${MAXT}개).`);
    e0.id="status"; host.append(e0); return; }
  const st=el("div",null,"데이터 로딩 중…"); st.id="status"; host.append(st);
  let series; try{ series=await Promise.all([...S.tSel].map(getSeries)); }
  catch(e){ st.textContent="데이터 로드 오류: "+e.message; return; }
  if(seq!==_trendSeq) return;                      // 더 늦게 호출된 렌더가 있으면 버림
  host.innerHTML="";                               // 카드 추가 직전 한 번 더 비움(중복 카드 방지)
  const [y0,y1]=[S.tY0,S.tY1];
  for(const sr of series){
    const card=el("div","card");
    card.append(el("h4",null,`${sr.name}${sr.unit?` <span class="meta">(${sr.unit})</span>`:""}`));
    card.append(el("div","meta",`${y0}~${y1} · ${
      S.tMode==="multi"?"복수 지역 직접 비교":`단일 지역 vs ${basisLabel(S.tBasis)} 비교집단`}`));
    const zb=el("button","zoom","확대 ↗"); zb.onclick=()=>openModal(sr.code); card.append(zb);
    const dl=el("button","dlCard","⤓ data저장");
    dl.onclick=()=>{ dl.disabled=true; const t=dl.textContent; dl.textContent="저장 중…";
      exportTrend(sr.code, y0, y1).catch(e=>alert("저장 실패: "+e.message))
        .finally(()=>{ dl.disabled=false; dl.textContent=t; }); };
    card.append(dl);
    const pd=el("div","plot"); card.append(pd); host.append(card);
    const {tr}=trendTraces(sr,y0,y1);
    Plotly.newPlot(pd,withValues(tr,S.tVal,S.fs.trend),trendLayout(sr,false),
      {...PLOTCFG,toImageButtonOptions:{...PLOTCFG.toImageButtonOptions,
        filename:`추이_${sr.code}_${y0}-${y1}`}});
  }
}
function trendChips(){
  const host=$("#t-regions"); host.innerHTML="";
  S.tRegions.forEach(c=>{ const ch=el("span","chip on",
      `${regName(c)}<span class="x">×</span>`);
    ch.onclick=()=>{ S.tRegions=S.tRegions.filter(x=>x!==c); trendChips(); trendRender(); };
    host.append(ch); });
  $("#t-addcount").textContent=`시·군·구 추가 (${S.tRegions.length}/${MAXR})`;
}
function trendList(){
  const box=$("#t-list"); box.innerHTML="";
  const q=S.tQuery.trim();
  const rows=S.cat.items.filter(i=>(S.tArea==="ALL"||i.area===S.tArea))
    .filter(i=>!q||i.name.includes(q)||i.code.toLowerCase().includes(q.toLowerCase()));
  $("#t-count").textContent=`지표 선택 (${S.tSel.size}/${MAXT})`;
  rows.forEach(i=>{
    const lb=el("label"), ck=el("input"); ck.type="checkbox"; ck.checked=S.tSel.has(i.code);
    ck.onchange=()=>{ if(ck.checked){ if(S.tSel.size>=MAXT){ ck.checked=false;
        return alert(`최대 ${MAXT}개까지 선택 가능.`);} S.tSel.add(i.code); }
      else S.tSel.delete(i.code); trendList(); trendRender(); };
    lb.append(ck, el("span",null,
      `${i.name} <span class="cd">${i.code}${i.unit?` · ${i.unit}`:""}</span>`));
    box.append(lb);
  });
}
function initTrend(){
  const yrs=S.cat.years; S.tY0=yrs.at(-6)??yrs[0]; S.tY1=yrs.at(-1);
  fillYears($("#t-y0"),yrs,S.tY0); fillYears($("#t-y1"),yrs,S.tY1);
  const sd=$("#t-sido"), sg=$("#t-sgg"); fillSido(sd); sd.value="경기도";
  fillSgg(sg,sd.value); sg.value="41110"; S.tRegion=sg.value;
  const sd2=$("#t-sido2"), sg2=$("#t-sgg2"); fillSido(sd2); sd2.value="경기도"; fillSgg(sg2,sd2.value);
  const ar=$("#t-area"); ar.add(new Option("전체 영역","ALL"));
  Object.entries(S.cat.areas).forEach(([k,v])=>ar.add(new Option(`${k}. ${v}`,k)));
  S.tSel=new Set(["B6"]); S.tRegions=["41110","41460"];   // 초기 예시: 수원·용인
  const modeSync=()=>{ $("#t-multiBox").style.display=S.tMode==="multi"?"":"none";
    $("#t-singleBox").style.display=S.tMode==="multi"?"none":""; };
  document.querySelectorAll("input[name=tmode]").forEach(r=>r.onchange=()=>{
    S.tMode=r.value; modeSync(); trendRender(); });
  sd2.onchange=()=>fillSgg(sg2,sd2.value);
  $("#t-add").onclick=()=>{ const c=sg2.value;
    if(S.tRegions.includes(c)) return;
    if(S.tRegions.length>=MAXR) return alert(`최대 ${MAXR}개 지역까지 비교 가능.`);
    S.tRegions.push(c); trendChips(); trendRender(); };
  sd.onchange=()=>{ fillSgg(sg,sd.value); S.tRegion=sg.value; trendRender(); };
  sg.onchange=()=>{ S.tRegion=sg.value; trendRender(); };
  $("#t-basis").onchange=e=>{ S.tBasis=e.target.value; trendRender(); };
  $("#t-y0").onchange=e=>{ S.tY0=+e.target.value; if(S.tY0>S.tY1){S.tY1=S.tY0;$("#t-y1").value=S.tY1;} trendRender(); };
  $("#t-y1").onchange=e=>{ S.tY1=+e.target.value; if(S.tY1<S.tY0){S.tY0=S.tY1;$("#t-y0").value=S.tY0;} trendRender(); };
  document.querySelectorAll("input[name=tkind]").forEach(r=>r.onchange=()=>{
    S.tKind=r.value; trendRender(); });
  $("#t-band").onchange=e=>{ S.tBand=e.target.checked; trendRender(); };
  $("#t-nat").onchange=e=>{ S.tNat=e.target.checked; trendRender(); };
  $("#t-val").onchange=e=>{ S.tVal=e.target.checked; trendRender(); };
  initStepper("fs-trend","trend",()=>{ if(S.tVal) trendRender(); },"값 글자");
  ar.onchange=()=>{ S.tArea=ar.value; trendList(); };
  $("#t-q").oninput=e=>{ S.tQuery=e.target.value; trendList(); };
  modeSync(); trendChips(); trendList(); trendRender();
}

/* ---------- 확대 모달(보조축 겹쳐보기) ---------- */
async function openModal(code){
  const back=el("div","modalBack"), md=el("div","modal");
  back.append(md); back.onclick=e=>{ if(e.target===back) back.remove(); };
  const sr=await getSeries(code);
  const bar=el("div","bar");
  bar.append(el("h4",null,`${sr.name}${sr.unit?` (${sr.unit})`:""}`));
  const ov=el("select"); ov.add(new Option("겹쳐보기(보조축): 없음",""));
  S.cat.items.filter(i=>i.code!==code)
    .forEach(i=>ov.add(new Option(`${i.code} ${i.name}`,i.code)));
  const cb=el("button","close","닫기"); cb.onclick=()=>back.remove();
  bar.append(ov,cb); md.append(bar);
  const pd=el("div"); md.append(pd); document.body.append(back);
  let dSeq=0;                                      // 겹쳐보기를 연달아 바꾸면 최신 선택만 그림
  const draw=async()=>{
    const seq=++dSeq;
    const {tr}=trendTraces(sr,S.tY0,S.tY1);
    const layout=trendLayout(sr,true);
    if(ov.value){
      const s2=await getSeries(ov.value);
      if(seq!==dSeq) return;
      const yrs=s2.years.filter(y=>y>=S.tY0&&y<=S.tY1);
      const base = S.tMode==="multi" ? (S.tRegions[0]??null) : S.tRegion;
      tr.push({type:"scatter",mode:"lines+markers",x:yrs,
        y:yrs.map(y=>valAt(s2,base,y)),yaxis:"y2",
        name:`[보조축] ${s2.name} — ${regName(base)}`,
        line:{color:"#E65100",width:2,dash:"dashdot"},marker:{size:6,color:"#E65100"}});
      layout.yaxis2={overlaying:"y",side:"right",gridcolor:"rgba(0,0,0,0)",
        title:{text:s2.unit||"",font:{size:11}},hoverformat:",.2f",zeroline:false};
    }
    Plotly.newPlot(pd,withValues(tr,S.tVal,S.fs.trend),layout,{...PLOTCFG,
      toImageButtonOptions:{...PLOTCFG.toImageButtonOptions,filename:`추이확대_${code}`}});
  };
  ov.onchange=draw; draw();
}

/* ---------- 탭 4: 지도(단계구분도) ---------- */
function jenksBreaks(vals, k){                     // Fisher–Jenks 자연분류
  const d=[...vals].sort((a,b)=>a-b), n=d.length;
  if(n<=k) return [...new Set(d)];
  const mat1=Array.from({length:n+1},()=>Array(k+1).fill(0));
  const mat2=Array.from({length:n+1},()=>Array(k+1).fill(0));
  for(let i=1;i<=k;i++){ mat1[1][i]=1; mat2[1][i]=0;
    for(let j=2;j<=n;j++) mat2[j][i]=Infinity; }
  for(let l=2;l<=n;l++){
    let s1=0,s2=0,w=0;
    for(let m=1;m<=l;m++){
      const i3=l-m+1, val=d[i3-1];
      s2+=val*val; s1+=val; w++;
      const v=s2-(s1*s1)/w, i4=i3-1;
      if(i4!==0) for(let j=2;j<=k;j++)
        if(mat2[l][j]>=v+mat2[i4][j-1]){ mat1[l][j]=i3; mat2[l][j]=v+mat2[i4][j-1]; }
    }
    mat1[l][1]=1; mat2[l][1]=s2-(s1*s1)/w;
  }
  const brk=Array(k+1); brk[k]=d[n-1]; brk[0]=d[0];
  let cnt=n;
  for(let j=k;j>=2;j--){ brk[j-1]=d[mat1[cnt][j]-2]; cnt=mat1[cnt][j]-1; }
  return brk.slice(1);                              // 상한 k개
}
function classBreaks(vals, method, k){
  const d=[...vals].sort((a,b)=>a-b), n=d.length;
  if(!n) return [];
  if(new Set(d).size<=k) return [...new Set(d)];
  if(method==="equal"){ const mn=d[0],mx=d[n-1],st=(mx-mn)/k;
    return Array.from({length:k},(_,i)=>i===k-1?mx:mn+st*(i+1)); }
  if(method==="quantile")
    return Array.from({length:k},(_,i)=>i===k-1?d[n-1]:quantile(d,(i+1)/k));
  return jenksBreaks(d,k);
}
const classIdx=(v,brk)=>{ for(let i=0;i<brk.length;i++) if(v<=brk[i]) return i;
  return brk.length-1; };
async function getGeo(){
  if(!S.mGeo) S.mGeo=loadJSON("data/geo/sigungu.json");
  return S.mGeo;
}
function mapList(){
  const box=$("#m-list"); box.innerHTML="";
  const q=S.mQuery.trim();
  const rows=S.cat.items.filter(i=>(S.mArea==="ALL"||i.area===S.mArea))
    .filter(i=>!q||i.name.includes(q)||i.code.toLowerCase().includes(q.toLowerCase()));
  rows.forEach(i=>{
    const lb=el("label"), rd=el("input"); rd.type="radio"; rd.name="m-ind";
    rd.checked=S.mCode===i.code;
    rd.onchange=()=>{ S.mCode=i.code; mapRender(); };
    lb.append(rd, el("span",null,
      `${i.name} <span class="cd">${i.code}${i.unit?` · ${i.unit}`:""}</span>`));
    box.append(lb);
  });
  if(!rows.length) box.append(el("div",null,"조건에 맞는 지표가 없다.")).style?0:0;
}
let _mapSeq=0;                                     // 비동기 렌더 경합 방지(trendRender와 동일)
async function mapRender(){
  if(!S.mCode){ return; }
  const seq=++_mapSeq;
  const year=+$("#m-year").value, method=$("#m-method").value,
        k=+$("#m-k").value, rev=$("#m-rev").value==="1",
        pal=$("#m-pal").value, lblMode=$("#m-label").value;
  $("#m-title").textContent="지도 로딩 중…"; $("#m-info").textContent="";
  let geo,sr;
  try{ [geo,sr]=await Promise.all([getGeo(), getSeries(S.mCode)]); }
  catch(e){ if(seq===_mapSeq) $("#m-title").textContent="데이터 로드 오류: "+e.message; return; }
  if(seq!==_mapSeq) return;                        // 늦게 도착한 이전 지표가 최신 지도를 덮어쓰지 않게 함
  const rows=sggAll().map(r=>({code:r.code, name:`${r.sido} ${r.sigungu}`,
      sido:r.sido, short:r.sigungu, v:valAt(sr,r.code,year)}));
  // 나의 지역 · 비교집단 · 표시 범위 · 배경
  const selSgg=$("#m-sgg").value, basis=$("#m-basis").value,
        vmode=$("#m-view").value, onBase=$("#m-base").value==="osm",
        scope=$("#m-scope").value;
  const vSet=new Set(viewCodes(vmode, selSgg));
  let view=rows.filter(r=>vSet.has(r.code));
  if(!view.length) view=rows;                       // 선택이 비면 전국으로 되돌림
  const viewSet=new Set(view.map(r=>r.code));
  const grpSet=new Set(groupCodes(basis, selSgg));  // 통계·순위용 비교집단
  const has=view.filter(r=>r.v!=null), miss=view.filter(r=>r.v==null);
  // 계급 구간 산출 모집단 — 전국 기준이면 화면 밖 지역까지 포함해 비교 가능성 유지
  const brkPool=(scope==="all" ? rows : rows.filter(r=>grpSet.has(r.code)))
    .filter(r=>r.v!=null).map(r=>r.v);
  $("#m-title").innerHTML=`${sr.name}${sr.unit?` <span class="meta">(${sr.unit})</span>`:""}`;
  if(!has.length){
    $("#m-sub").textContent=`${year}년 · 해당 연도 시·군·구 데이터 없음`;
    Plotly.purge("m-plot"); $("#m-legend").innerHTML=""; return;
  }
  const brk=classBreaks(brkPool, method, k);
  const cols=rampColors(brk.length, rev, pal);
  // 이산 색계급용 colorscale(z=계급 인덱스)
  const cs=cols.flatMap((c,i)=>[[i/cols.length,c],[(i+1)/cols.length,c]]);
  const CT=choroType(onBase);
  // 배경 지도 위에서는 타일이 비치도록 살짝 투명하게 칠함(rcssp_map과 동일한 0.78)
  const op=onBase?{marker:{line:{color:"#fff",width:.6},opacity:.78}}
                 :{marker:{line:{color:"#fff",width:.5}}};
  const data=[];
  if(miss.length) data.push({type:CT, geojson:geo,
    locations:miss.map(r=>r.code), z:miss.map(()=>0),
    colorscale:[[0,"#e6eaef"],[1,"#e6eaef"]], showscale:false, ...op,
    customdata:miss.map(r=>[r.name]),
    hovertemplate:"%{customdata[0]}<br>데이터 없음<extra></extra>"});
  data.push({type:CT, geojson:geo,
    locations:has.map(r=>r.code),
    z:has.map(r=>classIdx(r.v,brk)), zmin:-.5, zmax:cols.length-.5,
    colorscale:cs, showscale:false, ...op,
    customdata:has.map(r=>[r.name, fmt(r.v,sr.unit)]),
    hovertemplate:"%{customdata[0]}<br>%{customdata[1]}<extra></extra>"});
  // 라벨(지역명·값) — 값 있는 지역은 계급색 기준, 없는 지역은 회색 배경 기준
  const lblRows=[
    ...has.map(r=>({code:r.code, short:r.short, vTxt:fmt(r.v,sr.unit),
                    fill:cols[classIdx(r.v,brk)]})),
    ...(lblMode==="name"||lblMode==="both"
        ? miss.map(r=>({code:r.code, short:r.short, vTxt:"", fill:"#e6eaef"})) : [])];
  const lt=mapLabelTrace(geo, lblRows, lblMode, S.fs.map, onBase);
  if(lt) data.push(lt);
  // 나의 지역 강조 — 같은 칸을 굵은 테두리로 한 번 더 덧그림
  if(selSgg && viewSet.has(selSgg)){
    const sel=view.find(r=>r.code===selSgg);
    data.push({type:CT, geojson:geo, locations:[selSgg],
      z:[sel.v!=null?classIdx(sel.v,brk):0], zmin:-.5, zmax:cols.length-.5,
      colorscale:sel.v!=null?cs:[[0,"#e6eaef"],[1,"#e6eaef"]], showscale:false,
      marker:{line:{color:REFC.target,width:2.6}, ...(onBase?{opacity:.9}:{})},
      customdata:[[sel.name, fmt(sel.v,sr.unit)]],
      hovertemplate:"%{customdata[0]}<br>%{customdata[1]}<extra></extra>"});
  }
  const layout=mapBaseLayout(onBase, geo, view.map(r=>r.code), 620);
  // 배경 지도 모드에서는 타일 로딩이 끝나야 newPlot이 완료되므로,
  // 범례·부제는 기다리지 않고 먼저 그림(오프라인에서도 수치는 보이게 함)
  const gdP=Plotly.newPlot("m-plot", data, layout,
    {...PLOTCFG, topojsonURL:"assets/topojson/",
     toImageButtonOptions:{...PLOTCFG.toImageButtonOptions,
      filename:`지도_${sr.code}_${year}`}});
  // 범례(계급 구간·지역 수)
  const cnt=cols.map((_,i)=>has.filter(r=>classIdx(r.v,brk)===i).length);
  let lo=Math.min(...has.map(r=>r.v));
  $("#m-legend").innerHTML=`<div class="mapLegend">`+cols.map((c,i)=>{
    const hi=brk[i], lab=`${fmt(lo,"")} ~ ${fmt(hi,"")}`; lo=hi;
    return `<span class="it"><span class="sw" style="background:${c}"></span>${lab}
      <span class="cd">(${cnt[i]})</span></span>`;}).join("")+
    (miss.length?`<span class="it"><span class="sw" style="background:#e6eaef"></span>
      데이터 없음 <span class="cd">(${miss.length})</span></span>`:"")+`</div>`;
  const mtd={jenks:"자연분류(Fisher–Jenks)",quantile:"등분위",equal:"등간격"}[method];
  const scopeLab=scope==="all"?"전국 기준":"비교집단 기준";
  const vLab=(VIEW_OPTS.find(o=>o[0]===vmode)||[,""])[1];
  $("#m-sub").textContent=
    `${year}년 · ◆ ${regName(selSgg)} · ${vLab} ${view.length}개 표시 · `+
    `${basisLabel(basis)} 비교 · ${mtd} ${cols.length}계급(${scopeLab}) · n=${has.length}`;
  // 순위는 표시 범위와 무관하게 전국·비교집단 기준으로 산출함
  const natAll=rows.filter(r=>r.v!=null).sort((a,b)=>b.v-a.v);
  const grpAll=rows.filter(r=>grpSet.has(r.code)&&r.v!=null).sort((a,b)=>b.v-a.v);
  const showInfo=code=>{
    const v=rows.find(r=>r.code===code); if(!v||v.v==null) return;
    const rank=natAll.findIndex(r=>r.code===code)+1;
    const inGrp=grpAll.findIndex(r=>r.code===code)+1;
    $("#m-info").innerHTML=`<b style="color:${RED}">${v.name}</b> — ${fmt(v.v,sr.unit)}
      · 전국 ${rank}위/${natAll.length}`+
      (basis!=="전국"&&inGrp>0
        ? ` · ${basisLabel(basis)} 내 ${inGrp}위/${grpAll.length}`:"")+
      ` (내림차순)`;
  };
  showInfo(selSgg);                                  // 초기 표시는 나의 지역
  // 엑셀 내려받기 — 화면에 그린 표시 지역·계급 구간을 그대로 넘김
  const dlb=$("#m-dl");
  dlb.onclick=()=>{ dlb.disabled=true; const t=dlb.textContent; dlb.textContent="저장 중…";
    exportMap(S.mCode, year, selSgg, basis, view, brk, mtd, String(k))
      .catch(e=>alert("저장 실패: "+e.message))
      .finally(()=>{ dlb.disabled=false; dlb.textContent=t; }); };
  const gd=await gdP;
  if(seq!==_mapSeq) return;                        // 이전 호출의 클릭 핸들러(옛 데이터) 중복 등록 방지
  gd.on("plotly_click", ev=>{
    const p=ev.points?.[0]; if(!p||!p.location) return;     // 라벨·결측 레이어 제외
    if(viewSet.has(p.location)) showInfo(p.location);
  });
}
function initMap(){
  fillYears($("#m-year"),S.cat.years,S.cat.years.at(-1));
  const ar=$("#m-area"); ar.add(new Option("전체 영역","ALL"));
  Object.entries(S.cat.areas).forEach(([kk,v])=>ar.add(new Option(`${kk}. ${v}`,kk)));
  ar.onchange=()=>{ S.mArea=ar.value; mapList(); };
  $("#m-q").oninput=e=>{ S.mQuery=e.target.value; mapList(); };
  fillPalette($("#m-pal"),"navy"); fillLabelSel($("#m-label"));
  // 나의 지역 + 비교집단 — 비교집단이 지도에 그릴 지역 집합을 결정하고, 나의 지역은 강조됨
  const msd=$("#m-sido"), msg=$("#m-sgg");
  fillSido(msd); msd.value="경기도"; fillSgg(msg,msd.value); msg.value="41110";
  msd.onchange=()=>{ fillSgg(msg,msd.value); mapRender(); };
  fillViewSel($("#m-view")); fillBaseSel($("#m-base"));
  ["m-year","m-method","m-k","m-rev","m-pal","m-label",
   "m-sgg","m-basis","m-view","m-base","m-scope"]
    .forEach(id=>$("#"+id).onchange=mapRender);
  initStepper("fs-map","map",()=>{ if($("#m-label").value!=="none") mapRender(); },"라벨 글자");
  $("#m-save").onclick=()=>{ const gd=document.getElementById("m-plot");
    if(gd&&gd.data) Plotly.downloadImage(gd,{format:"png",scale:2,
      filename:`지도_${S.mCode}_${$("#m-year").value}`}); };
  S.mCode="B6"; mapList(); mapRender();      // 초기: 노인인구비율
}

/* ---------- 차트 폭 재계산 ----------
   Plotly는 그리는 시점의 컨테이너 폭으로 크기를 잡음. 사이드바 접이식 그룹을 펼치거나
   탭을 전환해 폭이 바뀌면 이전 폭 그대로 남아 오른쪽이 잘려 보였음.
   보이는 영역의 차트를 한 번에 다시 맞춰 줌. */
let _fitTimer=null;
function fitPlots(root){
  clearTimeout(_fitTimer);
  _fitTimer=setTimeout(()=>{
    const scope=root||document;
    scope.querySelectorAll(".js-plotly-plot").forEach(gd=>{
      if(gd.offsetParent===null) return;              // 숨겨진 탭은 건너뜀
      try{ Plotly.Plots.resize(gd); }catch(e){}
    });
  },80);
}
/* 컨테이너 폭 변화를 직접 감시(창 크기 변경 외의 경우까지 포함) */
function watchWidth(){
  if(typeof ResizeObserver==="undefined") return;
  let last=new Map();
  const ro=new ResizeObserver(es=>{
    let changed=false;
    for(const e of es){
      const w=Math.round(e.contentRect.width);
      if(last.get(e.target)!==w){ last.set(e.target,w); changed=true; }
    }
    if(changed) fitPlots();
  });
  document.querySelectorAll("main.content").forEach(m=>ro.observe(m));
}

/* ---------- 사이드바 높이 맞추기 ----------
   사이드바는 탭 줄 아래(top:56px)에 붙지만, 페이지 맨 위에서는 제목 머리말(88px) 아래에서
   시작하므로 고정 max-height를 쓰면 아래쪽이 화면 밖으로 나감. 현재 위치를 재서 남은 높이만 줌.
   (지역별 지표 현황·맞춤형은 사이드바가 페이지와 함께 스크롤되므로 대상이 아님) */
let _fitReq=0;
function fitPanels(){
  cancelAnimationFrame(_fitReq);
  _fitReq=requestAnimationFrame(()=>{
    document.querySelectorAll("section.page aside.panel").forEach(a=>{
      if(a.offsetParent===null) return;                       // 숨은 탭은 건너뜀
      if(getComputedStyle(a).position!=="sticky"){ a.style.maxHeight=""; return; }
      const top=a.getBoundingClientRect().top;
      a.style.maxHeight=Math.max(240, Math.round(window.innerHeight-Math.max(top,0)-16))+"px";
    });
    // GIS 탭: iframe이 남은 화면 높이를 그대로 쓰게 함(탭 줄이 두 줄로 접히는 폭에서도 맞음)
    const gw=$("#page-gis .gisWrap");
    if(gw && gw.offsetParent!==null){
      // 하한은 style.css의 --gisMin 한 곳에서 읽음 — 여기에 숫자를 또 두면 서로 어긋남.
      // 못 읽으면 하한을 적용하지 않고 CSS의 min-height에 맡김
      const min=parseFloat(getComputedStyle(gw).getPropertyValue("--gisMin"));
      const want=Math.round(window.innerHeight-gw.getBoundingClientRect().top-12);
      gw.style.height=(Number.isFinite(min)?Math.max(min,want):want)+"px";
    }
  });
}

/* ---------- 탭 전환·초기화 ---------- */
function showTab(t){ S.tab=t;
  document.querySelectorAll("nav.tabs button").forEach(b=>b.classList.toggle("on",b.dataset.tab===t));
  document.querySelectorAll("section.page").forEach(p=>p.style.display=p.id==="page-"+t?"":"none");
  document.body.classList.toggle("gisTab", t==="gis");   // GIS는 화면 높이에 맞추므로 하단 각주를 숨김
  window.scrollTo(0,0);
  fitPanels();                        // 탭마다 사이드바 길이가 달라 다시 맞춤
  fitPlots($("#page-"+t));            // 숨어 있는 동안 폭이 어긋난 차트를 다시 맞춤
}
async function boot(){
  try{
    S.cat=await loadJSON("data/catalog.json",{cache:"no-cache"});
    S.regions=await loadJSON(`data/regions.json?v=${encodeURIComponent(S.cat.generated_at)}`);
  }catch(e){ $("#home-stats").innerHTML=
    `<div class="stat"><div class="lab">데이터 로드 오류: ${e.message}<br>data/ 폴더 존재 여부 확인 필요</div></div>`;
    return; }
  const yrs=S.cat.years;
  const nKey=KEY_CODES.filter(c=>item(c)).length;
  $("#home-stats").innerHTML=`
    <div class="stat"><div class="num">${nKey}</div><div class="lab">핵심지표<br><span class="cd">지역별 지표 현황 기본 화면</span></div></div>
    <div class="stat"><div class="num">${S.cat.n_indicators}</div><div class="lab">전체지표<br><span class="cd">공식 지표 전체</span></div></div>
    <div class="stat"><div class="num">${S.cat.n_datasets}</div><div class="lab">지역별 데이터<br><span class="cd">지표 + 구성데이터</span></div></div>
    <div class="stat"><div class="num">${S.cat.n_sigungu}</div><div class="lab">분석 대상 시·군·구</div></div>
    <div class="stat"><div class="num">${yrs[0]}~${yrs.at(-1)}</div><div class="lab">수록 연도</div></div>`;
  $("#sub-line").textContent=
    `${yrs.at(-1)}년도 지역사회보장지표 · 출처: 한국보건사회연구원(KIHASA) · 데이터 기준 ${S.cat.generated_at.slice(0,10)}`;
  document.querySelectorAll("nav.tabs button").forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
  document.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>showTab(b.dataset.go));
  initFocus(); initCustom(); initTrend(); initMap(); showTab("home");
  if(typeof initBuilder==="function") initBuilder();
  if(typeof initNLQ==="function") initNLQ();
  watchWidth();
  fitPanels();
  addEventListener("scroll",fitPanels,{passive:true});
  addEventListener("resize",fitPanels);
  // 접이식 옵션을 펼치면 사이드바 폭이 바뀌므로 차트를 다시 맞춤
  document.querySelectorAll("details").forEach(d=>d.addEventListener("toggle",()=>{ fitPanels(); fitPlots(); }));
}
if(typeof document!=="undefined") document.addEventListener("DOMContentLoaded", boot);
