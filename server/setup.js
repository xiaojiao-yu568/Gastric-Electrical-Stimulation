/**
 * 一次性初始化脚本：
 * 1) 建库建表（schema.sql）
 * 2) 创建应用账号 ges_app
 * 3) 生成 100 名模拟患者 + 处方 + 治疗记录 + 审计日志
 * 4) 导出患者信息汇总表（CSV，可被 Excel / WPS 直接打开）
 *
 * 运行：node setup.js
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const cfg = require('./config');

const ROOT = path.resolve(__dirname, '..');

/* ---------------- 工具 ---------------- */
let seed = 20261117;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function pad(n, w = 2) { return String(n).padStart(w, '0'); }
function fmt(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
function fmtDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
const NOW = new Date();

/* ---------------- 模拟数据字典 ---------------- */
const SURNAMES = ['张', '王', '李', '赵', '刘', '陈', '杨', '黄', '周', '吴', '徐', '孙', '马', '朱', '胡', '郭',
  '何', '高', '林', '罗', '郑', '梁', '谢', '宋', '唐', '许', '韩', '冯', '邓', '曹', '彭', '曾',
  '田', '董', '袁', '潘', '于', '蒋', '蔡', '余', '杜', '叶', '程', '苏', '魏', '吕', '丁', '任'];
const GIVEN = ['伟', '芳', '娜', '敏', '静', '丽', '强', '磊', '军', '洋', '勇', '艳', '杰', '娟', '涛', '明',
  '超', '秀英', '霞', '平', '刚', '桂英', '建华', '文', '辉', '红', '玉兰', '俊', '海燕', '晨',
  '子涵', '欣怡', '浩然', '雨桐', '思远', '嘉怡', '宇轩', '雅琴', '国强', '淑珍'];
const DIAGNOSES = ['糖尿病性胃轻瘫', '特发性胃轻瘫', '术后胃轻瘫', '功能性消化不良',
  '慢性胃炎伴胃动力障碍', '胃食管反流病', '帕金森病伴胃排空延迟', '硬皮病相关胃肠动力障碍'];
const DOCTORS = ['王医生', '李医生', '陈医生', '刘医生', '张医生'];
const NURSES = ['刘护士', '张护士', '赵护士', '周护士', '孙护士'];
const RX_TEMPLATES = [
  { name: '标准胃起搏方案（餐前模式）', df: 40, tensFreq: 100, pw: 250, phase: 0, maxCurrent: 15, sessionMin: 30, ceiling: 15 },
  { name: '夜间胃起搏方案', df: 10, tensFreq: 80, pw: 300, phase: 0, maxCurrent: 12, sessionMin: 60, ceiling: 12 },
  { name: '强化起搏方案', df: 55, tensFreq: 120, pw: 300, phase: 15, maxCurrent: 22, sessionMin: 45, ceiling: 22 },
  { name: '低强度个体化方案', df: 25, tensFreq: 90, pw: 200, phase: 0, maxCurrent: 9, sessionMin: 30, ceiling: 9 }
];

/* ---------------- 生成患者 ---------------- */
function buildPatients() {
  const list = [];
  const used = new Set();
  for (let i = 1; i <= 100; i++) {
    const id = 'P' + pad(i, 3);
    let name, guard = 0;
    do {
      name = pick(SURNAMES) + pick(GIVEN);
      guard++;
    } while (used.has(name) && guard < 100);
    used.add(name);
    if (i === 1) name = '张三';

    const y = 1945 + Math.floor(rnd() * 56);
    const m = 1 + Math.floor(rnd() * 12);
    const d = 1 + Math.floor(rnd() * 28);
    const created = new Date(2024, Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 27),
      8 + Math.floor(rnd() * 9), Math.floor(rnd() * 60), Math.floor(rnd() * 60));
    const createdBy = pick(DOCTORS);
    list.push({
      id, name,
      gender: i === 1 ? '男' : (rnd() < 0.52 ? '男' : '女'),
      birth: i === 1 ? '1968-03-12' : (y + '-' + pad(m) + '-' + pad(d)),
      diagnosis: i === 1 ? '糖尿病性胃轻瘫' : pick(DIAGNOSES),
      contact: '138****' + pad(Math.floor(rnd() * 10000), 4),
      createdAt: fmt(created),
      createdBy,
      createdDate: created
    });
  }
  return list;
}

