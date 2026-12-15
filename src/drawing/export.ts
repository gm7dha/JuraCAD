/**
 * Drawing files: SVG (opens in browsers and drawing programs) and PDF (for
 * printing and sending), both from the sheet's list of shapes, at true size
 * in millimetres.
 */
import { LINE_STYLES, type Prim } from "./sheet";
import { pdfImage } from "./sheetImage";

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An SVG file of the sheet, sized in millimetres. */
export function sheetSvg(prims: Prim[], size: [number, number], title = "JuraCAD drawing"): string {
  const [W, H] = size;
  const body = prims.map((p) => {
    if (p.kind === "path") {
      const st = LINE_STYLES[p.style];
      const pts: string[] = [];
      for (let i = 0; i < p.points.length; i += 2) pts.push(`${n(p.points[i])},${n(H - p.points[i + 1])}`);
      const tag = p.closed ? "polygon" : "polyline";
      const dash = st.dash ? ` stroke-dasharray="${st.dash.join(" ")}"` : "";
      return `<${tag} points="${pts.join(" ")}" fill="${p.fill ? "#000" : "none"}" stroke="#000" stroke-width="${p.width ?? st.width}"${dash} stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    if (p.kind === "image") return `<image x="${n(p.x)}" y="${n(H - p.y - p.h)}" width="${n(p.w)}" height="${n(p.h)}" preserveAspectRatio="none" href="${xml(p.src)}" xlink:href="${xml(p.src)}"/>`;
    const weight = p.bold ? ' font-weight="bold"' : "";
    const turn = p.rotate ? ` transform="rotate(${n(-p.rotate)} ${n(p.x)} ${n(H - p.y)})"` : "";
    return `<text x="${n(p.x)}" y="${n(H - p.y)}" font-size="${n(p.size)}" font-family="Helvetica, Arial, sans-serif" text-anchor="${p.anchor}"${weight}${turn}>${xml(p.text)}</text>`;
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg"${prims.some((p) => p.kind === "image") ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : ""} width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
    `<title>${xml(title)}</title>`,
    `<rect width="${W}" height="${H}" fill="#fff"/>`,
    ...body,
    `</svg>`,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// PDF

const PT = 72 / 25.4;

/** Text as PDF bytes in WinAnsi (Latin-1-like) encoding, with brackets and backslashes escaped. */
function pdfString(s: string): string {
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    const win = WIN_ANSI[ch];
    if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else if (code >= 32 && code < 127) out += ch;
    else if (win !== undefined) out += `\\${win.toString(8).padStart(3, "0")}`;
    else if (PLAIN[ch]) out += PLAIN[ch];
    else if (code >= 160 && code <= 255) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += "?";
  }
  return out;
}
const WIN_ANSI: Record<string, number> = { "€": 0x80, "–": 0x96, "—": 0x97, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "™": 0x99 };
/** Signs the PDF's built-in fonts lack, written as the nearest plain letters (e.g. a tolerance's minus sign). */
const PLAIN: Record<string, string> = { "−": "-", "‐": "-", "≤": "<=", "≥": ">=", "≈": "~", "⌀": "\\330" };

/** Rough width of Helvetica text (for centring and right-aligning). */
export function textWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += /[iljtfI.,:;'|!]/.test(ch) ? 0.28 : /[mwMW]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.66 : 0.54;
  return w * size;
}

/** A one-page PDF file of the sheet. */
export function sheetPdf(prims: Prim[], size: [number, number], title = "JuraCAD drawing"): Uint8Array {
  return sheetsPdf([{ prims, size }], title);
}

/** One page's drawing commands. */
function pageContent(prims: Prim[], image: (src: string) => string | null = () => null): string {
  const ops: string[] = ["1 J 1 j"];
  for (const p of prims) {
    if (p.kind === "image") {
      const name = image(p.src);
      // (A picture the PDF can't carry is drawn as its frame.)
      if (name) ops.push(`q ${n(p.w * PT)} 0 0 ${n(p.h * PT)} ${n(p.x * PT)} ${n(p.y * PT)} cm /${name} Do Q`);
      else ops.push(`${n(0.25 * PT)} w [] 0 d ${n(p.x * PT)} ${n(p.y * PT)} ${n(p.w * PT)} ${n(p.h * PT)} re S`);
      continue;
    }
    if (p.kind === "path") {
      const st = LINE_STYLES[p.style];
      ops.push(`${n((p.width ?? st.width) * PT)} w ${st.dash ? `[${st.dash.map((d) => n(d * PT)).join(" ")}] 0 d` : "[] 0 d"}`);
      const parts: string[] = [];
      for (let i = 0; i < p.points.length; i += 2) parts.push(`${n(p.points[i] * PT)} ${n(p.points[i + 1] * PT)} ${i === 0 ? "m" : "l"}`);
      ops.push(parts.join(" ") + (p.fill ? " b" : p.closed ? " s" : " S"));
    } else {
      const w = textWidth(p.text, p.size);
      const shift = p.anchor === "middle" ? -w / 2 : p.anchor === "end" ? -w : 0;
      const a = ((p.rotate ?? 0) * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      // Start of the text, moved back along its own direction to centre or right-align it.
      const x = p.x + shift * c;
      const y = p.y + shift * s;
      ops.push(`BT /${p.bold ? "F2" : "F1"} ${n(p.size * PT)} Tf ${n(c)} ${n(s)} ${n(-s)} ${n(c)} ${n(x * PT)} ${n(y * PT)} Tm (${pdfString(p.text)}) Tj ET`);
    }
  }
  return ops.join("\n");
}

/** A PDF file with a page for each sheet (each its own paper size), in order. */
export function sheetsPdf(pages: { prims: Prim[]; size: [number, number] }[], title = "JuraCAD drawing"): Uint8Array {
  const count = pages.length;
  // Pictures (each one written once, however often it's drawn): named Im1, Im2… after the drawings.
  const images: { dict: string; bytes: Uint8Array }[] = [];
  const named = new Map<string, string | null>();
  const used: Set<string>[] = pages.map(() => new Set());
  const contents = pages.map((p, i) =>
    pageContent(p.prims, (src) => {
      if (!named.has(src)) {
        const img = pdfImage(src);
        if (img) images.push(img);
        named.set(src, img ? `Im${images.length}` : null);
      }
      const name = named.get(src) ?? null;
      if (name) used[i].add(name);
      return name;
    }),
  );
  // Objects: 1 catalog, 2 page list, then the pages, the two fonts, each page's drawing, the pictures and the title.
  const pageObj = (i: number) => 3 + i;
  const f1 = 3 + count;
  const contentObj = (i: number) => 5 + count + i;
  const imageObj = (k: number) => 5 + 2 * count + k;
  const xobjects = (i: number) => (used[i].size ? ` /XObject << ${[...used[i]].map((name) => `/${name} ${imageObj(Number(name.slice(2)) - 1)} 0 R`).join(" ")} >>` : "");
  const binary = (b: Uint8Array) => {
    let out = "";
    for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return out;
  };
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${count} >>`,
    ...pages.map(
      (p, i) =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.size[0] * PT)} ${n(p.size[1] * PT)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f1 + 1} 0 R >>${xobjects(i)} >> /Contents ${contentObj(i)} 0 R >>`,
    ),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ...contents.map((content) => `<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
    // (Their bytes go in as they are, one character each: see the end.)
    ...images.map((img) => `<< ${img.dict} /Length ${img.bytes.length} >>\nstream\n${binary(img.bytes)}\nendstream`),
    `<< /Title (${pdfString(title)}) /Producer (JuraCAD) >>`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character above is plain ASCII (other letters were escaped) or a picture's byte, so one byte each.
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

// ---------------------------------------------------------------------------
// DXF (for CAD and laser/CNC programs)

/**
 * Text for a DXF file: plain ASCII, with the diameter, degree and plus-minus
 * signs as DXF's %%c, %%d and %%p, and any other letter as a \U+XXXX code
 * (which AutoCAD, LibreCAD and laser-cutter software read), so "4× Ø6" or a
 * tolerance's minus sign don't arrive garbled.
 */
export function dxfText(text: string): string {
  let out = "";
  for (const ch of text.replace(/[Ø⌀]/g, "%%c").replace(/°/g, "%%d").replace(/±/g, "%%p")) {
    const code = ch.codePointAt(0)!;
    // (Readers take exactly four hex digits, so anything beyond them — emoji and the like — becomes "?".)
    out += code < 128 ? ch : code > 0xffff ? "?" : `\\U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return out;
}

/** An AutoCAD R12 DXF file of the sheet (millimetres): lines on layers VISIBLE, HIDDEN, CENTRE and THIN, and text. */
export function sheetDxf(prims: Prim[]): string {
  const out: string[] = [];
  const g = (code: number, value: string | number) => out.push(String(code), typeof value === "number" ? n(value) : value);
  g(0, "SECTION"), g(2, "HEADER"), g(9, "$ACADVER"), g(1, "AC1009"), g(9, "$INSUNITS"), g(70, 4), g(0, "ENDSEC");
  g(0, "SECTION"), g(2, "TABLES");
  g(0, "TABLE"), g(2, "LTYPE"), g(70, 3);
  g(0, "LTYPE"), g(2, "CONTINUOUS"), g(70, 0), g(3, "Solid line"), g(72, 65), g(73, 0), g(40, 0);
  g(0, "LTYPE"), g(2, "DASHED"), g(70, 0), g(3, "Dashed __ __ __"), g(72, 65), g(73, 2), g(40, 4.5), g(49, 3), g(49, -1.5);
  g(0, "LTYPE"), g(2, "CENTER"), g(70, 0), g(3, "Center ____ _ ____ _"), g(72, 65), g(73, 4), g(40, 10), g(49, 6), g(49, -1.5), g(49, 1), g(49, -1.5);
  g(0, "ENDTAB");
  g(0, "TABLE"), g(2, "LAYER"), g(70, 5);
  for (const [name, ltype, colour] of [
    ["BORDER", "CONTINUOUS", 7],
    ["VISIBLE", "CONTINUOUS", 7],
    ["HIDDEN", "DASHED", 8],
    ["THIN", "CONTINUOUS", 3],
    ["CENTRE", "CENTER", 1],
  ] as const) {
    g(0, "LAYER"), g(2, name), g(70, 0), g(62, colour), g(6, ltype);
  }
  g(0, "ENDTAB"), g(0, "ENDSEC");
  g(0, "SECTION"), g(2, "ENTITIES");
  const layer = (style: string) => (style === "border" ? "BORDER" : style === "visible" ? "VISIBLE" : style === "hidden" ? "HIDDEN" : style === "centre" ? "CENTRE" : "THIN");
  for (const p of prims) {
    if (p.kind === "image") {
      // (DXF has no pictures: their frames, so there's room left for them.)
      const c: [number, number][] = [[p.x, p.y], [p.x + p.w, p.y], [p.x + p.w, p.y + p.h], [p.x, p.y + p.h]];
      for (let i = 0; i < 4; i++) {
        const [a, b] = [c[i], c[(i + 1) % 4]];
        g(0, "LINE"), g(8, "THIN"), g(10, a[0]), g(20, a[1]), g(30, 0), g(11, b[0]), g(21, b[1]), g(31, 0);
      }
      continue;
    }
    if (p.kind === "path") {
      const pts = p.points;
      const count = pts.length / 2;
      const segs = p.closed ? count : count - 1;
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % count;
        g(0, "LINE"), g(8, layer(p.style)), g(10, pts[2 * i]), g(20, pts[2 * i + 1]), g(30, 0), g(11, pts[2 * j]), g(21, pts[2 * j + 1]), g(31, 0);
      }
    } else {
      const align = p.anchor === "middle" ? 1 : p.anchor === "end" ? 2 : 0;
      g(0, "TEXT"), g(8, "THIN"), g(10, p.x), g(20, p.y), g(30, 0), g(40, p.size), g(1, dxfText(p.text));
      if (p.rotate) g(50, p.rotate);
      if (align) {
        g(72, align), g(11, p.x), g(21, p.y), g(31, 0);
      }
    }
  }
  g(0, "ENDSEC"), g(0, "EOF");
  return out.join("\n") + "\n";
}
