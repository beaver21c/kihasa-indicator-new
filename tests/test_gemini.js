// node tests/test_gemini.js — 가짜 fetch로 Gemini 호출 핵심부(static/assets/gemini.js) 검사
// 실제 키 없이 구글 응답 모양을 흉내 내 모델 교체·키 거부·한도 소진 등을 재현함
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const SRC = fs.readFileSync(path.join(__dirname, "../static/assets/gemini.js"), "utf8");

let passed = 0, failed = 0;
function ok(cond, name, extra){
  if(cond){ passed++; }
  else{ failed++; console.log("  실패:", name, extra !== undefined ? JSON.stringify(extra) : ""); }
}
const mkStore = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null,
  setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
function load(opts){
  const ctx = { console, Intl, Date, setTimeout, Promise, JSON, Math, Error, Object, Array, String, Number };
  ctx.globalThis = ctx;
  if(opts && opts.blockStorage){
    Object.defineProperty(ctx, "localStorage", { get(){ throw new Error("SecurityError"); } });
    Object.defineProperty(ctx, "sessionStorage", { get(){ throw new Error("SecurityError"); } });
  }else{ ctx.localStorage = mkStore(); ctx.sessionStorage = mkStore(); }
  vm.createContext(ctx); vm.runInContext(SRC, ctx);
  const G = ctx.GEM; ctx.sleeps = 0;
  G._setSleep(() => { ctx.sleeps++; return Promise.resolve(); });
  return { G, ctx };
}
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const errBody = (code, status, message, reason, meta) => ({ error: { code, status, message,
  details: reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, metadata: meta || {} }] : [] } });
const okText = t => ({ candidates: [{ content: { parts: [{ text: t }] }, finishReason: "STOP" }] });
const listOf = names => ({ models: names.map(n => ({ name: "models/" + n, supportedGenerationMethods: ["generateContent"] })) });
/* 가짜 구글: list = 모델 목록 응답(또는 함수), gen = {모델: 응답 또는 (body)=>응답} */
function fakeGoogle(G, list, gen){
  const log = [];
  G._setFetch(async (url, init) => {
    const u = String(url);
    if(/\/models\?/.test(u)){ log.push(["list"]); return typeof list === "function" ? list() : list; }
    const m = u.match(/\/models\/([^:]+):generateContent/);
    if(m){ const body = JSON.parse(init.body); log.push(["gen", m[1], body, init.headers]);
      const h = gen[m[1]]; if(!h) return res(404, errBody(404, "NOT_FOUND", `models/${m[1]} is not found`));
      return typeof h === "function" ? h(body) : h; }
    throw new Error("예상 밖 주소 " + u);
  });
  return log;
}
const KEY = "AIzaSyTESTKEY_0123456789abcdefghijklmno";   // 실제 키와 같은 39자

