/* 자연어 지표 생산(NLQ) — Gemini API(BYOK), gemini.js·builder.js 이후 로드
   역할: 자연어 → 산식 명세(JSON) 번역만 수행. 계산·검증·시각화는 기존 빌더 경로 재사용.
   외부 전송: 질의문 + 지표 카탈로그(공개 메타)만. 지표 값 데이터는 전송하지 않음.
   키 보관·모델 선택·폴백·연결 확인은 gemini.js(GEM)가 맡고, 이 파일은 화면 표시만 담당함. */
"use strict";

const NLQ_COEF=[1,100,1000,100000,0.001,0.000001];
const escH=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const AIS_LINK='<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>';

/* ---------- 키 상태 ----------
   need 미등록 · idle 등록됨(오늘 미확인) · busy 확인 중 · ok 정상 작동(실제 생성까지 확인)
   fail 확인 실패 · force 확인을 건너뛰고 사용 */
const Q={state:"need", res:null, note:""};
const QLBL={need:"키 미등록", idle:"등록됨 · 확인 전", busy:"확인 중…", ok:"정상 작동",
            fail:"확인 실패", force:"확인 생략하고 사용"};
function qState(s, note){ Q.state=s; if(note!==undefined) Q.note=note; nlqSync(); }

function nlqSync(){
  const has=!!GEM.getKey();
  if(!has) Q.state="need";
  const s=Q.state;
  const chip=$("#q-chip"); chip.dataset.s=s; chip.textContent=QLBL[s];
  $("#q-go").disabled=!(has && ["ok","idle","force"].includes(s));
  $("#q-key").textContent=has?"🔑 키 확인·변경":"🔑 API 키 등록";
  $("#q-text").placeholder=has
    ?"만들고 싶은 지표를 문장으로 설명 (예: 노인 천 명당 노인복지시설 수)"
    :"먼저 [API 키 등록]에서 Gemini API 키를 등록할 것 — 사용법은 [사용 안내] 참조";
  const el=$("#q-keystate");
  if(!has){ el.innerHTML="키 미등록 — 이 기능만 비활성이며 아래 수동 빌더는 그대로 사용 가능함"; return; }
  const u=GEM.usage();
  const model=(Q.res&&Q.res.gen&&Q.res.gen.model)||u.vmodel;
  const bits=[`<span class="qdot" data-s="${s}"></span><b>${QLBL[s]}</b>`];
  if(s==="ok"&&model) bits.push(`응답 모델 ${escH(model)}`);
  if(Q.note) bits.push(escH(Q.note));
  bits.push(GEM.keyScope()==="local"?"키 보관: 이 브라우저에 저장":"키 보관: 이 탭에서만(닫으면 삭제)");
  if(u.total) bits.push(`오늘 ${u.total}회 호출`);
  if(GEM.storageBlocked()) bits.push("브라우저 저장소가 막혀 새로고침하면 키가 지워짐");
  el.innerHTML=bits.join(" · ")+(s!=="busy"?` <button class="linkbtn" id="q-recheck" type="button">다시 확인</button>`:"");
  const rb=$("#q-recheck"); if(rb) rb.onclick=()=>{ GEM.clearModelCache(); nlqVerify(true); };
}

