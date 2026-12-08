'use strict';

/**
 * 模拟 HIS：向 GES-100 HL7 接口发送 ADT^A01 与 ORM^O01，并打印 ACK
 * 用法：node hl7/test-send.js [--host 127.0.0.1] [--port 6661] [--patient HL7T0001]
 */

const { sendMllp } = require('./mllp');

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const HOST = arg('host', '127.0.0.1');
const PORT = Number(arg('port', 6661));
const PATIENT = arg('patient', 'HL7T0001');
const STAMP = arg('stamp', (() => {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
})());
const CTRL = () => 'MSG' + Date.now() + Math.floor(Math.random() * 100);

const adt = [
  'MSH|^~\\&|HIS|HOSPITAL|GES100|GES100|' + STAMP + '||ADT^A01|' + CTRL() + '|P|2.5.1',
  'EVN|A01|' + STAMP,
  'PID|1||' + PATIENT + '^^^HOSPITAL^MR||张三||19800101|M|||北京市海淀区||13800000000',
  'PV1|1|I|WARD1^01^01||||||||||||||||V' + STAMP
].join('\r') + '\r';

const orm = [
  'MSH|^~\\&|HIS|HOSPITAL|GES100|GES100|' + STAMP + '||ORM^O01|' + CTRL() + '|P|2.5.1',
  'PID|1||' + PATIENT + '^^^HOSPITAL^MR||张三',
  'PV1|1|I|WARD1^01^01',
  'ORC|NW|ORD' + STAMP + '|FILL' + STAMP + '||||||' + STAMP + '|||^王医生',
  'OBR|1|ORD' + STAMP + '|FILL' + STAMP + '|GES1000^胃电刺激治疗^L|||' + STAMP
].join('\r') + '\r';

function show(title, ack) {
  console.log('\n=== ' + title + ' ===');
  console.log(ack.replace(/\r/g, '\n').trim());
}

(async () => {
  for (const [title, message] of [['ADT^A01 患者建档', adt], ['ORM^O01 医嘱下发', orm]]) {
    try {
      const ack = await sendMllp({ host: HOST, port: PORT, message });
      show(title, ack);
      if (!/MSA\|AA/.test(ack)) process.exitCode = 1;
    } catch (e) {
      console.error('\n=== ' + title + ' ===');
      console.error('发送失败：' + e.message);
      console.error('请先启动接口服务：node hl7/server.js');
      process.exitCode = 1;
      return;
    }
  }
})();