/* ---------------- 生成处方 ---------------- */
function buildPrescriptions(patients) {
  const rx = [];
  patients.forEach((p, idx) => {
    const tpl = RX_TEMPLATES[idx % RX_TEMPLATES.length];
    const doc = pick(DOCTORS);
    const created = new Date(p.createdDate.getTime() + (1 + rnd() * 20) * 86400000);
    const two = idx % 7 === 0 && idx !== 0; // 部分患者有历史处方
    if (two) {
      const first = {
        id: 'RX' + p.id + 'A', patientId: p.id, doctorName: doc, name: tpl.name + '·初版',
        df: tpl.df, tensFreq: tpl.tensFreq, pw: tpl.pw, phase: tpl.phase,
        maxCurrent: tpl.maxCurrent, sessionMin: tpl.sessionMin, ceiling: tpl.ceiling,
        active: 0, createdAt: fmt(created), replacedAt: fmt(new Date(created.getTime() + (20 + rnd() * 30) * 86400000))
      };
      const second = {
        ...first, id: 'RX' + p.id + 'B', name: tpl.name, active: 1,
        createdAt: first.replacedAt, replacedAt: null,
        ceiling: Number((tpl.ceiling + 1).toFixed(1)), maxCurrent: Number((tpl.maxCurrent + 1).toFixed(1))
      };
      rx.push(first, second);
    } else {
      rx.push({
        id: 'RX' + p.id, patientId: p.id, doctorName: doc, name: tpl.name,
        df: tpl.df, tensFreq: tpl.tensFreq, pw: tpl.pw, phase: tpl.phase,
        maxCurrent: tpl.maxCurrent, sessionMin: tpl.sessionMin, ceiling: tpl.ceiling,
        active: 1, createdAt: fmt(created), replacedAt: null
      });
    }
  });
  return rx;
}

/* ---------------- 生成治疗记录 ---------------- */
function buildTreatments(patients, prescriptions) {
  const rows = [];
  let logId = 1700000000000;
  patients.forEach((p, idx) => {
    const rxList = prescriptions.filter(r => r.patientId === p.id);
    const rx = rxList.find(r => r.active) || rxList[0];
    const n = idx % 13 === 5 ? 0 : 1 + Math.floor(rnd() * 8);
    for (let k = 0; k < n; k++) {
      const span = NOW.getTime() - p.createdDate.getTime();
      const start = new Date(p.createdDate.getTime() + rnd() * span * 0.95);
      start.setHours(8 + Math.floor(rnd() * 12), Math.floor(rnd() * 60), 0, 0);
      if (start.getTime() > NOW.getTime()) continue;
      const planned = rx.sessionMin * 60;
      const done = rnd() > 0.16;
      const actual = done ? planned : Math.floor(planned * (0.25 + rnd() * 0.6));
      const end = new Date(start.getTime() + actual * 1000);
      const peak = Number((6 + rnd() * (rx.ceiling - 6)).toFixed(1));
      rows.push({
        logId: logId++,
        patientId: p.id,
        patientName: p.name,
        rxId: rx.id,
        operatorRole: rnd() < 0.6 ? '护士' : '医生',
        operatorName: rnd() < 0.6 ? pick(NURSES) : pick(DOCTORS),
        start: fmt(start),
        end: fmt(end),
        plannedSec: planned,
        actualSec: actual,
        intensityPeak: peak,
        zAvg1: Number((range(6, 15)).toFixed(1)),
        zAvg2: Number((range(6, 15)).toFixed(1)),
        status: done ? '完成' : '中断',
        params: JSON.stringify({ mode: 'IFE', df: rx.df, tensFreq: rx.tensFreq, pw: rx.pw, phase: rx.phase, group: rx.name }),
        events: JSON.stringify(done
          ? ['开始治疗（' + rx.name + '）', '强度调整 → ' + peak.toFixed(1) + ' mA', '达到处方时长，治疗完成']
          : ['开始治疗（' + rx.name + '）', '强度调整 → ' + peak.toFixed(1) + ' mA', '手动停止（中断）'])
      });
    }
  });
  function range(a, b) { return a + rnd() * (b - a); }
  return rows;
}