/* ---------- 연결 확인 점검표(4단계) ---------- */
const STEP_IC={wait:"○", run:"…", ok:"✓", bad:"✗", warn:"△"};
function stepRows(res, trying){
  const key=GEM.getKey(), rows=[];
  const looks=GEM.keyLooksOk(key);
  rows.push([looks?"ok":"warn", "① API 키 입력",
    `${key.length}자 · ${looks?"AIza… 형식":"일반 형식(AIza…, 39자)과 다름 — [보기]로 붙여넣기가 온전한지 확인할 것"}`]);
  rows.push(["ok", "② 키 보관",
    GEM.keyScope()==="local"?"이 브라우저에 저장(직접 삭제 전까지 유지)":"이 탭에서만(탭을 닫으면 삭제)"]);
  if(!res){
    rows.push(trying?["ok","③ 모델 목록 조회","완료"]:["run","③ 모델 목록 조회","조회 중…"]);
    rows.push(trying?["run","④ 실제 생성 1회",`시도 중: ${escH(trying)}`]:["wait","④ 실제 생성 1회",""]);
    return rows;
  }
  const L=res.list, G=res.gen;
  rows.push(L.ok?["ok","③ 모델 목록 조회",`쓸 수 있는 모델 ${L.count}개`]
    : G.fatal&&!G.tried.length?["bad","③ 모델 목록 조회",escH(L.error)]
    : ["warn","③ 모델 목록 조회",`목록을 받지 못해 내장 이름으로 진행함 (${escH(L.error)})`]);
  rows.push(G.ok?["ok","④ 실제 생성 1회",`응답 모델 <b>${escH(G.model)}</b> · 받은 응답 "${escH(G.sample)}"`]
    : G.fatal&&!G.tried.length?["wait","④ 실제 생성 1회","③에서 멈춰 시도하지 않음"]
    : ["bad","④ 실제 생성 1회",escH(G.error)]);
  return rows;
}
function drawSteps(res, trying){
  const box=$("#q-mtest"); box.style.display="block";
  const rows=stepRows(res, trying);
  const tail=res?(res.ok
      ?`<div class="qverdict ok">등록·작동 확인 완료 — [AI 해석]을 쓸 수 있음</div>`
      :`<div class="qverdict bad">작동 확인 실패 — 아래 조치 안내를 따를 것</div>`):"";
  box.innerHTML=`<ol class="qsteps">${rows.map(([st,t,d])=>
    `<li data-st="${st}"><span class="ic">${STEP_IC[st]}</span><span><b>${t}</b>${
      d?`<br><span class="cd">${d}</span>`:""}</span></li>`).join("")}</ol>${tail}`;
}

/* 사유별 조치 안내 — 기다려도 안 풀리는 계정 문제와 일시적 문제를 가름 */
function fixHtml(g, pick){
  const site=`${location.protocol}//${location.host}/*`;
  const M={
    nokey:"키가 입력되지 않음.",
    key:`키가 거부됨. 복사할 때 일부가 빠지지 않았는지 [보기]로 확인할 것(앞뒤 공백·따옴표는 자동 제거함). 계속 거부되면 ${AIS_LINK}에서 새 키를 발급할 것.`,
    referrer:`이 키에 <b>웹사이트 제한</b>이 걸려 이 주소에서의 호출이 막힘. Google Cloud 콘솔 → API 및 서비스 → 사용자 인증 정보 → 해당 키 → 웹사이트 제한에 <code>${escH(site)}</code> 를 추가하거나 제한을 풀 것.`,
    service:`이 키가 속한 프로젝트에서 <b>Generative Language API가 꺼져 있음</b>(Cloud 콘솔에서 만든 키에서 흔함). ${
      g.activationUrl?`<a href="${escH(g.activationUrl)}" target="_blank" rel="noopener">사용 설정 화면</a>에서 [사용]을 누르거나, `:""}${AIS_LINK}에서 새로 발급하는 편이 가장 간단함.`,
    suspended:`구글이 이 키의 프로젝트를 정지함. ${AIS_LINK}에서 새 프로젝트로 키를 발급할 것.`,
    location:"접속 지역(또는 기관 프록시 경유 지역)에서 Gemini API를 쓸 수 없다는 응답임. 다른 네트워크에서 확인할 것.",
    billing:`계정의 선불 크레딧이 소진됨 — 기다리거나 모델을 바꿔도 풀리지 않음. ${AIS_LINK}에서 결제·크레딧을 확인할 것.`,
    "quota-day":`오늘 무료 몫을 모두 씀. <b>${escH(GEM.resetText())}</b>(태평양 자정)에 되돌아옴. 그동안 아래 수동 빌더는 그대로 쓸 수 있음.`,
    "quota-minute":"분당 호출 한도에 걸림. 1분쯤 뒤 [다시 확인]을 누를 것.",
    retired:`<b>${escH(g.retired)}</b> 모델이 내려감${g.replacement?` — 구글이 <b>${escH(g.replacement)}</b>를 대신 쓰라고 알려 옴`:""}. [자동 모델로 되돌려 다시 확인]을 누를 것.`,
    network:"Google 서버(generativelanguage.googleapis.com)에 연결하지 못함. 기관 내부망·방화벽에서 막혔을 수 있으므로 인터넷이 되는 환경에서 확인할 것.",
    empty:"모델이 빈 응답을 냄. 잠시 뒤 다시 확인할 것.",
  };
  let h=M[g.kind]||(pick?`<b>${escH(pick)}</b> 모델을 고정한 상태임. [자동 모델로 되돌려 다시 확인]을 누를 것.`
                         :"모든 모델이 요청을 거절함. 아래 시도 결과를 보고 잠시 뒤 다시 확인할 것.");
  if(g.tried&&g.tried.length) h+=`<details class="qtried"><summary>모델별 시도 결과 ${g.tried.length}건</summary>${
    g.tried.map(([m,r])=>`<div><code>${escH(m)}</code> — ${escH(r)}</div>`).join("")}</details>`;
  return h;
}

