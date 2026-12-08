'use strict';

/**
 * GES-100 · HL7 v2.5.1 接口服务（MLLP / TCP）
 *
 * 接收：ADT^A01 / A04 / A08（患者建档与更新）
 *       ORM^O01（治疗医嘱下达 / 取消）
 * 提供：ORU^R01 生成能力（由 send-oru.js 推送给 HIS）
 *
 * 启动：node hl7/server.js
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const cfg = require('../config');
const { MllpServer } = require('./mllp');
const { parseMessage, buildAck, decodeBuffer } = require('./parser');
const map = require('./mapping');

const HL7 = cfg.hl7 || {};
const PORT = Number(process.env.HL7_PORT || HL7.port || 6661);
const HOST = process.env.HL7_HOST || HL7.host || '0.0.0.0';
const LOG_FILE = path.join(__dirname, 'hl7.log');

const pool = mysql.createPool(Object.assign({}, cfg.db, {
  waitForConnections: true,
  connectionLimit: 5
}));

/* ---------------- 日志 ---------------- */
function log(line) {
  const text = '[' + new Date().toLocaleString('zh-CN') + '] ' + line;
  console.log(text);
  try { fs.appendFileSync(LOG_FILE, text + '\n', 'utf8'); } catch {}
}

/* ---------------- 幂等：MSH-10 控制号去重 ---------------- */
const seen = new Map();
const SEEN_LIMIT = 500;
function isDuplicate(controlId) {
  if (!controlId) return false;
  if (seen.has(controlId)) return true;
  seen.set(controlId, Date.now());
  if (seen.size > SEEN_LIMIT) seen.delete(seen.keys().next().value);
  return false;
}

/* ---------------- 业务处理 ---------------- */
async function handleAdt(msg) {
  const patientId = msg.component('PID', 3, 0);
  if (!patientId) throw new Error('PID-3 患者标识为空');

  const family = msg.component('PID', 5, 0);
  const given = msg.component('PID', 5, 1);
  const name = (family + given).trim() || family;
  const gender = msg.component('PID', 8, 0);
  const birth = map.date8To10(msg.field('PID', 7));
  const contact = (msg.field('PID', 13) || '').split('~')[0];

  await map.upsertPatient(pool, { id: patientId, name, gender, birth, contact });
  log('ADT ' + msg.header.trigger + ' 患者写入：' + patientId + ' ' + (name || ''));
  return '患者 ' + patientId + ' 已接收';
}

async function handleOrm(msg) {
  const patientId = msg.component('PID', 3, 0);
  if (!patientId) throw new Error('PID-3 患者标识为空');

  const placer = msg.field('ORC', 2);
  const filler = msg.field('ORC', 3);
  const status = msg.component('ORC', 5, 0).toUpperCase();
  const doctor = msg.component('ORC', 12, 1) || msg.component('ORC', 12, 0);
  const orderName = msg.component('OBR', 4, 1) || msg.component('OBR', 4, 0);

  if (status === 'CA') {
    await map.cancelOrder(pool, [filler, placer]);
    log('ORM 医嘱取消：' + (filler || placer) + ' 患者：' + patientId);
    return '医嘱已取消';
  }

  const id = filler || placer || ('RXHL7' + Date.now());
  try {
    await map.saveOrder(pool, {
      id,
      patientId,
      doctorName: doctor,
      name: orderName || 'HIS 医嘱'
    });
  } catch (e) {
    if (e.code === 'ER_NO_REFERENCED_ROW_2') throw new Error('患者不存在，无法接收医嘱：' + patientId);
    throw e;
  }
  log('ORM 医嘱写入：' + id + ' 患者：' + patientId + ' 名称：' + (orderName || 'HIS 医嘱'));
  return '医嘱 ' + id + ' 已接收';
}

async function route(rawFrame) {
  const text = decodeBuffer(rawFrame);
  let msg;
  try {
    msg = parseMessage(text);
  } catch (e) {
    log('解析失败：' + e.message);
    return buildAck(null, { code: 'AR', errorCode: 100, text: '消息解析失败：' + e.message });
  }

  const type = (msg.header.type || '').toUpperCase();
  const trigger = (msg.header.trigger || '').toUpperCase();
  const label = type + (trigger ? '^' + trigger : '') + ' #' + (msg.header.controlId || '-');
  log('收到 ' + label);

  if (isDuplicate(msg.header.controlId)) {
    log('重复消息，直接 ACK：' + msg.header.controlId);
    return buildAck(msg, { code: 'AA', text: '重复消息，已忽略' });
  }

  try {
    let note = '';
    if (type === 'ADT' && ['A01', 'A04', 'A08'].includes(trigger)) {
      note = await handleAdt(msg);
    } else if (type === 'ORM' && trigger === 'O01') {
      note = await handleOrm(msg);
    } else {
      log('不支持的消息类型：' + label);
      return buildAck(msg, { code: 'AR', errorCode: 200, text: '不支持的消息类型：' + type + '^' + trigger });
    }
    return buildAck(msg, { code: 'AA', text: note });
  } catch (e) {
    // 处理失败时释放控制号标记，允许 HIS 按原消息重发
    if (msg.header.controlId) seen.delete(msg.header.controlId);
    log('处理失败：' + e.message);
    return buildAck(msg, { code: 'AE', errorCode: 207, text: e.message });
  }
}

/* ---------------- 启动 ---------------- */
(async () => {
  const server = new MllpServer({ host: HOST, port: PORT, onMessage: route });
  try {
    await server.start();
    log('HL7 v2.5.1 接口已启动：' + HOST + ':' + PORT + '（MLLP）');
    log('接收 ADT^A01/A04/A08、ORM^O01；数据库：' + cfg.db.host + ':' + cfg.db.port + '/' + cfg.db.database);
    log('本地测试：node hl7/test-send.js');
  } catch (e) {
    log('启动失败：' + e.message);
    process.exit(1);
  }

  const stop = () => {
    log('正在停止 HL7 接口…');
    server.close();
    pool.end().finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
})();
