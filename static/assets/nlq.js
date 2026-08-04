/* 자연어 지표 생산(NLQ) — Gemini API(BYOK), builder.js 이후 로드
   역할: 자연어 → 산식 명세(JSON) 번역만 수행. 계산·검증·시각화는 기존 빌더 경로 재사용.
   외부 전송: 질의문 + 지표 카탈로그(공개 메타)만. 지표 값 데이터는 전송하지 않음. */
"use strict";

const NLQ_BASE="https://generativelanguage.googleapis.com/v1beta";
const NLQ_COEF=[1,100,1000,100000,0.001,0.000001];
let nlqModels=null;                                  // 세션 내 모델 목록 캐시

/* ---------- API 키 관리 ----------
   키는 브라우저 저장소에만 둠. 서버·저장소에 기록하지 않음.
   session: 탭을 닫으면 삭제 / local: 직접 삭제할 때까지 유지 */
const getKey=()=>sessionStorage.getItem("gemini_key")||localStorage.getItem("gemini_key")||"";
const keyScope=()=>localStorage.getItem("gemini_key") ? "local"
                 : sessionStorage.getItem("gemini_key") ? "session" : "";
function setKey(k, persist){
  sessionStorage.removeItem("gemini_key"); localStorage.removeItem("gemini_key");
  if(k) (persist?localStorage:sessionStorage).setItem("gemini_key",k);
  nlqModels=null; nlqVerified=null; nlqSync();
}
function nlqSync(){
  const has=!!getKey(), sc=keyScope();
  $("#q-go").disabled=!has;
  $("#q-key").textContent=has?"🔑 키 변경":"🔑 API 키 설정";
  $("#q-text").placeholder=has
    ?"만들고 싶은 지표를 문장으로 설명 (예: 노인 천 명당 노인복지시설 수)"
    :"먼저 [API 키 설정]에서 Gemini API 키를 입력할 것 — 사용법은 [사용 안내] 참조";
  const el=$("#q-keystate"); if(!el) return;
  if(!has){
    el.innerHTML=`키 미설정 — 이 기능만 비활성 상태이며 아래 수동 빌더는 정상 사용 가능함`;
    return;
  }
  const dur = sc==="local"
    ? "직접 [키 삭제]를 누르거나 브라우저 데이터를 지울 때까지 유지됨"
    : "이 탭을 닫으면 삭제됨(다음 접속 시 다시 입력 필요)";
  const badge = nlqVerified===true ? `<b style="color:#15803d">확인됨 ✓</b>`
              : nlqVerified===false ? `<b style="color:${RED}">확인 실패</b>`
              : `미확인`;
  el.innerHTML=`키 설정됨 · 보관: <b>${sc==="local"?"이 브라우저에 저장":"이 탭에서만"}</b>`+
    ` — ${dur} · 연결 ${badge}`+
    (nlqVerified===true&&nlqModelUsed?` <span class="cd">(${nlqModelUsed})</span>`:"");
}

/* ---------- 연결 확인 ---------- */
let nlqVerified=null, nlqModelUsed="";
async function nlqCheck(){
  const box=$("#q-mtest"); box.style.display="block";
  const key=getKey();
  if(!key){ box.innerHTML=`<b style="color:${RED}">키가 입력되지 않음</b>`; return; }
  box.innerHTML="확인 중…";
  try{
    const models=await listNlqModels(key);
    nlqVerified=true; nlqModelUsed=models[0];
    box.innerHTML=`<b style="color:#15803d">정상 ✓</b> 사용 가능한 모델 ${models.length}개 `+
      `<span class="cd">· 우선 사용 모델 ${models[0]}</span><br>`+
      `<span class="cd">보관 방식: ${keyScope()==="local"
        ? "이 브라우저에 저장 — 직접 삭제 전까지 유지"
        : "이 탭에서만 — 탭을 닫으면 삭제"}</span>`;
  }catch(e){
    nlqVerified=false; nlqModelUsed="";
    box.innerHTML=`<b style="color:${RED}">확인 실패</b> — ${e.message}<br>`+
      `<span class="cd">키 값과 Google AI Studio의 사용 설정을 확인할 것.</span>`;
  }
  nlqSync();
}