/* 우선 모델 선택 상자 — 기억한 이름이 목록에서 사라졌으면 (목록에 없음)을 달아 그대로 보여 줌 */
function fillModels(list, cur){
  const sel=$("#q-model"), want=cur==null?GEM.getPreferred():cur;
  sel.innerHTML=""; sel.add(new Option("자동 — 무료 몫이 넉넉한 순(권장)",""));
  (list||[]).forEach(m=>sel.add(new Option(m,m)));
  if(want&&!(list||[]).includes(want)) sel.add(new Option(`${want} (목록에 없음)`,want));
  sel.value=want||"";
  $("#q-modelrow").hidden=!(list&&list.length);
}

async function nlqVerify(fromLine){
  if(!GEM.getKey()){ qState("need",""); return; }
  qState("busy","");
  const pick=$("#q-model").value||"";
  let trying="";
  if(!fromLine) drawSteps(null,"");
  const res=await GEM.verifyKey({model:pick, onTry:m=>{ trying=m; if(!fromLine) drawSteps(null,m); }});
  Q.res=res;
  drawSteps(res,"");
  fillModels(res.models, pick);
  const fix=$("#q-fix");
  if(res.ok){
    if(res.gen.switchedFrom){ GEM.setPreferred(res.gen.model); fillModels(res.models, res.gen.model); }
    qState("ok", res.gen.switchedFrom?`${res.gen.switchedFrom} 모델이 내려가 자동 교체함`:"");
    fix.hidden=true;
  }else{
    qState("fail","");
    fix.innerHTML=fixHtml(res.gen, pick); fix.hidden=false;
    // 모달 밖(다시 확인)에서 실패하면 입력창 아래에도 사유를 보임
    if(fromLine){ $("#q-result").style.display="block";
      $("#q-result").innerHTML=`<b class="qerr">연결 확인 실패</b> — ${escH(res.gen.error)}<div class="qfix">${fixHtml(res.gen,pick)}</div>`; }
  }
  $("#q-auto").hidden=!(!res.ok && (pick || res.gen.kind==="retired"));
  $("#q-force").hidden=res.ok;
}

/* ---------- 프롬프트 ---------- */
function nlqSystem(){
  const lines=S.cat.items.map(i=>{
    const ys=i.years_sgg, yr=ys.length?`${ys[0]}-${ys.at(-1)}`:"none";
    return `${i.code}|${i.name}|${i.unit||"-"}|${yr}`; }).join("\n");
  return `역할: 한국 지역사회보장지표 대시보드의 산식 설계 보조.
사용자의 자연어 설명을 아래 변수 목록만 사용해 파생지표 명세(JSON)로 번역함.

[변수 목록: 코드|이름|단위|시군구 가용연도]
${lines}

[규칙]
1. num(분자, 합산 가능)·den(분모, 1개 또는 null)은 반드시 위 목록의 코드만 사용. 목록에 없는 코드 생성 금지.
2. "~당" 표현은 나눗셈으로 해석: 인구·가구 분모는 Z 계열 우선(예: 노인 천 명당→den=Z0_31 유형, coef=1000).
3. coef는 {1, 100, 1000, 100000, 0.001, 0.000001} 중 선택. 비율(%)은 100, 천 명당은 1000, 십만 명당은 100000, 큰 예산값 축소는 0.001 또는 0.000001.
4. name: 15자 내외 한국어 가칭. unit: %, 명, 개소, 천 원 등 결과 단위.
5. desc: 지표 의미와 해석 방향 1~2문장, 보고서체 반말.
6. 요청 취지에 맞는 변수가 목록에 없으면 num을 빈 배열로 하고 desc에 사유 기재.
7. JSON 외 다른 텍스트 출력 금지.`;
}
const NLQ_SCHEMA={type:"OBJECT",properties:{
  num:{type:"ARRAY",items:{type:"STRING"}},
  den:{type:"STRING",nullable:true},
  coef:{type:"NUMBER"},
  name:{type:"STRING"}, unit:{type:"STRING"}, desc:{type:"STRING"}},
  required:["num","name"]};

