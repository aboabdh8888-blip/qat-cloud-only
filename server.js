const express = require("express");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json({ limit: "50mb" }));

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const API_KEY = process.env.QAT_API_KEY || "";

function auth(req, res, next) {
  const key = req.headers["x-api-key"] || req.query.key;
  if (!API_KEY || key !== API_KEY) return res.status(401).json({ error: "unauthorized" });
  next();
}

app.get("/health", (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

// الصفحة الرئيسية: نخدم واجهة النظام من نفس السيرفر (رابط واحد فقط، بدون GitHub Pages)
app.get("/", (req, res) => {
  const f = path.join(__dirname, "index.html");
  if (fs.existsSync(f)) return res.sendFile(f);
  return res.status(404).send("index.html غير موجود داخل الحاوية - تأكد أن Dockerfile ينسخ كل الملفات (COPY . .) وأن index.html مرفوع في المستودع");
});

app.get("/api/state", auth, async (req, res) => {
  const system_id = req.query.system_id || req.headers["x-system-id"];
  if (!system_id) return res.status(400).json({ error: "missing system_id" });
  try {
    const r = await pool.query("SELECT data, version FROM qat_state WHERE system_id=$1", [system_id]);
    if (r.rows.length === 0) return res.json({ found: false, data: null, version: 0 });
    return res.json({ found: true, data: r.rows[0].data, version: Number(r.rows[0].version) });
  } catch (e) { console.error(e); return res.status(500).json({ error: e.message }); }
});

app.post("/api/state", auth, async (req, res) => {
  const system_id = req.body.system_id || req.headers['x-system-id'] || req.query.system_id;
  const { data } = req.body;
  if (!system_id || data === undefined) return res.status(400).json({ error: "missing system_id/data" });
  try {
    const r = await pool.query("SELECT version FROM qat_state WHERE system_id=$1", [system_id]);
    if (r.rows.length === 0) {
      await pool.query("INSERT INTO qat_state(system_id, data, version) VALUES($1,$2,1)", [system_id, data]);
      await pool.query("INSERT INTO qat_state_history(system_id, data, version) VALUES($1,$2,1)", [system_id, data]);
      return res.json({ ok: true, version: 1 });
    }
    const nv = Number(r.rows[0].version) + 1; // BIGINT يرجع نصاً من pg — نحوّله رقماً قبل الجمع
    await pool.query("UPDATE qat_state SET data=$2, version=$3, updated_at=now() WHERE system_id=$1", [system_id, data, nv]);
    await pool.query("INSERT INTO qat_state_history(system_id, data, version) VALUES($1,$2,$3)", [system_id, data, nv]);
    return res.json({ ok: true, version: nv });
  } catch (e) { console.error(e); return res.status(500).json({ error: e.message }); }
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => console.log("QAT cloud-only server on " + PORT));
