'use strict';

/**
 * MLLP（Minimal Lower Layer Protocol）传输层
 * 帧格式：<VT 0x0B> 消息文本 <FS 0x1C><CR 0x0D>
 */

const net = require('net');
const { timestamp } = require('./parser');

const VT = 0x0b;
const FS = 0x1c;
const CR = 0x0d;

/** 给消息文本加 MLLP 帧 */
function frame(text) {
  return Buffer.concat([
    Buffer.from([VT]),
    Buffer.from(text, 'utf8'),
    Buffer.from([FS, CR])
  ]);
}

/** 从缓冲区中拆出完整消息，返回 { frames, rest } */
function extractFrames(buf) {
  const frames = [];
  let rest = buf;
  while (true) {
    const start = rest.indexOf(VT);
    if (start < 0) { rest = Buffer.alloc(0); break; }
    const end = rest.indexOf(FS, start + 1);
    if (end < 0) { rest = rest.slice(start); break; }
    if (end + 1 >= rest.length) { rest = rest.slice(start); break; } // 等待 CR 到达
    if (rest[end + 1] !== CR) { rest = rest.slice(end); break; }
    frames.push(rest.slice(start + 1, end));
    rest = rest.slice(end + 2);
  }
  return { frames, rest };
}

class MllpServer {
  /**
   * @param {object} opt { host, port, onMessage(frameBuffer, socket) => ackText|undefined }
   */
  constructor({ host = '0.0.0.0', port, onMessage }) {
    this.host = host;
    this.port = port;
    this.onMessage = onMessage;
    this.server = null;
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer(socket => {
        socket.setNoDelay(true);
        let buf = Buffer.alloc(0);
        socket.on('data', chunk => {
          buf = Buffer.concat([buf, chunk]);
          const { frames, rest } = extractFrames(buf);
          buf = rest;
          for (const f of frames) {
            Promise.resolve()
              .then(() => this.onMessage(f, socket))
              .then(ack => { if (ack) socket.write(frame(ack)); })
              .catch(err => {
                const fallback = 'MSH|^~\\&|GES100|GES100|HIS|HOSPITAL|' +
                  timestamp() + '||ACK|ERRACK|P|2.5.1\rMSA|AE||' +
                  String(err && err.message || err).replace(/[\r\n|]/g, ' ') + '\r';
                try { socket.write(frame(fallback)); } catch {}
              });
          }
        });
        socket.on('error', () => {});
      });
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => resolve(this.server.address()));
    });
  }

  close() {
    if (this.server) this.server.close();
  }
}

/** 作为客户端发送一条消息，等待 ACK 文本 */
function sendMllp({ host = '127.0.0.1', port, message, timeout = 5000 }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host);
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = (err, ack) => {
      if (done) return;
      done = true;
      socket.destroy();
      err ? reject(err) : resolve(ack);
    };
    socket.setTimeout(timeout, () => finish(new Error('等待 ACK 超时（' + timeout + 'ms）')));
    socket.on('connect', () => socket.write(frame(message)));
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      const { frames } = extractFrames(buf);
      if (frames.length) finish(null, frames[0].toString('utf8'));
    });
    socket.on('error', err => finish(err));
    socket.on('close', () => { if (!done) finish(new Error('连接已关闭，未收到 ACK')); });
  });
}

module.exports = { MllpServer, sendMllp, frame, extractFrames, VT, FS, CR };
