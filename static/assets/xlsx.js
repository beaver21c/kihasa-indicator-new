/* 최소 XLSX 작성기 — 외부 라이브러리 없이 .xlsx(ZIP) 파일을 만들어 내려받음.
   대시보드가 외부 CDN을 쓰지 않으므로(내부망 대응) SheetJS 등을 두지 않고 직접 구성함.
   압축은 하지 않고 저장(STORE)만 사용함 — 수백 KB 수준이라 문제 없음.
   문자열은 sharedStrings 없이 inlineStr로 넣어 구조를 단순하게 유지함. */
"use strict";

/* ---------- CRC32 ---------- */
const _crcTab=(()=>{const t=new Uint32Array(256);
  for(let i=0;i<256;i++){let c=i;
    for(let k=0;k<8;k++) c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);
    t[i]=c>>>0;}
  return t;})();
function crc32(buf){ let c=0xFFFFFFFF;
  for(let i=0;i<buf.length;i++) c=_crcTab[(c^buf[i])&0xFF]^(c>>>8);
  return (c^0xFFFFFFFF)>>>0; }

/* ---------- ZIP(STORE) ---------- */
const _enc=new TextEncoder();
function zipStore(files){                    // files=[{name, data:Uint8Array}]
  const chunks=[], central=[]; let off=0;
  const u16=v=>[v&255,(v>>8)&255];
  const u32=v=>[v&255,(v>>8)&255,(v>>16)&255,(v>>24)&255];
  for(const f of files){
    const nm=_enc.encode(f.name), crc=crc32(f.data), n=f.data.length;
    const local=[...u32(0x04034b50),...u16(20),...u16(0x0800),...u16(0),
      ...u16(0),...u16(0),...u32(crc),...u32(n),...u32(n),
      ...u16(nm.length),...u16(0)];
    chunks.push(new Uint8Array(local), nm, f.data);
    central.push({nm,crc,n,off});
    off+=local.length+nm.length+n;
  }
  const cstart=off; let clen=0;
  for(const c of central){
    const h=[...u32(0x02014b50),...u16(20),...u16(20),...u16(0x0800),...u16(0),
      ...u16(0),...u16(0),...u32(c.crc),...u32(c.n),...u32(c.n),
      ...u16(c.nm.length),...u16(0),...u16(0),...u16(0),...u16(0),
      ...u32(0),...u32(c.off)];
    chunks.push(new Uint8Array(h), c.nm);
    clen+=h.length+c.nm.length;
  }
  chunks.push(new Uint8Array([...u32(0x06054b50),...u16(0),...u16(0),
    ...u16(central.length),...u16(central.length),...u32(clen),...u32(cstart),...u16(0)]));
  return new Blob(chunks,{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}

/* ---------- 시트 XML ---------- */
const _esc=s=>String(s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]))
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,"");     // 엑셀이 거부하는 제어문자 제거
function _colName(i){ let s="";
  for(i++;i>0;){ const m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=(i-m-1)/26; }
  return s; }
function _sheetXML(rows){
  const out=[`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`];
  rows.forEach((row,r)=>{
    out.push(`<row r="${r+1}">`);
    (row||[]).forEach((v,c)=>{
      if(v==null||v==="") return;
      const ref=_colName(c)+(r+1);
      if(typeof v==="number" && isFinite(v)) out.push(`<c r="${ref}"><v>${v}</v></c>`);
      else out.push(`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${_esc(v)}</t></is></c>`);
    });
    out.push(`</row>`);
  });
  out.push(`</sheetData></worksheet>`);
  return out.join("");
}
/* 엑셀 시트명 제약: 31자 이하, []:*?/\ 금지, 중복 불가 */
function _sheetName(name, used){
  let s=String(name||"Sheet").replace(/[\[\]\:\*\?\/\\]/g,"_").slice(0,31)||"Sheet";
  let base=s, i=2;
  while(used.has(s)){ const suf="_"+i++; s=base.slice(0,31-suf.length)+suf; }
  used.add(s); return s;
}

/* sheets = [{name, rows:[[cell,...],...]}] */
function buildXlsx(sheets){
  const used=new Set();
  const named=sheets.map(s=>({name:_sheetName(s.name,used), rows:s.rows||[]}));
  const files=[];
  const put=(name,str)=>files.push({name, data:_enc.encode(str)});

  put("[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`+
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`+
    `<Default Extension="xml" ContentType="application/xml"/>`+
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`+
    named.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")+
    `</Types>`);

  put("_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`+
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`+
    `</Relationships>`);

  put("xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" `+
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`+
    named.map((s,i)=>`<sheet name="${_esc(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("")+
    `</sheets></workbook>`);

  put("xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`+
    named.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join("")+
    `</Relationships>`);

  named.forEach((s,i)=>put(`xl/worksheets/sheet${i+1}.xml`, _sheetXML(s.rows)));
  return zipStore(files);
}

/* 파일명에 쓸 수 없는 문자 정리 후 내려받기 */
function downloadXlsx(filename, sheets){
  const blob=buildXlsx(sheets);
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  a.href=url; a.download=String(filename).replace(/[\\\/:*?"<>|]/g,"_");
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

if(typeof module!=="undefined") module.exports={buildXlsx,crc32,_colName};
