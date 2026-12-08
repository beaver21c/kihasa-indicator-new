#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
지역사회보장지표(개편) 종합분석 대시보드 — Streamlit 셸
=======================================================
대시보드 본체는 static/ 아래의 순수 정적 웹앱(HTML/CSS/JS)이며, 이 스크립트는
그것을 Streamlit 위에서 서빙·표시하는 껍데기 역할만 함(데이터 처리 없음).

동작 구조:
  .streamlit/config.toml 의 server.enableStaticServing = true 로
  static/ 폴더가 Streamlit 서버 기준 app/static/... 경로로 제공됨.
  본 스크립트는 그 경로의 index.html 을 화면 높이에 맞춘 iframe으로 띄움.

경로 주의:
  Streamlit Community Cloud는 앱을 /~/+/ 하위에서 구동하므로 정적 자산의 실주소는
  https://<앱>.streamlit.app/~/+/app/static/... 이고, 로컬 실행 시에는 /app/static/... 임.
  따라서 코드에서는 절대경로를 쓰지 않고 상대경로만 사용함.

전체 화면은 공식 주소(GitHub Pages)를 쓸 것 — https://beaver21c.github.io/kihasa-indicator-new/
이 Streamlit 주소는 폐지하지 않은 보조 경로임. 화면 하단의
[새 탭에서 전체 화면으로 열기] 링크가 가리키는 Cloud 직접 경로
(.../~/+/app/static/index.html)는 2026-12-08 확인 시 HTTP 400(빈 페이지)이었으므로,
그 링크는 공식 주소 아래에 작게 내려 두었음.
"""
import json
from pathlib import Path

import streamlit as st

APP_DIR = Path(__file__).parent
STATIC = APP_DIR / "static"
# Streamlit 정적 서빙 경로. 반드시 "상대경로"여야 함 —
# Streamlit Community Cloud는 앱을 /~/+/ 하위에서 구동하므로 절대경로(/app/...)를 쓰면
# 사이트 루트로 나가 Cloud 라우터의 기본 페이지가 응답함(로컬에서는 우연히 동작).
ENTRY = "app/static/index.html"
FALLBACK_HEIGHT = 1400                    # 구버전 폴백 경로에서 쓰는 고정 높이(px)
# 공식 서비스 주소(GitHub Pages). 이 Streamlit 주소는 보조 경로이므로 하단에 공식 주소를 먼저 안내함
OFFICIAL_URL = "https://beaver21c.github.io/kihasa-indicator-new/"

st.set_page_config(
    page_title="지역사회보장지표(개편) 종합분석 대시보드",
    page_icon="📊",
    layout="wide",
    initial_sidebar_state="collapsed",
)

# Streamlit 기본 크롬(헤더·여백·푸터)을 걷어내 대시보드가 전체 폭을 쓰게 함
st.markdown(
    """
    <style>
      header[data-testid="stHeader"]{display:none}
      [data-testid="stToolbar"]{display:none}
      [data-testid="stDecoration"]{display:none}
      footer{display:none}
      .block-container{padding:0 !important;max-width:100% !important}
      [data-testid="stAppViewContainer"] > .main{padding:0}
      iframe{border:0;display:block}
      /* 대시보드 iframe이 뷰포트를 채우되 하단 안내줄 2줄(공식 주소·보조 표기, 52px) 자리는 남김 */
      [data-testid="stIFrame"],[data-testid="stCustomComponentV1"]{
        height:calc(100vh - 52px) !important;min-height:600px}
    </style>
    """,
    unsafe_allow_html=True,
)


def _missing_assets():
    """배포 누락 조기 발견용 — 필수 파일이 없으면 목록을 돌려줌."""
    required = [
        "index.html",
        "assets/app.js",
        "assets/style.css",
        "assets/plotly.min.js",
        "data/catalog.json",
        "data/regions.json",
    ]
    return [p for p in required if not (STATIC / p).exists()]


missing = _missing_assets()
if missing:
    st.error("정적 자산 누락으로 대시보드를 표시할 수 없음")
    st.write("다음 파일이 저장소에 없음:")
    st.code("\n".join(f"static/{p}" for p in missing))
    st.info(
        "원본 엑셀만 갱신한 상태라면 저장소 Actions 탭에서 rebuild-data 실행이 "
        "끝났는지 확인한 뒤 앱을 새로고침할 것(소요 시간은 측정하지 않았음)."
    )
    st.stop()

# 수록 범위 표기용 메타(카탈로그가 있으면 읽어 표시, 실패해도 본체 표시에는 지장 없음)
meta = {}
try:
    meta = json.loads((STATIC / "data" / "catalog.json").read_text(encoding="utf-8"))
except Exception:
    pass

# 대시보드 본체.
# ENTRY를 URL 인자로 넘기지 않고 iframe 태그가 든 HTML로 넘김 — 두 가지 이유:
#   1) st.iframe은 상대경로 문자열을 URL이 아닌 HTML 본문으로 오인함
#   2) srcdoc 문서는 부모 문서의 주소를 기준으로 상대경로를 해석하므로,
#      로컬(/)이든 Cloud(/~/+/)든 배포 경로를 몰라도 항상 올바르게 해석됨
_EMBED = (
    "<style>html,body{margin:0;padding:0;height:100%;overflow:hidden}"
    "iframe{width:100%;height:100%;border:0;display:block}</style>"
    f'<iframe src="{ENTRY}" title="지역사회보장지표 대시보드"></iframe>'
)

if hasattr(st, "iframe"):
    st.iframe(_EMBED, height="stretch")
else:                                     # streamlit < 1.60 폴백
    import streamlit.components.v1 as components

    components.html(_EMBED, height=FALLBACK_HEIGHT, scrolling=False)

# 공식 주소 안내·수록 범위(대시보드 아래 두 줄)
if meta:
    yrs = meta.get("years") or []
    span = f"{yrs[0]}~{yrs[-1]}" if yrs else "-"
    caption = (
        f"지표 {meta.get('n_indicators', '-')} · 데이터 {meta.get('n_datasets', '-')} · "
        f"시·군·구 {meta.get('n_sigungu', '-')} · 수록 연도 {span} · "
        f"데이터 기준 {str(meta.get('generated_at', ''))[:10]}"
    )
else:
    caption = "지역사회보장지표(개편) 종합분석 대시보드"

# 첫 줄: 공식 주소(보통 크기) — 이용자가 공식 주소로 가도록 안내함
# 둘째 줄: 수록 범위와, Cloud 직접 경로를 가리키는 전체화면 링크(작게·흐리게).
#          그 경로는 2026-12-08 확인 시 HTTP 400이었으므로 측정 사실을 함께 표기함
st.markdown(
    f'<div style="padding:4px 12px 0;font-size:12px;color:#334155">'
    f'공식 주소 <a href="{OFFICIAL_URL}" target="_blank" rel="noopener">{OFFICIAL_URL}</a>'
    f" — 전체 화면은 공식 주소를 쓸 것(지금 주소는 보조 경로)</div>"
    f'<div style="padding:0 12px 4px;font-size:10px;color:#94a3b8">{caption} · '
    f'<a href="{ENTRY}" target="_blank" rel="noopener" style="color:#94a3b8">'
    f"새 탭에서 전체 화면으로 열기 ↗</a>"
    f"(Cloud 직접 경로 — 2026-12-08 확인 시 HTTP 400)</div>",
    unsafe_allow_html=True,
)
