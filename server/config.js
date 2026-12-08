module.exports = {
  port: 8788,
  db: {
    host: '127.0.0.1',
    port: 3307,
    user: 'ges_app',
    password: 'Ges100_local_2026',
    database: 'ges100'
  },
  hl7: {
    host: '0.0.0.0',        // HL7 接口监听地址
    port: 6661,             // HL7 MLLP 端口
    peer: {                 // HIS 侧 MLLP 地址（推送 ORU^R01 时使用）
      host: '127.0.0.1',
      port: 6662
    }
  }
};
