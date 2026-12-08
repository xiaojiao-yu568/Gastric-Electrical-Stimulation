'use strict';

/**
 * 生成 ORU^R01 并推送给 HIS（作为客户端）
 * 用法：node hl7/send-oru.js --patient P001 [--host 127.0.0.1] [--port 6662] [--order ORD0001]
 */

const mysql = require('mysql2/promise');
const cfg = require('../config');
const { sendMllp } = require('./mllp');
const { buildOru } = require('./mapping');

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const PATIENT = arg('patient', '');
const ORDER = arg('order', '');
const HOST = arg('host', (cfg.hl7 && cfg.hl7.peer && cfg.hl7.peer.host) || '127.0.0.1');
const PORT = Number(arg('port', (cfg.hl7 && cfg.hl7.peer && cfg.hl7.peer.port) || 6662));

if (!PATIENT) {
  console.error('用法：node hl7/send-oru.js --patient P001 [--host 127.0.0.1] [--port 6662]');
  process.exit(1);
}

(async () => {
  const pool = mysql.createPool(Object.assign({}, cfg.db, { connectionLimit: 2 }));
  try {
    const message = await buildOru(pool, {
      patientId: PATIENT,
      orderId: ORDER,
      peerApp: arg('peer-app', 'HIS'),
      peerFacility: arg('peer-facility', 'HOSPITAL')
    });
    console.log('=== ORU^R01 待发送 ===');
    console.log(message.replace(/\r/g, '\n').trim());

    const ack = await sendMllp({ host: HOST, port: PORT, message });
    console.log('\n=== HIS 返回 ACK ===');
    console.log(ack.replace(/\r/g, '\n').trim());
    if (!/MSA\|AA/.test(ack)) process.exitCode = 1;
  } catch (e) {
    console.error('发送失败：' + e.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
