import { buildResumePdf } from "../backend/pdf.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const { pdf, pages } = await buildResumePdf(body);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("X-Resume-Pages", String(pages));
    res.status(200).send(pdf);
  } catch (err) {
    res.status(err.httpStatus || 500).json({ error: err.message, code: err.code || null });
  }
}