/* ---------- 해석 결과 검증·적용 ---------- */
function nlqApply(spec, model){
  const bad=[...(spec.num||[]), ...(spec.den?[spec.den]:[])].filter(c=>!item(c));
  const num=(spec.num||[]).filter(c=>item(c));
  if(!num.length){
    $("#q-result").style.display="block";
    $("#q-result").innerHTML=`<b class="qerr">해석 실패</b> — ${
      escH(spec.desc||"요청에 맞는 변수를 목록에서 찾지 못함.")}${
      bad.length?`<br><span class="cd">목록에 없는 코드 제외됨: ${escH(bad.join(", "))}</span>`:""}`;
    return;
  }
  B.num=[...new Set(num)];
  B.den=(spec.den&&item(spec.den))?spec.den:null;
  const cf=NLQ_COEF.includes(spec.coef)?spec.coef:1;
  B.coef=cf; $("#b-coef").value=String(cf);      // 산식 표기 경합 방지(선반영)
  $("#b-name").value=(spec.name||"").slice(0,40);
  $("#b-unit").value=(spec.unit||"").slice(0,12);
  refresh();                                          // 기존 미리보기·경고 경로 재사용
  $("#q-result").style.display="block";
  $("#q-result").innerHTML=
    `<b>가칭</b> ${escH($("#b-name").value||"(자동)")} ` +
    `<span class="cd">· 해석 모델 ${escH(model)}</span><br>`+
    `<b>산식</b> ${formulaText()}<br>`+
    `<b>설명</b> ${escH(spec.desc||"—")}`+
    (bad.length?`<br><span class="cd qerr">⚠ 목록에 없는 코드 제외됨: ${
      escH(bad.join(", "))} — 산식 확인 필요</span>`:"")+
    `<br><span class="cd">아래 슬롯·미리보기에서 수치를 확인·수정한 뒤 [그래프·지도 생성]을 누를 것.</span>`;
}

async function nlqRun(){
  const q=$("#q-text").value.trim();
  if(!q) return;
  const bt=$("#q-go"); bt.disabled=true; const t0=bt.textContent; bt.textContent="해석 중…";
  $("#q-result").style.display="none"; $("#q-status").textContent="";
  try{
    const {model,text}=await GEM.generate({system:nlqSystem(), prompt:q, json:true, schema:NLQ_SCHEMA,
      temperature:0.1, onTry:m=>{ $("#q-status").textContent=`모델 시도 중: ${m}`; }});
    if(Q.state==="idle"||Q.state==="force") qState("ok","");     // 실제 생성이 됐으므로 작동 확인으로 봄
    let spec;
    try{ spec=JSON.parse(text.replace(/```json|```/g,"").trim()); }
    catch(e){ throw new Error("응답 JSON 해석 실패 — 다시 시도할 것"); }
    nlqApply(spec, model);
    $("#q-status").textContent="";
  }catch(e){
    $("#q-status").textContent="";
    $("#q-result").style.display="block";
    $("#q-result").innerHTML=`<b class="qerr">호출 실패</b> — ${escH(e.message)}`+
      (e.kind?`<div class="qfix">${fixHtml({kind:e.kind, error:e.message, retired:e.retired||"",
        replacement:e.replacement||"", activationUrl:e.activationUrl||"", tried:e.tried||[]},"")}</div>`:"");
    if(e.fatal) qState("fail","");
  }
  bt.textContent=t0; nlqSync();
}

