'use strict';

/**
 * HL7 v2.5.1 字段 → MySQL 数据表映射
 * ADT^A01/A04/A08 → patients
 * ORM^O01         → prescriptions
 * ORU^R01         → treatment_records（只读，生成上报消息）
 */

const GENDER_IN = { M: '男', F: '女', O: '未知', U: '未知' };
const GENDER_OUT = { '男': 'M', '女': 'F' };

const p2 = n => String(n).padStart(2, '0');

/** YYYYMMDD → YYYY-MM-DD */
function date8To10(v) {
  const s = String(v || '').replace(/[^0-9]/g, '');
  return s.length >= 8 ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) : '';
}

/** Date → YYYYMMDDHHmmss */
function stamp(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) +
    p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
}

/** 患者新增/更新（ADT） */
async function upsertPatient(pool, p) {
  const sql = `INSERT INTO patients (id, name, gender, birth, contact, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, 'HL7_ADT', NOW())
    ON DUPLICATE KEY UPDATE
      name       = IF(VALUES(name) = '', name, VALUES(name)),
      gender     = IF(VALUES(gender) = '', gender, VALUES(gender)),
      birth      = IF(VALUES(birth) = '', birth, VALUES(birth)),
      contact    = IF(VALUES(contact) = '', contact, VALUES(contact)),
      updated_at = NOW(),
      is_deleted = 0`;
  await pool.query(sql, [
    p.id,
    p.name || p.id,
    GENDER_IN[p.gender] || '',
    p.birth || '',
    p.contact || ''
  ]);
}

/** 医嘱下发（ORM^O01）：同一患者只保留一条有效处方 */
async function saveOrder(pool, o) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      'UPDATE prescriptions SET active = 0, replaced_at = NOW() WHERE patient_id = ? AND active = 1',
      [o.patientId]
    );
    await conn.query(
      `INSERT INTO prescriptions
         (id, patient_id, doctor_name, name, max_current, session_min, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, NOW())
       ON DUPLICATE KEY UPDATE
         patient_id  = VALUES(patient_id),
         doctor_name = VALUES(doctor_name),
         name        = VALUES(name),
         max_current = VALUES(max_current),
         session_min = VALUES(session_min),
         active      = 1,
         replaced_at = NULL`,
      [o.id, o.patientId, o.doctorName || '', o.name || 'HIS 医嘱', o.maxCurrent ?? null, o.sessionMin ?? null]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** 医嘱取消（ORC-5 = CA） */
async function cancelOrder(pool, ids) {
  const list = ids.filter(Boolean);
  if (!list.length) throw new Error('取消医嘱缺少医嘱号');
  await pool.query(
    'UPDATE prescriptions SET active = 0, replaced_at = NOW() WHERE id IN (?)',
    [list]
  );
}

/** 生成 ORU^R01：取该患者最近一条治疗记录回传 HIS */
async function buildOru(pool, { patientId, orderId, peerApp = 'HIS', peerFacility = 'HOSPITAL', controlId }) {
  const [pats] = await pool.query('SELECT * FROM patients WHERE id = ?', [patientId]);
  const patient = pats[0];
  if (!patient) throw new Error('患者不存在：' + patientId);

  const [recs] = await pool.query(
    `SELECT * FROM treatment_records
      WHERE patient_id = ?
      ORDER BY COALESCE(end_time, start_time) DESC, id DESC
      LIMIT 1`,
    [patientId]
  );
  const rec = recs[0];
  if (!rec) throw new Error('该患者暂无治疗记录，无法生成 ORU');

  const sep = '|';
  const birth = String(patient.birth || '').replace(/-/g, '');
  const gender = GENDER_OUT[patient.gender] || 'U';
  const reportTime = stamp(rec.end_time || rec.start_time || new Date());

  const msh = [
    'MSH', '^~\\&', 'GES100', 'GES100', peerApp, peerFacility,
    stamp(new Date()), '', 'ORU^R01', controlId || ('ORU' + Date.now()), 'P', '2.5.1'
  ].join(sep);

  const pid = ['PID', '1', '', patient.id + '^^^HOSPITAL^MR', '', patient.name || '',
    '', birth, gender].join(sep);

  const obr = ['OBR', '1', orderId || '', orderId || '', 'GES1000^胃电刺激治疗^L',
    '', '', reportTime].join(sep);

  const obx = [];
  const push = (code, name, value, unit, unitName) => {
    if (value === null || value === undefined || value === '') return;
    obx.push(['OBX', String(obx.length + 1), 'NM', code + '^' + name + '^L', '',
      String(value), unit + '^' + unitName + '^UCUM', '', '', '', 'F'].join(sep));
  };

  const minutes = rec.actual_sec ? (Number(rec.actual_sec) / 60).toFixed(1) : null;
  push('GES001', '治疗时长', minutes, 'min', 'minute');
  push('GES002', '阻抗通道1', rec.z_avg1, 'Ohm', 'ohm');
  push('GES003', '阻抗通道2', rec.z_avg2, 'Ohm', 'ohm');
  push('GES004', '输出峰值强度', rec.intensity_peak, 'mA', 'milliampere');

  return [msh, pid, obr, ...obx].join('\r') + '\r';
}

module.exports = { upsertPatient, saveOrder, cancelOrder, buildOru, date8To10, stamp, GENDER_IN, GENDER_OUT };