(async () => {
  console.log("gemini.js 검사");

  { // 1 모델 정렬 — flash → lite → 높은 판, 미리보기·위험 이름 제외
    const { G } = load();
    const o = G.orderModels(["models/gemini-3.5-flash", "models/gemini-3.5-flash-lite", "models/gemini-2.5-flash-lite",
      "models/gemini-3.1-flash-lite", "models/gemini-3.5-pro", "models/gemini-3.5-flash-preview-09",
      "models/gemma-3-27b-it", "models/../evil", "models/a?key=x"]);
    ok(o[0] === "gemini-3.5-flash-lite", "정렬 1순위는 가장 높은 판 flash-lite", o);
    ok(o.slice(0, 4).join() === "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-2.5-flash-lite,gemini-3.5-flash", "flash 계열 순서", o);
    ok(!o.some(n => /preview|\.\.|\?/.test(n)), "미리보기·경로 비트는 이름 제외", o);
  }
  { // 2 붙여넣기 정리
    const { G } = load();
    ok(G.cleanKey(` "${KEY}"\n​`) === KEY, "따옴표·공백·보이지 않는 문자 제거");
    ok(G.keyLooksOk(KEY) && !G.keyLooksOk("abc"), "형식 참고 판정");
    G.setKey(` ${KEY} `, false);
    ok(G.getKey() === KEY && G.keyScope() === "session", "세션 저장");
    G.setKey(KEY, true); ok(G.keyScope() === "local", "브라우저 저장");
    G.setKey("", false); ok(G.getKey() === "" && G.keyScope() === "", "키 삭제");
  }
  { // 3 신규 사용자 차단 모델 → 구글이 지목한 대체 모델로 갈아탐 (2026-09-08 실제 사례)
    const { G } = load(); G.setKey(KEY, false);
    const log = fakeGoogle(G, res(200, listOf(["gemini-2.5-flash-lite"])), {
      "gemini-2.5-flash-lite": res(404, errBody(404, "NOT_FOUND",
        "This model models/gemini-2.5-flash-lite is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite.")),
      "gemini-3.5-flash-lite": res(200, okText("OK")) });
    const v = await G.verifyKey({});
    ok(v.ok && v.gen.model === "gemini-3.5-flash-lite", "대체 모델로 확인 성공", v);
    ok(v.gen.sample === "OK", "실제 생성 응답 확인", v.gen.sample);
    ok(G.getPreferred() === "gemini-3.5-flash-lite", "성공 모델 기억");
    ok(G.isVerifiedToday(KEY), "오늘 확인 기록");
    ok(log.filter(x => x[0] === "gen").length === 2, "생성 호출 2회", log.map(x => x[1]));
    ok(log.every(x => x[0] !== "gen" || (x[3]["x-goog-api-key"] === KEY)), "키는 헤더로만 전송");
  }
  { // 3-1 대체 모델은 목록의 다른 모델보다 먼저 시도(몫 헛사용 방지)
    const { G } = load(); G.setKey(KEY, false);
    const log = fakeGoogle(G, res(200, listOf(["gemini-2.5-flash-lite", "gemini-3.5-flash", "gemini-3.5-flash-lite"])), {
      "gemini-2.5-flash-lite": res(404, errBody(404, "NOT_FOUND",
        "This model models/gemini-2.5-flash-lite is no longer available to new users. Please update your code to use models/gemini-3.6-flash-lite.")),
      "gemini-3.6-flash-lite": res(200, okText("OK")) });
    G.setPreferred("gemini-2.5-flash-lite");               // 어제 되던(지금은 내려간) 모델을 기억한 상태
    const r = await G.generate({ prompt: "x" });
    const seq = log.filter(x => x[0] === "gen").map(x => x[1]);
    ok(r.model === "gemini-3.6-flash-lite" && seq.join() === "gemini-2.5-flash-lite,gemini-3.6-flash-lite", "대체 모델 바로 다음 시도", seq);
    ok(G.getPreferred() === "gemini-3.6-flash-lite", "내려간 기억 모델 교체", G.getPreferred());
  }
  { // 4 잘못된 키 — 목록 단계에서 멈추고 생성 호출 없음
    const { G } = load(); G.setKey("AIzaWRONG", false);
    const log = fakeGoogle(G, res(400, errBody(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", "API_KEY_INVALID")), {});
    const v = await G.verifyKey({});
    ok(!v.ok && v.gen.kind === "key" && v.gen.fatal, "키 거부 판정", v.gen);
    ok(!log.some(x => x[0] === "gen"), "생성 호출 안 함");
  }
  { // 5 웹사이트(리퍼러) 제한 — 계정 단위라 첫 모델에서 중단
    const { G } = load(); G.setKey(KEY, false);
    const log = fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])), {
      "gemini-3.5-flash-lite": res(403, errBody(403, "PERMISSION_DENIED",
        "Requests from referer https://kihasa-indicator-new.streamlit.app/ are blocked.", "API_KEY_HTTP_REFERRER_BLOCKED")),
      "gemini-3.1-flash-lite": res(200, okText("OK")) });
    const v = await G.verifyKey({});
    ok(!v.ok && v.gen.kind === "referrer", "리퍼러 제한 판정", v.gen);
    ok(log.filter(x => x[0] === "gen").length === 1, "다른 모델 시도 안 함");
  }
  { // 6 API 사용 설정 꺼짐 — 활성화 주소 전달
    const { G } = load(); G.setKey(KEY, false);
    fakeGoogle(G, res(403, errBody(403, "PERMISSION_DENIED",
      "Generative Language API has not been used in project 123 before or it is disabled.", "SERVICE_DISABLED",
      { activationUrl: "https://console.developers.google.com/apis/api/generativelanguage.googleapis.com/overview?project=123" })), {});
    const v = await G.verifyKey({});
    ok(!v.ok && v.gen.kind === "service" && /console/.test(v.gen.activationUrl), "API 사용 설정 판정", v.gen);
  }
  { // 7 특정 모델만 권한 거부(키 문제 아님) — 종전 코드는 여기서 전체 중단했음
    const { G } = load(); G.setKey(KEY, false);
    fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])), {
      "gemini-3.5-flash-lite": res(403, errBody(403, "PERMISSION_DENIED", "The caller does not have permission")),
      "gemini-3.1-flash-lite": res(200, okText("OK")) });
    const v = await G.verifyKey({});
    ok(v.ok && v.gen.model === "gemini-3.1-flash-lite", "다음 모델로 넘어가 성공", v.gen);
  }
  { // 8 분당 한도 → 쉬었다 다음 모델
    const { G, ctx } = load(); G.setKey(KEY, false);
    fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])), {
      "gemini-3.5-flash-lite": res(429, errBody(429, "RESOURCE_EXHAUSTED", "Quota exceeded for metric: generate_content_free_tier_requests_per_minute, limit: 15")),
      "gemini-3.1-flash-lite": res(200, okText("OK")) });
    // 분당 문구에 free_tier_requests가 들어가도 per minute이면 하루 몫으로 오판하지 않아야 함
    const v = await G.verifyKey({});
    ok(v.ok && v.gen.model === "gemini-3.1-flash-lite", "분당 한도 뒤 다음 모델 성공", v.gen);
  }
  { // 9 하루 몫 소진 — 장부에 적고 다음 호출은 망 없이 즉시 중단
    const { G } = load(); G.setKey(KEY, false);
    const day = res(429, errBody(429, "RESOURCE_EXHAUSTED",
      "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 1000, model: x. GenerateRequestsPerDayPerProjectPerModel-FreeTier"));
    const log = fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])),
      { "gemini-3.5-flash-lite": day, "gemini-3.1-flash-lite": day });
    const v = await G.verifyKey({});
    ok(!v.ok && v.gen.quota && v.gen.fatal, "하루 몫 소진 판정", v.gen);
    const n0 = log.length;
    let e2 = null; try{ await G.generate({ prompt: "x" }); }catch(e){ e2 = e; }
    ok(e2 && e2.quota && log.length === n0 + 0, "소진 모델 재호출 안 함", { calls: log.length - n0, msg: e2 && e2.message });
    ok(G.usage().out.length === 2, "장부에 소진 모델 2개", G.usage());
  }
  { // 10 목록 창구 실패 → 내장 이름으로 진행
    const { G } = load(); G.setKey(KEY, false);
    fakeGoogle(G, res(500, errBody(500, "INTERNAL", "backend error")), { "gemini-3.5-flash-lite": res(200, okText("OK")) });
    const v = await G.verifyKey({});
    ok(v.ok && !v.list.ok && v.gen.model === "gemini-3.5-flash-lite", "목록 실패해도 생성 확인", v);
  }
  { // 11 빈 응답 → 다음 모델
    const { G } = load(); G.setKey(KEY, false);
    fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])), {
      "gemini-3.5-flash-lite": res(200, { candidates: [{ finishReason: "SAFETY" }] }),
      "gemini-3.1-flash-lite": res(200, okText("OK")) });
    const v = await G.verifyKey({});
    ok(v.ok && v.gen.model === "gemini-3.1-flash-lite", "빈 응답 뒤 다음 모델", v.gen);
  }
  { // 12 응답 스키마 400 → 같은 모델에서 스키마 빼고 재시도
    const { G } = load(); G.setKey(KEY, false);
    const log = fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite"])), {
      "gemini-3.5-flash-lite": b => b.generationConfig.responseSchema
        ? res(400, errBody(400, "INVALID_ARGUMENT", "Invalid JSON payload: responseSchema")) : res(200, okText('{"num":["A1"]}')) });
    const r = await G.generate({ prompt: "x", json: true, schema: { type: "OBJECT" } });
    const gens = log.filter(x => x[0] === "gen");
    ok(r.text.includes("A1") && gens.length === 2 && !gens[1][2].generationConfig.responseSchema, "스키마 제거 재시도", gens.length);
    ok(gens[0][2].generationConfig.responseMimeType === "application/json", "JSON 응답 요청 유지");
  }
  { // 13 기억한 모델 우선, 사라지면(404) 버림
    const { G } = load(); G.setKey(KEY, false); G.setPreferred("gemini-3.1-flash-lite");
    const log = fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])), {
      "gemini-3.5-flash-lite": res(200, okText("OK")) });   // 3.1은 404
    const r = await G.generate({ prompt: "x" });
    ok(log.find(x => x[0] === "gen")[1] === "gemini-3.1-flash-lite", "기억한 모델부터 시도");
    ok(r.model === "gemini-3.5-flash-lite" && G.getPreferred() === "gemini-3.5-flash-lite", "404 뒤 기억 교체", G.getPreferred());
  }
  { // 14 저장소 차단 환경 — 메모리로 동작
    const { G } = load({ blockStorage: true });
    G.setKey(KEY, false);
    ok(G.getKey() === KEY && G.storageBlocked(), "저장소 차단 시 메모리 보관");
  }
  { // 15 키를 바꾸면 오늘 확인 기록은 새 키에 적용되지 않음
    const { G } = load(); G.setKey(KEY, false);
    fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite"])), { "gemini-3.5-flash-lite": res(200, okText("OK")) });
    await G.verifyKey({});
    const other = KEY.replace("TEST", "OTHR");
    ok(G.isVerifiedToday(KEY) && !G.isVerifiedToday(other), "키별 확인 기록");
  }
  { // 16 생각(thought) 파트는 본문에서 제외
    const { G } = load(); G.setKey(KEY, false);
    fakeGoogle(G, res(200, listOf(["gemini-3.5-flash-lite"])), { "gemini-3.5-flash-lite": res(200,
      { candidates: [{ content: { parts: [{ text: "생각 중…", thought: true }, { text: '{"ok":1}' }] } }] }) });
    const r = await G.generate({ prompt: "x", json: true });
    ok(r.text === '{"ok":1}', "thought 파트 제외", r.text);
  }
  { // 17 대체 모델 이름이 경로를 비틀면 무시
    const { G } = load();
    ok(G.replacementIn("Please update your code to use models/../evil?key=x") === "", "위험한 대체 이름 무시");
    ok(G.replacementIn("Please update your code to use models/gemini-3.5-flash-lite.") === "gemini-3.5-flash-lite", "대체 이름 추출(끝 마침표 제거)");
  }
  { // 18 네트워크 차단(내부망 등) — 모든 모델 실패 사유가 network
    const { G } = load(); G.setKey(KEY, false);
    G._setFetch(async () => { throw new TypeError("Failed to fetch"); });
    const v = await G.verifyKey({});
    ok(!v.ok && v.gen.kind === "network", "네트워크 차단 판정", v.gen);
  }

  console.log(`통과 ${passed} / 실패 ${failed}`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error("시험 중 예외:", e); process.exit(1); });