/* ---------------- 主流程 ---------------- */
(async () => {
  const root = await mysql.createConnection({
    host: cfg.db.host, port: cfg.db.port, user: 'root', password: '', multipleStatements: true
  });

  console.log('1/5 建库建表…');
  await root.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

  console.log('2/5 创建应用账号…');
  const userSql = [
    `CREATE USER IF NOT EXISTS '${cfg.db.user}'@'localhost' IDENTIFIED WITH mysql_native_password BY '${cfg.db.password}'`,
    `ALTER USER '${cfg.db.user}'@'localhost' IDENTIFIED WITH mysql_native_password BY '${cfg.db.password}'`,
    `CREATE USER IF NOT EXISTS '${cfg.db.user}'@'127.0.0.1' IDENTIFIED WITH mysql_native_password BY '${cfg.db.password}'`,
    `ALTER USER '${cfg.db.user}'@'127.0.0.1' IDENTIFIED WITH mysql_native_password BY '${cfg.db.password}'`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ges100.* TO '${cfg.db.user}'@'localhost'`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ges100.* TO '${cfg.db.user}'@'127.0.0.1'`,
    'FLUSH PRIVILEGES'
  ];
  for (const s of userSql) await root.query(s);

  console.log('3/5 清空旧数据…');
  await root.query('SET FOREIGN_KEY_CHECKS=0');
  await root.query('TRUNCATE TABLE ges100.treatment_records');
  await root.query('TRUNCATE TABLE ges100.prescriptions');
  await root.query('TRUNCATE TABLE ges100.patients');
  await root.query('TRUNCATE TABLE ges100.audit_logs');
  await root.query('SET FOREIGN_KEY_CHECKS=1');

  console.log('4/5 生成模拟数据…');
  const patients = buildPatients();
  const prescriptions = buildPrescriptions(patients);
  const treatments = buildTreatments(patients, prescriptions);

  const db = await mysql.createConnection({
    host: cfg.db.host, port: cfg.db.port, user: cfg.db.user, password: cfg.db.password,
    database: cfg.db.database, multipleStatements: false, dateStrings: true
  });

  const pVals = patients.map(p => [p.id, p.name, p.gender, p.birth, p.diagnosis, p.contact, p.createdAt, p.createdBy]);
  await db.query(
    'INSERT INTO patients (id,name,gender,birth,diagnosis,contact,created_at,created_by) VALUES ?',
    [pVals]
  );

  const rVals = prescriptions.map(r => [r.id, r.patientId, r.doctorName, r.name, r.df, r.tensFreq, r.pw,
    r.phase, r.maxCurrent, r.sessionMin, r.ceiling, r.active, r.createdAt, r.replacedAt]);
  await db.query(
    `INSERT INTO prescriptions
     (id,patient_id,doctor_name,name,df,tens_freq,pw,phase,max_current,session_min,ceiling,active,created_at,replaced_at)
     VALUES ?`, [rVals]
  );

  for (let i = 0; i < treatments.length; i += 200) {
    const chunk = treatments.slice(i, i + 200);
    const tVals = chunk.map(t => [t.logId, t.patientId, t.patientName, t.rxId, t.operatorRole, t.operatorName,
      t.start, t.end, t.plannedSec, t.actualSec, t.intensityPeak, t.zAvg1, t.zAvg2, t.status, t.params, t.events]);
    await db.query(
      `INSERT INTO treatment_records
       (log_id,patient_id,patient_name,rx_id,operator_role,operator_name,start_time,end_time,
        planned_sec,actual_sec,intensity_peak,z_avg1,z_avg2,status,params,events) VALUES ?`, [tVals]
    );
  }

  const aVals = [];
  patients.forEach((p, i) => {
    aVals.push([p.createdBy, '患者建档', '患者 ' + p.id, '', p.name + ' · ' + p.diagnosis, p.createdAt]);
    if (i % 3 === 0) aVals.push([p.createdBy, '处方下发', '患者 ' + p.id + ' ' + p.name, '', '已下发有效处方', p.createdAt]);
  });
  for (let i = 0; i < aVals.length; i += 200) {
    await db.query('INSERT INTO audit_logs (actor,action,target,old_value,new_value,created_at) VALUES ?',
      [aVals.slice(i, i + 200)]);
  }

  console.log('5/5 导出患者信息汇总表…');
  const [rows] = await db.query(`
    SELECT p.id, p.name, p.gender, p.birth, p.diagnosis, p.contact, p.created_at, p.created_by,
           r.name AS rx_name, r.ceiling, r.session_min,
           (SELECT COUNT(*) FROM treatment_records t WHERE t.patient_id = p.id) AS treat_count,
           (SELECT MAX(t.start_time) FROM treatment_records t WHERE t.patient_id = p.id) AS last_treat
      FROM patients p
      LEFT JOIN prescriptions r ON r.patient_id = p.id AND r.active = 1
     WHERE p.is_deleted = 0
     ORDER BY p.id`);

  const header = ['患者ID', '姓名', '性别', '出生日期', '临床诊断', '联系方式', '建档时间', '建档人',
    '当前有效处方', '强度上限(mA)', '单次时长(min)', '治疗次数', '最近治疗时间'];
  const csv = [header.join(',')].concat(rows.map(r => [
    r.id, r.name, r.gender, r.birth, r.diagnosis, r.contact, r.created_at, r.created_by,
    r.rx_name || '', r.ceiling ?? '', r.session_min ?? '', r.treat_count, r.last_treat || ''
  ].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(','))).join('\r\n');

  const out = path.join(ROOT, '患者信息汇总.csv');
  fs.writeFileSync(out, '\ufeff' + csv, 'utf8');

  console.log('完成：');
  console.log('  患者 ' + patients.length + ' 名');
  console.log('  处方 ' + prescriptions.length + ' 条');
  console.log('  治疗记录 ' + treatments.length + ' 条');
  console.log('  审计日志 ' + aVals.length + ' 条');
  console.log('  表格 ' + out);

  await db.end();
  await root.end();
})().catch(e => {
  console.error('初始化失败：', e);
  process.exit(1);
});
