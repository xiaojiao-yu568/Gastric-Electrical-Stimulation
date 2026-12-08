'use strict';

/**
 * 模拟 HIS 接收端：监听 MLLP 端口，打印收到的消息并回 ACK
 * 用法：node hl7/mock-his.js [--port 6662]
 * 配合：node hl7/send-oru.js --patient P001
 */

const { MllpServer } = require('./mllp');
const { parseMessage, buildAck, decodeBuffer } = require('./parser');

const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const PORT = Number(portArg >= 0 && args[portArg + 1] ? args[portArg + 1] : 6662);

const server = new MllpServer({
  host: '0.0.0.0',
  port: PORT,
  onMessage: frameBuf => {
    const text = decodeBuffer(frameBuf);
    let msg = null;
    try {
      msg = parseMessage(text);
    } catch (e) {
      console.log('[mock-his] 解析失败：' + e.message);
      return buildAck(null, { code: 'AR', errorCode: 100, text: '解析失败' });
    }
    console.log('\n[mock-his] 收到 ' + msg.header.type + '^' + msg.header.trigger + ' #' + msg.header.controlId);
    console.log(text.replace(/\r/g, '\n').trim());
    return buildAck(msg, { code: 'AA', text: 'mock HIS 已接收' });
  }
});

server.start().then(addr => {
  console.log('[mock-his] 模拟 HIS 已启动：' + addr.address + ':' + addr.port);
  console.log('[mock-his] 等待 GES-100 推送 ORU…（Ctrl+C 停止）');
}).catch(e => {
  console.error('[mock-his] 启动失败：' + e.message);
  process.exit(1);
});
