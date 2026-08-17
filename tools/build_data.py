#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
지역사회보장지표 대시보드 데이터 빌더
=====================================
원본 엑셀(시트 191개)을 웹 대시보드용 정적 데이터로 변환함.

출력(static/data/):
  catalog.json        지표·데이터 187건 메타(영역, 단위, 가용연도 등)
  regions.json        지역 246건(시도 17 + 시군구 229, 7대유형 포함)
  series/{코드}.json  코드별 시계열(지역×연도). 파일 단위 덮어쓰기로 부분 갱신 가능

사용법: python tools/build_data.py <원본엑셀> [출력디렉토리=static/data]
의존성: pandas, openpyxl
"""
import sys, os, re, json, unicodedata
from datetime import datetime

import pandas as pd
import openpyxl

META_SHEETS = {"지표소개", "지표개요", "데이터구성", "사회복지시설_분류(2026)", "지자체코드"}
CODE_RE = re.compile(r"_([A-Z]\d+(?:_\d+)?)$")
MISSING = {"-", "–", "—", "·", "…", "...", "x", "X", "*"}
TYPE7 = {1: "광역도시형", 2: "일반도시형", 3: "대규모 제한도시형",
         4: "소규모 제한도시형", 5: "도농복합형", 6: "대규모 농촌형", 7: "소규모 농촌형"}


def norm(s):
    """문자열 정규화. None·NaN은 None으로 돌려 'nan' 문자열이 새는 것을 막음."""
    if s is None:
        return None
    if isinstance(s, float) and s != s:          # NaN
        return None
    return unicodedata.normalize("NFC", str(s)).strip()


def rnd(v):
    """정수 보존, 소수는 6자리 반올림"""
    f = float(v)
    return int(f) if f == int(f) and abs(f) < 1e15 else round(f, 6)


def parse_overview(path):
    df = pd.read_excel(path, sheet_name="지표개요", header=0)
    df.columns = ["영역명", "지표영역", "지표번호", "생산시작연도", "생산연도",
                  "지표명", "산식", "단위", "설명", "출처", "활용"][: len(df.columns)]
    df = df.dropna(subset=["지표영역", "지표번호"])
    out = {}
    for _, r in df.iterrows():
        code = f"{norm(r['지표영역'])}{int(r['지표번호'])}"
        out[code] = {"name": norm(r["지표명"]), "area": norm(r["지표영역"]),
                     "area_name": norm(r["영역명"]), "unit": norm(r["단위"]) or "",
                     "formula": norm(r["산식"]) or "",
                     # 엑셀 다운로드의 "지표정보" 시트에 원자료 설명을 그대로 싣기 위함
                     "desc": norm(r["설명"]) or "",
                     "source": norm(r["출처"]) or "",
                     "usage": norm(r["활용"]) or ""}
    return out


def parse_composition_names(path):
    df = pd.read_excel(path, sheet_name="데이터구성", header=0)
    df.columns = ["영역명", "지표영역", "지표번호", "생산시작연도", "생산연도",
                  "일련번호", "데이터명", "구분", "출처", "링크"][: len(df.columns)]
    df = df.dropna(subset=["지표영역", "지표번호", "일련번호"])
    names, srcs = {}, {}
    for _, r in df.iterrows():
        a, n, s = norm(r["지표영역"]), int(r["지표번호"]), int(r["일련번호"])
        code = f"{a}{n}" if s == 0 else f"{a}{n}_{s}"
        names.setdefault(code, norm(r["데이터명"]))
        srcs.setdefault(code, norm(r["출처"]) or "")     # 구성데이터 출처
    return names, srcs


def parse_regions(path):
    raw = pd.read_excel(path, sheet_name="지자체코드", header=None)
    cols = [norm(c) for c in raw.iloc[1]]
    df = raw.iloc[2:].copy()
    df.columns = (cols + [f"_x{i}" for i in range(len(df.columns) - len(cols))])[: len(df.columns)]
    code_col = "CODE(2023년 지역사회보장지표 이전)"
    t7_col = next(c for c in df.columns if isinstance(c, str) and c.startswith("시군구 7대유형분류"))
    m = {}
    for _, r in df.iterrows():
        if pd.isna(r[code_col]):
            continue
        m[int(r[code_col])] = int(r[t7_col]) if pd.notna(r[t7_col]) else None
    return m


def main():
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(1)
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join("static", "data")
    os.makedirs(os.path.join(out, "series"), exist_ok=True)

    ind_meta = parse_overview(src)
    ds_names, ds_src = parse_composition_names(src)
    type7 = parse_regions(src)

    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    data_sheets = [s for s in wb.sheetnames if s not in META_SHEETS]

    regions, years_ref = None, None
    items = []
    for sname in data_sheets:
        m = CODE_RE.search(sname)
        if not m:
            print(f"[건너뜀] 코드 추출 실패: {sname}"); continue
        code = m.group(1)
        rows = list(wb[sname].iter_rows(values_only=True))
        years = []
        for j in range(3, len(rows[1])):
            v = rows[1][j]
            if v is None: break
            ym = re.match(r"(\d{4})", str(v))
            if ym: years.append(int(ym.group(1)))
        if years_ref is None: years_ref = years
        body = [r for r in rows[2:] if r and r[0] is not None]

        if regions is None:
            regions = [{"code": str(int(r[0])), "sido": norm(r[1]),
                        "sigungu": norm(r[2]) if norm(r[2]) not in ("소계", "본청") else None,
                        "level": "시도" if int(r[0]) < 100 else "시군구",
                        "type7": type7.get(int(r[0]))} for r in body]

        vals, n = {}, 0
        for r in body:
            arr = []
            for j in range(len(years)):
                v = r[3 + j] if 3 + j < len(r) else None
                if v is None or (isinstance(v, str) and (not v.strip() or v.strip() in MISSING)):
                    arr.append(None)
                else:
                    try: arr.append(rnd(v)); n += 1
                    except (TypeError, ValueError): arr.append(None)
            vals[str(int(r[0]))] = arr

        im = ind_meta.get(code)
        name = (im and im["name"]) or ds_names.get(code) or sname.rsplit("_", 1)[0]
        yrs_sgg = sorted({years[j] for k, a in vals.items() if int(k) >= 100
                          for j, x in enumerate(a) if x is not None})
        series = {"code": code, "name": name, "unit": im["unit"] if im else "",
                  "years": years, "values": vals}
        with open(os.path.join(out, "series", f"{code}.json"), "w", encoding="utf-8") as fp:
            json.dump(series, fp, ensure_ascii=False, separators=(",", ":"))

        items.append({"code": code, "name": name,
                      "kind": "지표" if im else "구성데이터",
                      "area": (im and im["area"]) or (code[0] if code[0] != "Z" else "Z"),
                      "area_name": (im and im["area_name"]) or
                                   (ind_meta.get(code.split("_")[0], {}) or {}).get("area_name")
                                   or ("공통" if code.startswith("Z") else ""),
                      "unit": im["unit"] if im else "",
                      "formula": im["formula"] if im else "",
                      "desc": im["desc"] if im else "",
                      "source": (im["source"] if im else "") or ds_src.get(code, ""),
                      "usage": im["usage"] if im else "",
                      "years_sgg": yrs_sgg, "n_values": n})
    wb.close()

    order = {a: i for i, a in enumerate("ABCDEFGHIJZ")}
    items.sort(key=lambda x: (order.get(x["area"], 99),
                              [int(t) for t in re.findall(r"\d+", x["code"])]))
    areas = {}
    for it in items:
        if it["kind"] == "지표":
            areas.setdefault(it["area"], it["area_name"])
    areas["Z"] = "공통"

    catalog = {"title": "지역사회보장지표",
               "generated_at": datetime.now().isoformat(timespec="seconds"),
               "source_file": os.path.basename(src),
               "years": years_ref, "areas": areas,
               "n_indicators": sum(1 for i in items if i["kind"] == "지표"),
               "n_datasets": len(items),
               "n_sigungu": sum(1 for r in regions if r["level"] == "시군구"),
               "type7_labels": TYPE7, "items": items}
    with open(os.path.join(out, "catalog.json"), "w", encoding="utf-8") as fp:
        json.dump(catalog, fp, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(out, "regions.json"), "w", encoding="utf-8") as fp:
        json.dump(regions, fp, ensure_ascii=False, separators=(",", ":"))

    print(f"완료: 데이터 {len(items)}건(지표 {catalog['n_indicators']}) / "
          f"지역 {len(regions)} / 연도 {years_ref[0]}~{years_ref[-1]} → {out}/")


if __name__ == "__main__":
    main()
