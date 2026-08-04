#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
지역사회보장지표(개편) 종합분석 대시보드 — Streamlit 셸
=======================================================
대시보드 본체는 static/ 아래의 순수 정적 웹앱(HTML/CSS/JS)이며, 이 스크립트는
그것을 Streamlit 위에서 서빙·표시하는 껍데기 역할만 함(데이터 처리 없음).

동작 구조:
  .streamlit/config.toml 의 server.enableStaticServing = true 로
  static/ 폴더가 <앱주소>/app/static/... 경로로 제공됨.
  본 스크립트는 그 경로의 index.html 을 화면 높이에 맞춘 iframe으로 띄움.

전체 화면으로 바로 열려면: <앱주소>/app/static/index.html
"""
import json
from pathlib import Path

import streamlit as st

APP_DIR = Path(__file__).parent
STATIC = APP_DIR / "static"
ENTRY = "/app/static/index.html"         # Streamlit 정적 서빙 경로(앱 루트 기준 절대경로)
FALLBACK_HEIGHT = 1400                    # 구버전 폴백 경로에서 쓰는 고정 높이(px)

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
      /* 대시보드 iframe이 뷰포트를 채우되 하단 안내줄(24px) 자리는 남김 */
      [data-testid="stIFrame"],[data-testid="stCustomComponentV1"]{
        height:calc(100vh - 24px) !important;min-height:600px}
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
        "원본 엑셀만 갱신한 뒤 GitHub Actions(rebuild-data)가 아직 끝나지 않았다면 "
        "1~2분 후 앱을 새로고침할 것."
    )
    st.stop()

# 수록 범위 표기용 메타(카탈로그가 있으면 읽어 표시, 실패해도 본체 표시에는 지장 없음)
meta = {}
try:
    meta = json.loads((STATIC / "data" / "catalog.json").read_text(encoding="utf-8"))
except Exception:
    pass

# 대시보드 본체 — 정식 API(st.iframe)로 띄우고 높이는 화면에 맞춰 늘림.
# st.iframe이 없는 구버전에서는 고정 높이 컴포넌트로 폴백함.
if hasattr(st, "iframe"):
    st.iframe(ENTRY, height="stretch")
else:                                     # streamlit < 1.60 폴백
    import streamlit.components.v1 as components

    components.html(
        f'<iframe src="{ENTRY}" title="지역사회보장지표 대시보드" '
        f'style="width:100%;height:{FALLBACK_HEIGHT}px;border:0;display:block"></iframe>',
        height=FALLBACK_HEIGHT,
        scrolling=False,
    )

# 전체 화면 링크·수록 범위(대시보드 아래 한 줄)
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

st.markdown(
    f'<div style="padding:6px 12px;font-size:12px;color:#64748b">{caption} · '
    f'<a href="{ENTRY}" target="_blank" rel="noopener">새 탭에서 전체 화면으로 열기 ↗</a>'
    f"</div>",
    unsafe_allow_html=True,
)
