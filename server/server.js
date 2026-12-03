/**
 * GES-100 本地后端：静态页面 + 患者/处方/治疗记录/审计 REST API
 * 数据库：MySQL 8.0（127.0.0.1:3307 / ges100）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const cfg = require('./config');

const ROOT = path.resolve(__dirname, '..');
const pool = mysql.createPool({
  ...cfg.db,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: 'utf8mb4',
  dateStrings: true
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.zip': 'application/zip'
};

function sendJSON(res, code, data) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 4 * 1024 * 1024) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

const mapPatient = r => ({
  id: r.id,
  name: r.name,
  gender: r.gender || '',
  birth: r.birth || '',
  diagnosis: r.diagnosis || '',
  contact: r.contact || '',
  createdAt: r.created_at,
  createdBy: r.created_by || '',
  updatedAt: r.updated_at || null,
  deleted: !!r.is_deleted
});

const mapRx = r => ({
  id: r.id,
  patientId: r.patient_id,
  doctorName: r.doctor_name || '',
  name: r.name,
  df: r.df,
  tensFreq: r.tens_freq,
  pw: r.pw,
  phase: r.phase,
  maxCurrent: r.max_current === null ? null : Number(r.max_current),
  sessionMin: r.session_min,
  ceiling: r.ceiling === null ? null : Number(r.ceiling),
  active: !!r.active,
  createdAt: r.created_at,
  replacedAt: r.replaced_at || null
});

const mapTreatment = r => ({
  id: r.id,
  logId: r.log_id,
  patientId: r.patient_id || '',
  patientName: r.patient_name || '',
  rxId: r.rx_id || '',
  operatorRole: r.operator_role || '',
  operatorName: r.operator_name || '',
  start: r.start_time,
  end: r.end_time,
  plannedSec: r.planned_sec,
  actualSec: r.actual_sec,
  intensityPeak: r.intensity_peak === null ? null : Number(r.intensity_peak),
  zAvg1: r.z_avg1 === null ? null : Number(r.z_avg1),
  zAvg2: r.z_avg2 === null ? null : Number(r.z_avg2),
  status: r.status || '',
  params: r.params || null,
  events: r.events || null,
  createdAt: r.created_at
});

const mapAudit = r => ({
  id: r.id,
  time: r.created_at,
  actor: r.actor || '',
  action: r.action || '',
  target: r.target || '',
  old: r.old_value || '',
  new: r.new_value || ''
});

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method;
  let m;

  if (p === '/api/health') {
    const [rows] = await pool.query('SELECT 1 AS ok');
    return sendJSON(res, 200, { ok: rows[0].ok === 1, db: 'up' });
  }

  /* ---------- 患者 ---------- */
  if (p === '/api/patients' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    const all = url.searchParams.get('all') === '1';
    let sql = 'SELECT * FROM patients' + (all ? '' : ' WHERE is_deleted = 0');
    const args = [];
    if (q) {
      sql += (all ? ' WHERE ' : ' AND ') + '(id LIKE ? OR name LIKE ?)';
      args.push('%' + q + '%', '%' + q + '%');
    }
    sql += ' ORDER BY id ASC';
    const [rows] = await pool.query(sql, args);
    return sendJSON(res, 200, rows.map(mapPatient));
  }

  if (p === '/api/patients' && method === 'POST') {
    const b = await readBody(req);
    const id = (b.id || '').trim();
    const name = (b.name || '').trim();
    if (!id || !name) return sendJSON(res, 400, { error: '患者 ID 和姓名不能为空' });
    try {
      await pool.query(
        'INSERT INTO patients (id,name,gender,birth,diagnosis,contact,created_at,created_by) VALUES (?,?,?,?,?,?,NOW(),?)',
        [id, name, b.gender || '', b.birth || '', b.diagnosis || '', b.contact || '', b.createdBy || '系统']
      );
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return sendJSON(res, 409, { error: '患者 ID 已存在' });
      throw e;
    }
    const [rows] = await pool.query('SELECT * FROM patients WHERE id = ?', [id]);
    return sendJSON(res, 201, mapPatient(rows[0]));
  }

  if ((m = p.match(/^\/api\/patients\/([^/]+)$/))) {
    const id = decodeURIComponent(m[1]);
    if (method === 'GET') {
      const [rows] = await pool.query('SELECT * FROM patients WHERE id = ?', [id]);
      if (!rows.length) return sendJSON(res, 404, { error: '患者不存在' });
      return sendJSON(res, 200, mapPatient(rows[0]));
    }
    if (method === 'PUT') {
      const b = await readBody(req);
      const sets = [];
      const args = [];
      const cols = { name: 'name', gender: 'gender', birth: 'birth', diagnosis: 'diagnosis', contact: 'contact' };
      for (const k of Object.keys(cols)) {
        if (b[k] !== undefined) { sets.push(cols[k] + ' = ?'); args.push(b[k]); }
      }
      if (!sets.length) return sendJSON(res, 400, { error: '没有可更新的字段' });
      sets.push('updated_at = NOW()');
      args.push(id);
      const [r] = await pool.query('UPDATE patients SET ' + sets.join(', ') + ' WHERE id = ?', args);
      if (!r.affectedRows) return sendJSON(res, 404, { error: '患者不存在' });
      const [rows] = await pool.query('SELECT * FROM patients WHERE id = ?', [id]);
      return sendJSON(res, 200, mapPatient(rows[0]));
    }
    if (method === 'DELETE') {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [r] = await conn.query('UPDATE patients SET is_deleted = 1, updated_at = NOW() WHERE id = ?', [id]);
        if (!r.affectedRows) { await conn.rollback(); return sendJSON(res, 404, { error: '患者不存在' }); }
        await conn.query('UPDATE prescriptions SET active = 0, replaced_at = NOW() WHERE patient_id = ? AND active = 1', [id]);
        await conn.commit();
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
      return sendJSON(res, 200, { ok: true });
    }
  }

  /* ---------- 处方 ---------- */
  if (p === '/api/prescriptions' && method === 'GET') {
    const pid = url.searchParams.get('patientId');
    let sql = 'SELECT * FROM prescriptions';
    const args = [];
    if (pid) { sql += ' WHERE patient_id = ?'; args.push(pid); }
    sql += ' ORDER BY created_at DESC, id DESC';
    const [rows] = await pool.query(sql, args);
    return sendJSON(res, 200, rows.map(mapRx));
  }

  if (p === '/api/prescriptions' && method === 'POST') {
    const b = await readBody(req);
    if (!b.patientId || !b.name) return sendJSON(res, 400, { error: '患者 ID 和处方名称不能为空' });
    const id = (b.id || 'RX' + Date.now()).trim();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('UPDATE prescriptions SET active = 0, replaced_at = NOW() WHERE patient_id = ? AND active = 1', [b.patientId]);
      await conn.query(
        `INSERT INTO prescriptions
         (id,patient_id,doctor_name,name,df,tens_freq,pw,phase,max_current,session_min,ceiling,active,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,1,NOW())`,
        [id, b.patientId, b.doctorName || '', b.name, b.df ?? null, b.tensFreq ?? null, b.pw ?? null,
         b.phase ?? null, b.maxCurrent ?? null, b.sessionMin ?? null, b.ceiling ?? null]
      );
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      if (e.code === 'ER_DUP_ENTRY') return sendJSON(res, 409, { error: '处方 ID 已存在' });
      if (e.code === 'ER_NO_REFERENCED_ROW_2') return sendJSON(res, 400, { error: '患者不存在' });
      throw e;
    } finally {
      conn.release();
    }
    const [rows] = await pool.query('SELECT * FROM prescriptions WHERE id = ?', [id]);
    return sendJSON(res, 201, mapRx(rows[0]));
  }

  if ((m = p.match(/^\/api\/prescriptions\/([^/]+)$/))) {
    const id = decodeURIComponent(m[1]);
    if (method === 'PUT') {
      const b = await readBody(req);
      const sets = [];
      const args = [];
      const cols = { name: 'name', df: 'df', tensFreq: 'tens_freq', pw: 'pw', phase: 'phase',
        maxCurrent: 'max_current', sessionMin: 'session_min', ceiling: 'ceiling', active: 'active' };
      for (const k of Object.keys(cols)) {
        if (b[k] !== undefined) { sets.push(cols[k] + ' = ?'); args.push(typeof b[k] === 'boolean' ? (b[k] ? 1 : 0) : b[k]); }
      }
      if (!sets.length) return sendJSON(res, 400, { error: '没有可更新的字段' });
      args.push(id);
      const [r] = await pool.query('UPDATE prescriptions SET ' + sets.join(', ') + ' WHERE id = ?', args);
      if (!r.affectedRows) return sendJSON(res, 404, { error: '处方不存在' });
      const [rows] = await pool.query('SELECT * FROM prescriptions WHERE id = ?', [id]);
      return sendJSON(res, 200, mapRx(rows[0]));
    }
    if (method === 'DELETE') {
      const [r] = await pool.query('UPDATE prescriptions SET active = 0, replaced_at = NOW() WHERE id = ?', [id]);
      if (!r.affectedRows) return sendJSON(res, 404, { error: '处方不存在' });
      return sendJSON(res, 200, { ok: true });
    }
  }

  /* ---------- 治疗记录 ---------- */
  if (p === '/api/treatments' && method === 'GET') {
    const pid = url.searchParams.get('patientId');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '200', 10) || 200, 1000);
    let sql = 'SELECT * FROM treatment_records WHERE 1=1';
    const args = [];
    if (pid) { sql += ' AND patient_id = ?'; args.push(pid); }
    if (from) { sql += ' AND start_time >= ?'; args.push(from); }
    if (to) { sql += ' AND start_time <= ?'; args.push(to); }
    sql += ' ORDER BY start_time DESC, id DESC LIMIT ?';
    args.push(limit);
    const [rows] = await pool.query(sql, args);
    return sendJSON(res, 200, rows.map(mapTreatment));
  }

  if (p === '/api/treatments' && method === 'POST') {
    const b = await readBody(req);
    if (!b.patientId) return sendJSON(res, 400, { error: '治疗记录必须绑定患者 ID' });
    const logId = b.id ? Number(b.id) : null;
    const [r] = await pool.query(
      `INSERT INTO treatment_records
       (log_id,patient_id,patient_name,rx_id,operator_role,operator_name,start_time,end_time,
        planned_sec,actual_sec,intensity_peak,z_avg1,z_avg2,status,params,events)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status), end_time = VALUES(end_time), actual_sec = VALUES(actual_sec),
         intensity_peak = VALUES(intensity_peak), z_avg1 = VALUES(z_avg1), z_avg2 = VALUES(z_avg2),
         events = VALUES(events)`,
      [logId, b.patientId, b.patientName || '', b.rxId || '', b.operatorRole || '', b.operatorName || '',
       b.start || null, b.end || null, b.plannedSec ?? null, b.actualSec ?? null,
       b.intensityPeak ?? null, b.zAvg1 ?? null, b.zAvg2 ?? null, b.status || '',
       JSON.stringify(b.params || {}), JSON.stringify(b.events || [])]
    );
    const [rows] = await pool.query('SELECT * FROM treatment_records WHERE id = ?', [r.insertId]);
    return sendJSON(res, 201, mapTreatment(rows[0]));
  }

  if ((m = p.match(/^\/api\/treatments\/(\d+)$/))) {
    const id = Number(m[1]);
    if (method === 'GET') {
      const [rows] = await pool.query('SELECT * FROM treatment_records WHERE id = ?', [id]);
      if (!rows.length) return sendJSON(res, 404, { error: '记录不存在' });
      return sendJSON(res, 200, mapTreatment(rows[0]));
    }
    if (method === 'PUT') {
      const b = await readBody(req);
      const sets = [];
      const args = [];
      const cols = { status: 'status', actualSec: 'actual_sec', intensityPeak: 'intensity_peak',
        start: 'start_time', end: 'end_time', rxId: 'rx_id', operatorName: 'operator_name' };
      for (const k of Object.keys(cols)) {
        if (b[k] !== undefined) { sets.push(cols[k] + ' = ?'); args.push(b[k]); }
      }
      if (!sets.length) return sendJSON(res, 400, { error: '没有可更新的字段' });
      args.push(id);
      const [r] = await pool.query('UPDATE treatment_records SET ' + sets.join(', ') + ' WHERE id = ?', args);
      if (!r.affectedRows) return sendJSON(res, 404, { error: '记录不存在' });
      const [rows] = await pool.query('SELECT * FROM treatment_records WHERE id = ?', [id]);
      return sendJSON(res, 200, mapTreatment(rows[0]));
    }
    if (method === 'DELETE') {
      const [r] = await pool.query('DELETE FROM treatment_records WHERE id = ?', [id]);
      if (!r.affectedRows) return sendJSON(res, 404, { error: '记录不存在' });
      return sendJSON(res, 200, { ok: true });
    }
  }

  /* ---------- 审计 ---------- */
  if (p === '/api/audit' && method === 'GET') {
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1000);
    const [rows] = await pool.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?', [limit]);
    return sendJSON(res, 200, rows.map(mapAudit));
  }

  if (p === '/api/audit' && method === 'POST') {
    const b = await readBody(req);
    const [r] = await pool.query(
      'INSERT INTO audit_logs (actor,action,target,old_value,new_value,created_at) VALUES (?,?,?,?,?,?)',
      [b.actor || '', b.action || '', b.target || '', b.old ?? '', b.new ?? '', b.time || new Date()]
    );
    return sendJSON(res, 201, { ok: true, id: r.insertId });
  }

  return sendJSON(res, 404, { error: '接口不存在' });
}

function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const full = path.resolve(ROOT, '.' + pathname);
  if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end('403 Forbidden'); }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const mime = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || '127.0.0.1'));
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }
  if (url.pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, url);
    } catch (e) {
      console.error('[API]', req.method, url.pathname, e.message);
      if (!res.headersSent) sendJSON(res, 500, { error: e.message || '服务器内部错误' });
    }
    return;
  }
  serveStatic(req, res, url);
});

server.listen(cfg.port, '0.0.0.0', () => {
  console.log('GES-100 服务已启动： http://127.0.0.1:' + cfg.port + '/');
  console.log('数据库： ' + cfg.db.host + ':' + cfg.db.port + ' / ' + cfg.db.database);
});
