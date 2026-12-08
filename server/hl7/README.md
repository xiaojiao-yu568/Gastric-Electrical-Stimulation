# HL7 v2.5.1 接口（联调版）

把 GES-100 现有的患者、处方、治疗记录映射成 HL7 v2.5.1 消息，通过 MLLP（TCP）与医院 HIMS / 集成平台交换。内部数据库与 Web 接口不变。

## 文件

| 文件 | 作用 |
|---|---|
| `parser.js` | 消息解析、字符集识别、ACK 构造 |
| `mllp.js` | MLLP 拆帧/封帧、TCP 服务端与客户端 |
| `mapping.js` | HL7 字段 ↔ MySQL 表映射 |
| `server.js` | 接口服务：接收 ADT / ORM，回 ACK |
| `send-oru.js` | 生成 ORU^R01 并推送给 HIS |
| `test-send.js` | 模拟 HIS 发送 ADT / ORM |
| `mock-his.js` | 模拟 HIS 接收端，用于本地回环验证 |

## 启动与验证

```bash
cd server

# 1) 启动接口服务（默认 0.0.0.0:6661）
node hl7/server.js

# 2) 另开窗口：模拟 HIS 发一条 ADT + 一条 ORM
node hl7/test-send.js

# 3) 验证 ORU 上报：先起模拟 HIS，再推送
node hl7/mock-his.js --port 6662
node hl7/send-oru.js --patient P050 --port 6662
```

端口与 HIS 地址在 `server/config.js` 的 `hl7` 节点修改。收到消息后写入 `hl7/hl7.log`。

## 消息清单

| 消息 | 方向 | 业务 | 落库 |
|---|---|---|---|
| `ADT^A01 / A04 / A08` | HIS → GES-100 | 患者建档、更新 | `patients` |
| `ORM^O01` | HIS → GES-100 | 治疗医嘱下达 / 取消（`ORC-5 = CA`） | `prescriptions` |
| `ORU^R01` | GES-100 → HIS | 回传最近一次治疗记录 | 只读 `treatment_records` |

## 字段映射

### ADT → patients

| HL7 字段 | 含义 | 数据库列 |
|---|---|---|
| `PID-3.1` | 患者标识 | `id` |
| `PID-5` | 姓名（family + given） | `name` |
| `PID-7` | 出生日期 `YYYYMMDD` | `birth`（转 `YYYY-MM-DD`） |
| `PID-8` | 性别 `M/F/O/U` | `gender`（转 男/女/未知） |
| `PID-13` | 联系电话 | `contact` |
| — | 建档来源 | `created_by = 'HL7_ADT'` |

### ORM → prescriptions

| HL7 字段 | 含义 | 数据库列 |
|---|---|---|
| `PID-3.1` | 患者标识 | `patient_id` |
| `ORC-3` / `ORC-2` | 医嘱号（filler / placer） | `id` |
| `ORC-5` | 医嘱状态，`CA` = 取消 | `active`（置 0） |
| `ORC-12` | 开方医生 | `doctor_name` |
| `OBR-4.2` | 医嘱名称 | `name` |

同一患者接收新医嘱时，原有有效处方自动置为失效（与页面逻辑一致）。

### ORU ← treatment_records

| OBX | 编码 | 内容 | 单位 |
|---|---|---|---|
| `OBX-3` | `GES001` | 治疗时长 | `min` |
| `OBX-3` | `GES002` | 阻抗通道 1 | `Ohm` |
| `OBX-3` | `GES003` | 阻抗通道 2 | `Ohm` |
| `OBX-3` | `GES004` | 输出峰值强度 | `mA` |

观察指标使用本地编码（`^L`），单位按 UCUM（`^UCUM`）。若医院要求 LOINC，只需替换 `mapping.js` 中 `buildOru` 的编码与名称。

## ACK 规则

| 情况 | MSA-1 | 说明 |
|---|---|---|
| 处理成功 | `AA` | MSA-3 返回业务提示 |
| 重复消息（`MSH-10` 相同） | `AA` | 不再重复落库 |
| 字段缺失 / 不支持的消息类型 | `AR` | `ERR-3` 说明原因 |
| 数据库或内部错误 | `AE` | 释放控制号，允许 HIS 重发 |

## 已知限制

- 出站消息统一 UTF-8；入站按 `MSH-18` 自动识别 `GBK`。若医院系统要求出站 GBK，需要引入 `iconv-lite`。
- 使用内存去重（最近 500 条控制号），进程重启后去重记录清空。
- 未实现 TLS/双向认证，按院内网 + IP 白名单部署。
- `ORM` 只映射医嘱名称与医生，`OBR-27` 等数量/频次字段留待拿到医院规范后补充。
