// Builds the final tailored resume PDF from the lines the student approved. No AI here:
// it only lays out the text the student reviewed, so what they checked is exactly what they get.
//
// Layout = the team's standard MBA resume template:
//   NAME (bold, centered)            contact line (centered)
//   SECTION HEADING (bold caps) with a rule underneath: EDUCATION, EXPERIENCE, ADDITIONAL
//   ORGANIZATION (bold caps) ............................................ Location (right)
//   Role / degree (italic; underlined in Experience) ................... Dates (italic, right)
//   •  bullet text, wrapped lines aligned with the first line
// Font: Carlito, a free font with exactly the same character widths as Calibri (Calibri itself can't be shared).
// Everything is scaled down a little if needed so it fits on ONE page.
import fs from "node:fs";
import { createRequire } from "node:module";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { writeLog } from "./logger.js";

const require = createRequire(import.meta.url);
const fontFile = (w) => fs.readFileSync(require.resolve(`@fontsource/carlito/files/carlito-latin-${w}.woff`));

// Characters outside the font's Latin set are mapped or dropped so the PDF never breaks.
const clean = (s) => String(s ?? "")
  .replace(/[‐‑‒−]/g, "-").replace(/′/g, "'").replace(/″/g, '"')
  .replace(/[  -​]/g, " ").replace(/[^\x20-\x7E¡-ÿ–—‘’“”•…€]/g, "")
  .replace(/\s+/g, " ").trim();
const noBullet = (s) => s.replace(/^[-*•·]\s+/, ""); // the PDF draws its own bullet

const SECTION_ORDER = ["education", "experience", "additional"];

// Accepts structured items ({kind, text, location, dates}) or plain lines (older/simulated drafts).
function normalize(sections) {
  return (Array.isArray(sections) ? sections : []).map((s) => ({
    title: clean(s.section).toUpperCase(),
    items: (s.items || (s.lines || []).map((t) => ({ kind: "bullet", text: t })))
      .map((it) => ({ kind: ["organization", "role", "bullet"].includes(it.kind) ? it.kind : "bullet", text: it.kind === "bullet" || !it.kind ? noBullet(clean(it.text)) : clean(it.text), location: clean(it.location), dates: clean(it.dates) }))
      .filter((it) => it.text),
  })).filter((s) => s.title && s.items.length)
    .sort((a, b) => (SECTION_ORDER.indexOf(a.title.toLowerCase()) + 1 || 9) - (SECTION_ORDER.indexOf(b.title.toLowerCase()) + 1 || 9));
}

export async function buildResumePdf({ name, contact, role, sections }) {
  const groups = normalize(sections);
  if (!groups.length) throw Object.assign(new Error("There are no approved lines to put in the PDF yet."), { httpStatus: 422, code: "no_lines" });

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${clean(name) || "Resume"} - ${clean(role?.company)} ${clean(role?.title)}`.trim());
  doc.setCreator("Landed prototype");
  const F = {
    reg: await doc.embedFont(fontFile("400-normal"), { subset: true }),
    bold: await doc.embedFont(fontFile("700-normal"), { subset: true }),
    ital: await doc.embedFont(fontFile("400-italic"), { subset: true }),
  };
  const W = 612, H = 792, M = 36, maxW = W - 2 * M, ink = rgb(0, 0, 0);

  const wrap = (text, font, size, width) => {
    const out = []; let cur = "";
    for (const word of text.split(" ")) {
      const next = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !cur) cur = next; else { out.push(cur); cur = word; }
    }
    if (cur) out.push(cur);
    return out;
  };

  // Lays the resume out at scale k. With draw=false it only measures, so we can pick the largest k that fits one page.
  function layout(k, draw) {
    const sz = 11 * k, lh = 13.4 * k, bulletX = M + 4 * k, textX = M + 20 * k;
    let pageNo = 0, page = draw ? doc.addPage([W, H]) : null, y = H - M;
    const newPage = () => { pageNo++; if (draw) page = doc.addPage([W, H]); y = H - M; };
    const need = (h) => { if (y - h < M) newPage(); };
    const text = (s, x, yy, font, size, opts = {}) => { if (draw) page.drawText(s, { x, y: yy, size, font, color: ink }); if (draw && opts.underline) page.drawLine({ start: { x, y: yy - 1.6 * k }, end: { x: x + font.widthOfTextAtSize(s, size), y: yy - 1.6 * k }, thickness: 0.6 * k, color: ink }); };
    const centered = (s, font, size) => { for (const row of wrap(s, font, size, maxW)) { text(row, (W - font.widthOfTextAtSize(row, size)) / 2, y - size, font, size); y -= size * 1.25; } };
    // A line with text on the left and a short text on the right (organization + location, role + dates).
    const pair = (left, right, lFont, rFont, underline) => {
      const rw = right ? rFont.widthOfTextAtSize(right, sz) : 0;
      const rows = wrap(left, lFont, sz, maxW - (rw ? rw + 14 * k : 0));
      need(rows.length * lh);
      rows.forEach((row, i) => { text(row, M, y - sz, lFont, sz, { underline }); if (i === 0 && right) text(right, W - M - rw, y - sz, rFont, sz); y -= lh; });
    };

    // Header
    centered(clean(name).toUpperCase() || "RESUME", F.bold, 14.5 * k);
    if (clean(contact)) centered(clean(contact), F.reg, sz);
    y -= 8 * k;

    groups.forEach((g, gi) => {
      if (gi) y -= 9 * k;
      need(lh * 3); // never leave a heading alone at the bottom of a page
      text(g.title, M, y - sz, F.bold, sz);
      y -= sz + 3 * k;
      if (draw) page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: ink });
      y -= 6 * k;
      const isExp = g.title === "EXPERIENCE";
      g.items.forEach((it, i) => {
        if (it.kind === "organization") {
          if (i) y -= 8 * k;
          pair(it.text.toUpperCase(), it.location, F.bold, F.reg, false);
        } else if (it.kind === "role") {
          const prev = g.items[i - 1];
          if (prev && prev.kind === "bullet") y -= 6 * k; // a second role at the same employer
          pair(it.text, it.dates, F.ital, F.ital, isExp);
        } else {
          const rows = wrap(it.text, F.reg, sz, W - M - textX);
          need(rows.length * lh);
          rows.forEach((row, ri) => { if (ri === 0) text("•", bulletX, y - sz, F.reg, sz); text(row, textX, y - sz, F.reg, sz); y -= lh; });
        }
      });
    });
    return pageNo + 1;
  }

  let scale = 1;
  for (const k of [1, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82]) { scale = k; if (layout(k, false) === 1) break; }
  const pages = layout(scale, true);
  const bytes = await doc.save();
  writeLog({ type: "resume_pdf_created", role: role ? `${role.company}: ${role.title}` : null, ai_request_id: role?.ai_request_id ?? null, sections: groups.length,
    lines: groups.reduce((n, g) => n + g.items.length, 0), pages, font_scale: scale, size_kb: Math.round(bytes.length / 1024) });
  return { pdf: Buffer.from(bytes), pages, scale };
}