/* ---------- 초기화·모달 ---------- */
const storeMode=()=>(document.querySelector('input[name=q-store]:checked')||{}).value==="local";
function openKeyModal(){
  $("#q-modal").style.display="flex";
  $("#q-kin").value=GEM.getKey(); $("#q-kin").type="password"; $("#q-kshow").textContent="보기";
  const local=GEM.keyScope()==="local";
  document.querySelectorAll('input[name=q-store]').forEach(r=>{ r.checked=(r.value==="local")===local; });
  if(Q.res){ drawSteps(Q.res,""); fillModels(Q.res.models, null); }
  else{ $("#q-mtest").style.display="none"; $("#q-mtest").innerHTML=""; fillModels([], null); }
  $("#q-fix").hidden=Q.state!=="fail";
  $("#q-force").hidden=Q.state!=="fail";
  $("#q-kin").focus();
}
function initNLQ(){
  $("#q-go").onclick=nlqRun;
  $("#q-text").onkeydown=e=>{ if(e.key==="Enter"&&!$("#q-go").disabled) nlqRun(); };
  $("#q-key").onclick=openKeyModal;
  $("#q-mclose").onclick=()=>$("#q-modal").style.display="none";
  $("#q-modal").onclick=e=>{ if(e.target.id==="q-modal") $("#q-modal").style.display="none"; };
  $("#q-kshow").onclick=()=>{ const i=$("#q-kin"), show=i.type==="password";
    i.type=show?"text":"password"; $("#q-kshow").textContent=show?"숨기기":"보기"; };
  // [키 확인하고 저장] — 입력값·보관 방식을 반영한 뒤 실제 생성까지 확인
  $("#q-msave").onclick=()=>{
    const typed=GEM.cleanKey($("#q-kin").value);
    if(!typed){ drawSteps(null,""); $("#q-mtest").innerHTML=`<b class="qerr">키를 입력할 것</b>`; return; }
    if(typed!==GEM.getKey() || storeMode()!==(GEM.keyScope()==="local")) GEM.setKey(typed, storeMode());
    else GEM.clearModelCache();
    $("#q-kin").value=GEM.getKey();
    Q.res=null; nlqVerify(false);
  };
  $("#q-kin").onkeydown=e=>{ if(e.key==="Enter") $("#q-msave").click(); };
  $("#q-mcheck").onclick=()=>{ if(!GEM.getKey()) return $("#q-msave").click(); GEM.clearModelCache(); nlqVerify(false); };
  $("#q-model").onchange=()=>{ GEM.setPreferred($("#q-model").value); nlqVerify(false); };
  $("#q-auto").onclick=()=>{ GEM.setPreferred(""); $("#q-model").value=""; GEM.clearModelCache(); nlqVerify(false); };
  $("#q-force").onclick=()=>{ if(!GEM.getKey()) return;
    qState("force","연결 확인을 건너뜀 — 호출이 실패하면 입력창 아래에 사유가 표시됨");
    $("#q-modal").style.display="none"; };
  $("#q-mdel").onclick=()=>{ GEM.setKey("",false); GEM.setPreferred(""); GEM.clearUsage();
    Q.res=null; $("#q-kin").value=""; qState("need","");
    $("#q-mtest").style.display="block"; $("#q-mtest").innerHTML="키를 지움 — 이 브라우저에 남은 키·모델 기록·사용 장부를 모두 삭제함";
    $("#q-fix").hidden=true; $("#q-force").hidden=true; $("#q-auto").hidden=true; fillModels([], ""); };

  // 사용 안내 모달
  $("#q-help").onclick=()=>$("#q-hmodal").style.display="flex";
  $("#q-hclose").onclick=()=>$("#q-hmodal").style.display="none";
  $("#q-hmodal").onclick=e=>{ if(e.target.id==="q-hmodal") $("#q-hmodal").style.display="none"; };
  document.addEventListener("keydown",e=>{ if(e.key==="Escape"){
    $("#q-modal").style.display="none"; $("#q-hmodal").style.display="none"; }});

  // 저장된 키가 있으면: 오늘 이미 실호출로 확인한 키는 기록으로 갈음(무료 몫 절약),
  // 아니면 이 기능을 펼칠 때 1회 자동 확인
  const k=GEM.getKey();
  if(k && GEM.isVerifiedToday(k)) qState("ok","오늘 확인한 키 — 실호출 생략(무료 몫 절약)");
  else qState(k?"idle":"need","");
  $("#q-fold").addEventListener("toggle",()=>{ if($("#q-fold").open && Q.state==="idle") nlqVerify(true); });
}