/* ---------- 모델 목록·우선순위(무료 티어: flash 계열 우선) ---------- */
function rankModel(n){
  const v=(n.match(/(\d+)\.(\d+)/)||[0,0,0]);
  const ver=(+v[1])*100+(+v[2]);
  const lite=n.includes("lite")?1:0;                 // 동버전 내 flash 우선, lite 후순위
  return [n.includes("flash")?1:0, ver, -lite];
}
/* 키는 쿼리스트링이 아니라 헤더로 보냄 — 주소창·리퍼러·프록시 로그에 남지 않게 함 */
const nlqHdr=key=>({"x-goog-api-key":key});
async function listNlqModels(key){
  if(nlqModels) return nlqModels;
  const r=await fetch(`${NLQ_BASE}/models?pageSize=1000`,{headers:nlqHdr(key)});
  if(!r.ok) throw await nlqErr(r);
  const j=await r.json();
  const all=(j.models||[])
    .filter(m=>(m.supportedGenerationMethods||[]).includes("generateContent"))
    .map(m=>m.name.replace(/^models\//,""))
    .filter(n=>!/exp|experimental|preview|tts|image|embed|live|audio|thinking/i.test(n));
  const flash=all.filter(n=>n.includes("flash"))
    .sort((a,b)=>{const x=rankModel(a),y=rankModel(b);
      return y[0]-x[0]||y[1]-x[1]||y[2]-x[2];});
  const rest=all.filter(n=>!n.includes("flash"));
  nlqModels=[...flash,...rest];
  if(!nlqModels.length) nlqModels=["gemini-2.5-flash","gemini-2.0-flash","gemini-1.5-flash"];
  return nlqModels;
}
async function nlqErr(r){
  let m=`HTTP ${r.status}`;
  try{ const j=await r.json(); m=j.error?.message||m; }catch(e){}
  const e=new Error(m); e.status=r.status; return e;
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

/* ---------- 호출(폴백 루프: 429 대기 후 전환, 404 즉시 전환, 키 오류 중단) ---------- */
async function nlqCall(query){
  const key=getKey();
  const models=await listNlqModels(key);
  let last=null;
  for(let i=0;i<models.length;i++){
    const m=models[i];
    $("#q-status").textContent=`모델 시도 중: ${m}`;
    for(let schema of [true,false]){                 // 스키마 미지원 구형 모델 대비
      const body={contents:[{parts:[{text:query}]}],
        systemInstruction:{parts:[{text:nlqSystem()}]},
        generationConfig:{temperature:0.1, responseMimeType:"application/json",
          ...(schema?{responseSchema:NLQ_SCHEMA}:{})}};
      let r;
      try{ r=await fetch(`${NLQ_BASE}/models/${m}:generateContent`,
        {method:"POST",headers:{"Content-Type":"application/json",...nlqHdr(key)},
         body:JSON.stringify(body)}); }
      catch(e){ last=e; break; }                     // 네트워크 오류 → 다음 모델
      if(r.ok){
        const j=await r.json();
        const txt=j.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("")||"";
        return {model:m, text:txt};
      }
      last=await nlqErr(r);
      if(/api key|permission|expired/i.test(last.message))
        throw Object.assign(last,{fatal:true});      // 키 문제 → 즉시 중단
      if(last.status===429){ await new Promise(s=>setTimeout(s,2000)); break; }
      if(last.status===400 && schema) continue;      // 스키마 제거 후 동일 모델 재시도
      break;                                         // 404 등 → 다음 모델
    }
  }
  throw last||new Error("가용 모델 없음");
}

/* ---------- 해석 결과 검증·적용 ---------- */
function nlqApply(spec, model){
  const bad=[...(spec.num||[]), ...(spec.den?[spec.den]:[])].filter(c=>!item(c));
  const num=(spec.num||[]).filter(c=>item(c));
  if(!num.length){
    $("#q-result").style.display="block";
    $("#q-result").innerHTML=`<b style="color:${RED}">해석 실패</b> — ${
      spec.desc||"요청에 맞는 변수를 목록에서 찾지 못함."}${
      bad.length?`<br><span class="cd">목록에 없는 코드 제외됨: ${bad.join(", ")}</span>`:""}`;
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
    `<b>가칭</b> ${$("#b-name").value||"(자동)"} ` +
    `<span class="cd">· 해석 모델 ${model}</span><br>`+
    `<b>산식</b> ${formulaText()}<br>`+
    `<b>설명</b> ${spec.desc||"—"}`+
    (bad.length?`<br><span class="cd" style="color:${RED}">⚠ 목록에 없는 코드 제외됨: ${
      bad.join(", ")} — 산식 확인 필요</span>`:"")+
    `<br><span class="cd">아래 슬롯·미리보기에서 수치를 확인·수정한 뒤 [그래프·지도 생성]을 누를 것.</span>`;
}

async function nlqRun(){
  const q=$("#q-text").value.trim();
  if(!q) return;
  const bt=$("#q-go"); bt.disabled=true; const t0=bt.textContent; bt.textContent="해석 중…";
  $("#q-result").style.display="none"; $("#q-status").textContent="";
  try{
    const {model,text}=await nlqCall(q);
    let spec;
    try{ spec=JSON.parse(text.replace(/```json|```/g,"").trim()); }
    catch(e){ throw new Error("응답 JSON 해석 실패 — 다시 시도할 것"); }
    nlqApply(spec, model);
    $("#q-status").textContent="";
  }catch(e){
    $("#q-status").textContent="";
    $("#q-result").style.display="block";
    $("#q-result").innerHTML=`<b style="color:${RED}">호출 실패</b> — ${e.message}`+
      (e.fatal?`<br><span class="cd">API 키를 확인할 것(우측 [API 키 설정]).</span>`:"");
  }
  bt.textContent=t0; nlqSync();
}

/* ---------- 초기화·모달 ---------- */
const storeMode=()=>(document.querySelector('input[name=q-store]:checked')||{}).value==="local";
function initNLQ(){
  $("#q-go").onclick=nlqRun;
  $("#q-text").onkeydown=e=>{ if(e.key==="Enter"&&!$("#q-go").disabled) nlqRun(); };

  // 키 설정 모달
  $("#q-key").onclick=()=>{
    $("#q-modal").style.display="flex";
    $("#q-kin").value=getKey();
    const local=keyScope()==="local";
    document.querySelectorAll('input[name=q-store]').forEach(r=>{
      r.checked = (r.value==="local")===local; });
    $("#q-mtest").style.display="none"; $("#q-mtest").innerHTML="";
  };
  $("#q-mclose").onclick=()=>$("#q-modal").style.display="none";
  $("#q-modal").onclick=e=>{ if(e.target.id==="q-modal") $("#q-modal").style.display="none"; };
  $("#q-msave").onclick=()=>{ setKey($("#q-kin").value.trim(), storeMode());
    if(getKey()) nlqCheck(); else $("#q-modal").style.display="none"; };
  $("#q-mcheck").onclick=()=>{
    const typed=$("#q-kin").value.trim();
    if(typed && typed!==getKey()) setKey(typed, storeMode());   // 입력값 먼저 반영 후 확인
    nlqCheck();
  };
  $("#q-mdel").onclick=()=>{ setKey("",false); $("#q-kin").value="";
    $("#q-mtest").style.display="none"; $("#q-modal").style.display="none"; };

  // 사용 안내 모달
  $("#q-help").onclick=()=>$("#q-hmodal").style.display="flex";
  $("#q-hclose").onclick=()=>$("#q-hmodal").style.display="none";
  $("#q-hmodal").onclick=e=>{ if(e.target.id==="q-hmodal") $("#q-hmodal").style.display="none"; };

  document.addEventListener("keydown",e=>{ if(e.key==="Escape"){
    $("#q-modal").style.display="none"; $("#q-hmodal").style.display="none"; }});

  nlqSync();
}
