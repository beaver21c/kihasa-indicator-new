# -*- coding: utf-8 -*-
"""GIS 앱(rcssp_map) 단일 파일 빌드를 static/gis/index.html 로 옮기면서 외부 CDN 의존을 제거한다.

쓰는 법
    python tools/reembed_gis.py <rcssp_map 단일빌드 index.html> [대상경로]

    대상경로를 생략하면 static/gis/index.html 을 덮어쓴다.
    빌드는 rcssp_map 저장소에서 아래처럼 만든다(저장소의 dist-single/ 을 출력 폴더로 쓰면
    그 안에 커밋돼 있는 데이터·파일이 지워지므로 임시 폴더를 쓸 것):

        SINGLE=1 npx vite build --outDir <임시폴더> --emptyOutDir

하는 일(모두 head 앞부분 8000자에 한정 — 문서 전체에 적용하면 번들 안의 같은 문자열까지
바뀌어 앱이 통째로 깨진다)
    1) 구글 폰트 링크 3건 제거
    2) Leaflet CSS 링크를 인라인 <style> 로 치환 — 현재 대상 파일에서 그 블록을 그대로 떼어 재사용
    3) <head> 바로 뒤에 시스템 폰트 지정 삽입

검증
    수정 없는 소스로 빌드해 이 스크립트를 돌리면 기존 사본과 바이트 단위로 같아야 한다.
    다르면 절차나 빌드 설정이 어긋난 것이다.
"""
import io
import os
import re
import sys

HEAD_LIMIT = 8000
FONT = "<style>:root,body{font-family:'Noto Sans KR','Malgun Gothic',sans-serif}</style>\n"
HEAD_MARK = "  <head>\n"
LEAFLET_MARK = "<style>/* leaflet 1.9.4"

GOOGLE_FONT_PATTERNS = [
    r'<link rel="preconnect" href="https://fonts\.googleapis\.com">',
    r'<link rel="preconnect" href="https://fonts\.gstatic\.com" crossorigin>',
    r'<link href="https://fonts\.googleapis\.com/css2[^>]*>',
]
LEAFLET_LINK = r'<link rel="stylesheet" href="https://unpkg\.com/leaflet@[^>]*>'


def leaflet_block(dest):
    """현재 사본에서 인라인 Leaflet CSS 블록을 떼어 온다(버전·내용을 그대로 유지하기 위함)."""
    cur = io.open(dest, encoding="utf-8").read()
    start = cur.find(LEAFLET_MARK)
    if start < 0:
        raise SystemExit("기존 사본에서 인라인 Leaflet CSS 블록을 찾지 못함: %s" % dest)
    end = cur.find("</style>", start) + len("</style>")
    return cur[start:end]


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    build = sys.argv[1]
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    dest = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, "static", "gis", "index.html")

    css = leaflet_block(dest)
    s = io.open(build, encoding="utf-8").read()
    head, rest = s[:HEAD_LIMIT], s[HEAD_LIMIT:]

    n_font = 0
    for pat in GOOGLE_FONT_PATTERNS:
        head, k = re.subn(pat, "", head)
        n_font += k
    head, n_leaf = re.subn(LEAFLET_LINK, lambda m: css, head)
    n_head = 1 if HEAD_MARK in head else 0
    head = head.replace(HEAD_MARK, HEAD_MARK + FONT, 1)

    assert n_font == 3, "구글 폰트 링크 제거 %d건(3건이어야 함)" % n_font
    assert n_leaf == 1, "Leaflet 링크 치환 %d건(1건이어야 함)" % n_leaf
    assert n_head == 1, "<head> 를 찾지 못함"
    assert "fonts.googleapis.com" not in head and "unpkg.com" not in head

    out = head + rest
    io.open(dest, "w", encoding="utf-8", newline="").write(out)
    print("기록: %s (%s자) — 폰트 링크 %d건 제거 · Leaflet 인라인 %d건"
          % (dest, format(len(out), ","), n_font, n_leaf))


if __name__ == "__main__":
    main()
