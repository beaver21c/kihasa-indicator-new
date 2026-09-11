/* Gemini API(개인 키) 호출 핵심부 — 화면(DOM)을 건드리지 않는 순수 로직, nlq.js보다 먼저 로드
   참고: beaver21c/rssp_help app/assets/gemini.js·quota.js(2026-09-08 실제 장애 대응판)를 이식함.
   · 키는 브라우저 저장소에만 둠. x-goog-api-key 헤더로만 전송(주소창·리퍼러·프록시 로그 비노출)
   · 모델 이름을 코드에 박지 않음 — 실행 시점 목록에서 flash → lite → 높은 판 순으로 고름
   · 구글이 "no longer available … use models/X"로 돌려주면 X로 그 자리에서 갈아탐
   · 연결 확인은 목록 조회 + 실제 생성 1회(목록만 보면 생성이 막힌 키를 못 거름)
   · 오류는 구글 응답의 사유 코드(reason)로 갈라 키·계정 문제와 모델 문제를 구분함 */
"use strict";

const GEM = (function(){
  const BASE = "https://generativelanguage.googleapis.com/v1beta";
  const RETRY_MS = 2000;                               // 분당 한도(429) 뒤 다음 모델로 넘어가기 전 대기
  // 목록 창구까지 막혔을 때만 쓰는 최후 수단. 2.0은 2026-06 종료, 2.5는 신규 사용자 차단(2026-10 종료 예정)
  const FALLBACK = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-2.5-flash-lite"];
  const SKIP_RE = /exp|experimental|preview|tts|image|embed|live|audio|thinking/i;
  // 모델 이름은 주소 경로에 그대로 들어가므로 영숫자·점·밑줄·붙임표만 허용, '..' 금지
  const SAFE = n => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(n)) && !String(n).includes("..");
  const KEY_NAME = "gemini_key", PREF_NAME = "gemini_model", LEDGER = "gemini_usage";
  const PING = "연결 확인임. 다른 말 없이 정확히 OK 라고만 답할 것.";

  /* ---------- 시험용 주입 지점(가짜 fetch·즉시 반환 대기) ---------- */
  let fetchImpl = null, sleepImpl = null, nowImpl = null;
  const doFetch = (...a) => (fetchImpl || globalThis.fetch)(...a);
  const sleep = ms => sleepImpl ? sleepImpl(ms) : new Promise(r => setTimeout(r, ms));
  const now = () => nowImpl ? nowImpl() : new Date();

  /* ---------- 저장소 — 막혀 있으면(사생활 보호 모드 등) 메모리로 물러남 ---------- */
  const mem = { local: {}, session: {} };
  let memoryOnly = false;
  function box(kind){
    try{ const s = kind === "local" ? globalThis.localStorage : globalThis.sessionStorage;
      return s && typeof s.getItem === "function" ? s : null; }catch(e){ return null; }
  }
  function rd(kind, name){
    const s = box(kind);
    if(s){ try{ return s.getItem(name) || ""; }catch(e){} }
    memoryOnly = true; return mem[kind][name] || "";
  }
  function wr(kind, name, v){
    mem[kind][name] = v || "";
    const s = box(kind);
    if(s){ try{ v ? s.setItem(name, v) : s.removeItem(name); return; }catch(e){} }
    memoryOnly = true;
  }

  /* ---------- 키 ---------- */
  // 붙여넣기 때 딸려 오는 따옴표·공백·보이지 않는 문자를 걷어냄(무료 키가 "안 된다"는 흔한 원인)
  const cleanKey = k => String(k || "").replace(/[​-‍﻿\s"'`]/g, "");
  const getKey = () => rd("session", KEY_NAME) || rd("local", KEY_NAME) || "";
  const keyScope = () => rd("local", KEY_NAME) ? "local" : rd("session", KEY_NAME) ? "session" : "";
  function setKey(k, persist){
    wr("session", KEY_NAME, ""); wr("local", KEY_NAME, "");
    const c = cleanKey(k);
    if(c) wr(persist ? "local" : "session", KEY_NAME, c);
    clearModelCache();
  }
  // 형식은 참고로만 봄(구글이 형식을 바꿀 수 있으므로 막지 않음)
  const keyLooksOk = k => /^AIza[0-9A-Za-z_-]{35}$/.test(cleanKey(k));
  function needKey(k){
    const c = cleanKey(k) || getKey();
    if(!c) throw Object.assign(new Error("Gemini API 키가 없음. 먼저 키를 등록할 것."), { kind: "nokey", fatal: true });
    return c;
  }
  const hdr = k => ({ "x-goog-api-key": k });

  /* ---------- 모델 정렬 — [flash 여부, lite 여부, 판 번호] 순
     판 번호를 lite보다 앞세우면 새 상위 모델이 기본이 되어 무료 등급에서 곧바로 한도에 걸림 ---------- */
  function rankModel(n){
    const v = String(n).match(/(\d+)\.(\d+)/) || [0, 0, 0];
    return [n.includes("flash") ? 1 : 0, n.includes("lite") ? 1 : 0, (+v[1]) * 100 + (+v[2])];
  }
  function orderModels(names){
    const all = (Array.isArray(names) ? names : []).map(n => String(n || "").replace(/^models\//, ""))
      .filter(n => n && SAFE(n) && !SKIP_RE.test(n));
    const by = (a, b) => { const x = rankModel(a), y = rankModel(b);
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2] || a.localeCompare(b); };
    return [...all.filter(n => n.includes("flash")).sort(by), ...all.filter(n => !n.includes("flash"))];
  }
  const getPreferred = () => rd("local", PREF_NAME);
  const setPreferred = n => { const one = String(n || "").replace(/^models\//, "");
    wr("local", PREF_NAME, one && SAFE(one) ? one : ""); };

  let cache = null, inflight = null;                   // 같은 키로 동시에 물어도 목록 조회는 1회
  function clearModelCache(){ cache = null; inflight = null; }
  async function listModels(k){
    const key = needKey(k);
    if(cache && cache.key === key) return cache.models;
    if(inflight && inflight.key === key) return inflight.p;
    const p = (async () => {
      const r = await doFetch(`${BASE}/models?pageSize=1000`, { headers: hdr(key) });
      if(!r.ok) throw await httpError(r);
      const j = await readJson(r, "모델 목록");
      const names = (j.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes("generateContent")).map(m => m.name);
      const models = orderModels(names);
      return models.length ? models : [...FALLBACK];
    })();
    inflight = { key, p };
    try{ const m = await p; cache = { key, models: m }; return m; }
    finally{ if(inflight && inflight.p === p) inflight = null; }
  }

  /* ---------- 오류 판정 — 구글 응답의 status·reason·문구로 가름 ---------- */
  async function httpError(r){
    const e = new Error(`HTTP ${r.status}`); e.status = r.status; e.reason = ""; e.gstatus = "";
    try{
      const j = await r.json(), er = j && j.error || {};
      e.message = er.message || e.message; e.gstatus = er.status || "";
      for(const d of (er.details || [])){
        if(d.reason && !e.reason) e.reason = d.reason;
        if(d.metadata && d.metadata.activationUrl) e.activationUrl = d.metadata.activationUrl;
      }
    }catch(x){}
    e.kind = classify(e);
    e.fatal = ["key", "referrer", "service", "suspended", "location", "billing"].includes(e.kind);
    return e;
  }
  function classify(e){
    const m = String(e.message || ""), rs = e.reason || "";
    if(/API_KEY_HTTP_REFERRER_BLOCKED|API_KEY_ANDROID|API_KEY_IOS|API_KEY_IP/.test(rs) || /referer|referrer/i.test(m)) return "referrer";
    if(/SERVICE_DISABLED|API_KEY_SERVICE_BLOCKED/.test(rs) || /has not been used in project|is disabled|are blocked/i.test(m)) return "service";
    if(/API_KEY_INVALID|API_KEY_EXPIRED/.test(rs) || /api key not valid|api key expired|invalid api key|api_key_invalid/i.test(m)) return "key";
    if(/CONSUMER_SUSPENDED/.test(rs) || /suspended/i.test(m)) return "suspended";
    if(/location is not supported|not available in your country/i.test(m)) return "location";
    if(/prepay|credits?\s+(are|is)\s+depleted|out of credits/i.test(m)) return "billing";
    if(/no longer available|not available to new users|deprecated|discontinued/i.test(m)) return "retired";
    if(e.status === 429) return /per\s*day|PerDay|requests_per_day|free_tier_requests/i.test(m) ? "quota-day" : "quota-minute";
    if(e.status === 404) return "notfound";
    if(e.status === 400) return "badrequest";
    if(e.status === 403) return "forbidden";       // 특정 모델 권한 문제 — 다른 모델은 될 수 있음
    return "other";
  }
  // 구글이 대신 쓰라고 지목한 모델 — 실제 문구 "Please update your code to use models/gemini-3.5-flash-lite"
  function replacementIn(msg){
    // 문장 끝 마침표가 이름에 붙어 오지 않게 걷어냄("…use models/gemini-3.5-flash-lite.")
    const m = String(msg || "").match(/use\s+models\/([A-Za-z0-9._-]+)/i), one = m ? m[1].replace(/\.+$/, "") : "";
    return one && SAFE(one) && !SKIP_RE.test(one) ? one : "";
  }
  const limitIn = msg => { const m = String(msg || "").match(/limit:\s*(\d+)/i); return m ? +m[1] : 0; };
  async function readJson(r, what){
    try{ return await r.json(); }catch(e){ throw Object.assign(new Error(`${what} 응답을 JSON으로 읽지 못함`), { kind: "other" }); }
  }
  function answerText(j){
    const ps = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
    return Array.isArray(ps) ? ps.filter(p => !p.thought).map(p => p.text || "").join("") : "";
  }
  const emptyReason = j => (j && j.promptFeedback && j.promptFeedback.blockReason)
    || (j && j.candidates && j.candidates[0] && j.candidates[0].finishReason) || "";

  /* ---------- 하루 사용량 장부(태평양 날짜 기준 — 무료 몫이 태평양 자정에 되돌아옴) ---------- */
  const TZ = "America/Los_Angeles";
  function ptParts(t){
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    const o = {}; for(const p of f.formatToParts(t)) if(p.type !== "literal") o[p.type] = p.value;
    return { y: +o.year, mo: +o.month, d: +o.day, h: (+o.hour) % 24, mi: +o.minute, s: +o.second };
  }
  const ptDay = t => { const p = ptParts(t || now()); return `${p.y}-${String(p.mo).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };
  function nextReset(t){
    t = t || now(); const p = ptParts(t);
    const off = x => { const q = ptParts(x); return Date.UTC(q.y, q.mo - 1, q.d, q.h, q.mi, q.s) - x.getTime(); };
    const wall = Date.UTC(p.y, p.mo - 1, p.d + 1, 0, 0, 0);
    let at = wall - off(t); at = wall - off(new Date(at));     // 서머타임 전환일 보정
    return new Date(at);
  }
  function resetText(){
    try{ return new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(nextReset()); }
    catch(e){ return nextReset().toISOString(); }
  }
  function ledger(){
    const day = ptDay(); let L = null;
    try{ L = JSON.parse(rd("local", LEDGER) || "null"); }catch(e){}
    if(!L || L.day !== day || typeof L.total !== "number") L = { day, total: 0, models: {}, verified: "" };
    return L;
  }
  const saveLedger = L => wr("local", LEDGER, JSON.stringify(L));
  function bump(model){ const L = ledger(), m = L.models[model] || (L.models[model] = { n: 0, out: false, limit: 0 });
    m.n++; L.total++; saveLedger(L); }
  function markOut(model, limit){ const L = ledger(), m = L.models[model] || (L.models[model] = { n: 0, out: false, limit: 0 });
    m.out = true; if(limit > 0) m.limit = limit; saveLedger(L); }
  const isOut = model => !!(ledger().models[model] || {}).out;
  const usable = ms => ms.filter(m => !isOut(m));
  // 키를 그대로 남기지 않는 짧은 지문(되돌릴 수 없음) — "오늘 이미 확인한 키"인지 판정용
  function fingerprint(k){ const s = String(k || ""); if(!s) return ""; let h = 5381;
    for(let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return `${s.length}:${h.toString(36)}`; }
  function setVerified(k, model){ const L = ledger(); L.verified = fingerprint(k); L.vmodel = model || ""; saveLedger(L); }
  const isVerifiedToday = k => { const fp = fingerprint(k); return !!fp && ledger().verified === fp; };
  function clearUsage(){ wr("local", LEDGER, ""); }
  const usage = () => { const L = ledger(); return { total: L.total, vmodel: L.vmodel || "",
    out: Object.keys(L.models).filter(k => L.models[k].out) }; };

  /* ---------- 생성 호출 — 폴백 고리 ---------- */
  function buildBody(o, useSchema){
    const body = { contents: [{ role: "user", parts: [{ text: String(o.prompt || "") }] }] };
    if(o.system) body.systemInstruction = { parts: [{ text: String(o.system) }] };
    const g = { temperature: typeof o.temperature === "number" ? o.temperature : 0.2 };
    if(o.json) g.responseMimeType = "application/json";
    if(o.json && o.schema && useSchema) g.responseSchema = o.schema;
    body.generationConfig = g;
    return body;
  }
  /* opts = { prompt, system, json, schema, temperature, key, model, onTry(model) } → { model, text, tried } */
  async function generate(opts){
    const o = opts || {}, key = needKey(o.key);
    let models, listErr = null;
    if(o.model){
      const one = String(o.model).replace(/^models\//, "");
      if(!SAFE(one)) throw new Error(`모델 이름에 쓸 수 없는 글자가 있음: ${one}`);
      models = [one];
    }else{
      try{ models = await listModels(key); }
      catch(e){ if(e.fatal) throw e; listErr = e; models = [...FALLBACK]; }   // 목록 창구가 막혀도 진행
      const pref = getPreferred();                     // 어제 되던 모델을 맨 앞에
      if(pref) models = [pref, ...models.filter(m => m !== pref)];
    }
    const left = usable(models);
    if(!left.length) throw Object.assign(new Error(`오늘 쓸 수 있는 무료 몫을 다 씀 — ${resetText()}에 되돌아옴`),
      { kind: "quota-day", fatal: true, quota: true });
    models = left;
    const headers = { "Content-Type": "application/json", ...hdr(key) };
    const tried = [];
    let last = null;
    for(let i = 0; i < models.length; i++){
      const m = models[i];
      if(o.onTry) try{ o.onTry(m); }catch(x){}
      const passes = (o.json && o.schema) ? [true, false] : [false];   // 스키마 미지원 모델 대비
      for(const useSchema of passes){
        let r;
        try{ r = await doFetch(`${BASE}/models/${m}:generateContent`,
          { method: "POST", headers, body: JSON.stringify(buildBody(o, useSchema)) }); }
        catch(e){ last = Object.assign(e, { kind: "network" }); tried.push([m, "네트워크 오류"]); break; }
        if(r.ok){
          bump(m);
          let j; try{ j = await readJson(r, m); }catch(e){ last = e; tried.push([m, e.message]); break; }
          const text = answerText(j);
          if(text){ setPreferred(m); return { model: m, text, tried }; }
          last = Object.assign(new Error(`${m} 모델이 빈 응답을 냄${emptyReason(j) ? ` (${emptyReason(j)})` : ""}`), { kind: "empty" });
          tried.push([m, "빈 응답"]); break;
        }
        last = await httpError(r);
        tried.push([m, `${r.status} ${last.kind}`]);
        if(last.fatal){ last.tried = tried; throw last; }          // 키·계정 단위 문제 — 다른 모델도 똑같이 막힘
        if((last.kind === "notfound" || last.kind === "retired") && m === getPreferred()) setPreferred("");
        if(last.kind === "retired"){
          const next = replacementIn(last.message);
          last.retired = m; last.replacement = next;
          // 구글이 지목한 대체 모델을 바로 다음 순서에 끼워 넣음(뒤에 붙이면 다른 모델에 몫을 헛씀)
          if(next && !isOut(next)){
            const at = models.indexOf(next);
            if(at > i + 1) models.splice(at, 1);
            if(at === -1 || at > i + 1) models.splice(i + 1, 0, next);
          }
          break;
        }
        if(last.kind === "quota-day"){ markOut(m, limitIn(last.message)); last.quota = true; break; }
        if(last.kind === "quota-minute"){ if(i < models.length - 1) await sleep(RETRY_MS); break; }
        if(last.kind === "badrequest" && useSchema) continue;      // 스키마를 빼고 같은 모델 재시도
        break;                                                     // 404·403 등 — 다음 모델
      }
    }
    if(last && listErr) last.message += ` (모델 목록도 받지 못함: ${listErr.message})`;
    if(last && last.quota && !usable(models).length){
      last.fatal = true; last.message = `오늘 쓸 수 있는 무료 몫을 다 씀 — ${resetText()}에 되돌아옴 (${last.message})`;
    }
    const err = last || new Error("쓸 수 있는 모델이 없음");
    err.tried = tried;
    throw err;
  }

  /* ---------- 연결 확인 — 단계별 결과를 돌려줌(화면 점검표용) ----------
     { ok, key:{ok,looks}, list:{ok,count,error}, gen:{ok,model,sample,error,kind,...}, scope, storageBlocked } */
  async function verifyKey(opts){
    const o = opts || {};
    const out = { ok: false, key: { ok: false, looks: false }, list: { ok: false, count: 0, error: "" },
      gen: { ok: false, model: "", sample: "", error: "", kind: "", tried: [] }, models: [], scope: keyScope() };
    let key;
    try{ key = needKey(o.key); }catch(e){ out.gen.error = e.message; out.gen.kind = "nokey"; return out; }
    out.key = { ok: true, looks: keyLooksOk(key), len: key.length };
    try{ out.models = await listModels(key); out.list = { ok: true, count: out.models.length, error: "" }; }
    catch(e){
      out.list = { ok: false, count: 0, error: e.message, kind: e.kind };
      if(e.fatal){ Object.assign(out.gen, { error: e.message, kind: e.kind, fatal: true, activationUrl: e.activationUrl || "" });
        out.storageBlocked = memoryOnly; return out; }
      out.models = [...FALLBACK];
    }
    try{
      const r = await generate({ key, model: o.model || "", prompt: PING, temperature: 0, onTry: o.onTry });
      out.ok = true;
      out.gen = { ok: true, model: r.model, sample: String(r.text || "").trim().slice(0, 40), error: "", kind: "", tried: r.tried };
      if(o.model && r.model !== String(o.model).replace(/^models\//, "")) out.gen.switchedFrom = o.model;
      setVerified(key, r.model);
    }catch(e){
      out.gen = { ok: false, model: "", sample: "", error: e.message, kind: e.kind || "other", fatal: !!e.fatal,
        quota: !!e.quota, retired: e.retired || "", replacement: e.replacement || "",
        activationUrl: e.activationUrl || "", tried: e.tried || [] };
    }
    out.scope = keyScope(); out.storageBlocked = memoryOnly;
    return out;
  }

  const api = { BASE, FALLBACK, PING, cleanKey, getKey, keyScope, setKey, keyLooksOk, rankModel, orderModels,
    getPreferred, setPreferred, listModels, clearModelCache, replacementIn, classify, generate, verifyKey,
    isVerifiedToday, clearUsage, usage, resetText, storageBlocked: () => memoryOnly,
    _setFetch: f => { fetchImpl = f; }, _setSleep: f => { sleepImpl = f; }, _setNow: f => { nowImpl = f; } };
  return api;
})();
if(typeof globalThis !== "undefined") globalThis.GEM = GEM;
