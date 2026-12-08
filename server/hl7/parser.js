'use strict';

/**
 * HL7 v2.5.1 消息解析与 ACK 构造
 * 仅实现本项目联调所需的子集：MSH / MSA / EVN / PID / PV1 / ORC / OBR / OBX / ERR
 */

const SEG_SPLIT = /\r\n|\r|\n/;

/** 还原 HL7 转义序列（在组件级别调用） */
function unescapeComponent(v) {
  if (!v || v.indexOf('\\') < 0) return v;
  return v
    .replace(/\\F\\/g, '|')
    .replace(/\\S\\/g, '^')
    .replace(/\\R\\/g, '~')
    .replace(/\\T\\/g, '&')
    .replace(/\\E\\/g, '\\');
}

/** 20261208120000 */
function timestamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

/** 解析一条完整的 HL7 消息文本 */
function parseMessage(text) {
  const raw = String(text || '')
    .replace(/^\u000b/, '')
    .replace(/\u001c\u000d?$/, '');
  const lines = raw.split(SEG_SPLIT).filter(l => l.trim().length > 0);
  if (!lines.length || lines[0].slice(0, 3) !== 'MSH') throw new Error('消息缺少 MSH 段');

  const fieldSep = lines[0][3];
  if (!fieldSep) throw new Error('MSH 段缺少字段分隔符');

  const segments = lines.map(line => {
    const parts = line.split(fieldSep);
    return { name: parts[0], parts };
  });
  const byName = name => segments.find(s => s.name === name) || null;

  // MSH 段的 MSH-1 就是分隔符本身，所以数组下标 = 字段号 - 1；其他段下标 = 字段号
  function field(name, n) {
    const s = byName(name);
    if (!s) return '';
    return (name === 'MSH' ? s.parts[n - 1] : s.parts[n]) || '';
  }

  function component(name, n, c) {
    const f = field(name, n);
    if (!f) return '';
    return unescapeComponent(f.split('^')[c] || '');
  }

  const header = {
    type: component('MSH', 9, 0),
    trigger: component('MSH', 9, 1),
    structure: component('MSH', 9, 2),
    controlId: field('MSH', 10),
    processingId: component('MSH', 11, 0),
    version: field('MSH', 12),
    charset: field('MSH', 18),
    sendingApp: component('MSH', 3, 0),
    sendingFacility: component('MSH', 4, 0),
    timestamp: field('MSH', 7)
  };

  return { raw, fieldSep, segments, header, field, component, segment: byName };
}

/** 按 MSH-18 声明的字符集解码（默认 UTF-8，兼容 GBK） */
function decodeBuffer(buf) {
  let charset = 'utf-8';
  try {
    const ascii = buf.toString('latin1');
    const firstLine = (ascii.split(/\r/)[0] || '');
    const sep = firstLine[3] || '|';
    const parts = firstLine.split(sep);
    const declared = (parts[17] || '').toUpperCase(); // MSH-18
    if (declared.includes('GB')) charset = 'gbk';
    else if (declared.includes('8859')) charset = 'latin1';
  } catch { /* 保持默认 UTF-8 */ }
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}

function newControlId() {
  return 'GES' + Date.now() + Math.floor(Math.random() * 1000);
}

function clean(v, sep) {
  return String(v == null ? '' : v).replace(/[\r\n]/g, ' ').split(sep).join(' ');
}

/**
 * 构造 ACK 消息
 * @param {object|null} msg     原消息（解析结果），解析失败时传 null
 * @param {object} opts         { code: 'AA'|'AE'|'AR', text, errorCode }
 */
function buildAck(msg, opts = {}) {
  const sep = msg ? msg.fieldSep : '|';
  const code = opts.code || 'AA';
  const app = msg ? (msg.header.sendingApp || 'HIS') : 'HIS';
  const fac = msg ? (msg.header.sendingFacility || 'HOSPITAL') : 'HOSPITAL';
  const ctrl = msg ? msg.header.controlId : '';
  const trigger = msg ? msg.header.trigger : '';
  const type = trigger ? 'ACK^' + trigger : 'ACK';
  const text = clean(opts.text || '', sep);

  const msh = [
    'MSH', '^~\\&', 'GES100', 'GES100', clean(app, sep), clean(fac, sep),
    timestamp(), '', type, newControlId(), 'P', '2.5.1'
  ].join(sep);
  const msa = ['MSA', code, clean(ctrl, sep), text].join(sep);

  const lines = [msh, msa];
  if (opts.errorCode && code !== 'AA') {
    // ERR-3 错误代码^说明^HL70357，ERR-4 严重程度，ERR-8 用户提示
    lines.push(['ERR', '', '', opts.errorCode + '^' + text + '^HL70357', 'E', '', '', '', text].join(sep));
  }
  return lines.join('\r') + '\r';
}

module.exports = { parseMessage, buildAck, decodeBuffer, timestamp, unescapeComponent, newControlId };
