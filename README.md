# GES-100 胃电刺激治疗系统（软著演示版）

胃电刺激（GES）治疗系统的完整本地演示程序：医生 / 护士 / 维护三种角色，患者档案、处方下发、治疗流程、阻抗监测与联锁报警、治疗记录、审计追踪，以及单片机硬件接入检测。

> 全部患者数据为程序生成的模拟数据，仅用于软件著作权登记与教学演示，**不是医疗器械，不可用于临床**。

## 功能一览

- 登录与角色权限：医生（患者、处方、参数）、护士（治疗执行、症状评分）、维护（设备状态、审计）
- 患者管理：100 名模拟患者，按姓名 / 就诊卡号 / 住院号检索
- 处方管理：参数组、强度上限、单次时长、每日次数限制
- 治疗流程：绑定患者 → 电极预检 → 软启动 → 运行 → 暂停 / 继续 → 安全停止
- 实时监测：双通道阻抗、异常联锁切断、输出波形监视
- 记录与审计：治疗记录入库、操作全程审计、CSV 导出
- 硬件联动：本地桥接经 ST-LINK 驱动单片机 LED，并在治疗页显示单片机接入状态

## 目录结构

```
index.html                  前端主程序（PWA）
sw.js / manifest.webmanifest 离线缓存与安装配置
server/                     Node.js 后端
  server.js                 HTTP 服务 + REST API
  setup.js                  一次性初始化：建库建表 + 生成 100 名模拟患者
  schema.sql                数据库结构
  config.js                 数据库与端口配置
bridge 仅保留 ST-LINK 版：见 `硬件联动_便携包\`（bridge.ps1 / 启动硬件联动.bat）
启动应用.bat                一键启动 MySQL + 后端
README.md                   本文件
```

> `启动应用.bat` 默认调用 `runtime\node-v24.9.0-win-x64\node.exe`。该目录体积较大未上传，克隆后请改用 `npm install && node server.js`，或把 `runtime` 目录放回项目根目录。

## 环境要求

- Node.js 18 或以上
- MySQL 8（默认使用 **3307** 端口，可在 `server/config.js` 修改）

## 快速开始

```bash
git clone <本仓库地址>
cd <仓库目录>

# 1) 先确保本机 MySQL 已在 3307 端口运行

# 2) 安装后端依赖
cd server
npm install

# 3) 初始化数据库：建库、建应用账号、生成 100 名模拟患者
#    需要 MySQL root 可连接；如 root 有密码，请先修改 setup.js 第 160 行
node setup.js

# 4) 启动后端
node server.js
```

浏览器打开 http://127.0.0.1:8788/ 即可。

数据库连接信息集中在 [server/config.js](server/config.js)：

```js
db: { host: '127.0.0.1', port: 3307, user: 'ges_app', password: '...', database: 'ges100' }
```

## 登录口令

| 角色 | 口令 |
|---|---|
| 医生 | 1234 |
| 护士 | 2222 |
| 维护工程师 | 3333 |

## 硬件联动（可选，ST-LINK 方案）

本项目硬件方案为 **ST-LINK（SWD）**，通过 `STM32_Programmer_CLI` 直接读写单片机 SRAM 中的遥测结构。

1. 安装 **STM32CubeProgrammer**（提供 `STM32_Programmer_CLI.exe`），并保证 ST-LINK 驱动正常
2. 烧录带遥测的固件：`硬件联动_便携包\烧录_网页波形版.bat`（`firmware\ddslink.hex`）
3. 双击 `硬件联动_便携包\启动硬件联动.bat`，桥接监听 `http://127.0.0.1:8799`
4. 页面每 2 秒读取 `/status`，治疗页实时显示「硬件已接入 / ST-LINK 未连接 / 桥接未启动」

`/status` 返回字段：`online`、`state`（1 治疗中）、`run_seconds`、`freq_a`、`freq_b`、`delta_f`、`amp`、`today_count`、`vdd_mv`、`error`、`reason`（`no-stlink` / `read-failed` / `short-read` / `old-firmware`）。

演示模式：在网址后加 `?hwdemo=1`，页面 5 秒后模拟“硬件接入”，明细会标注【演示模式·模拟数据】。

### 治疗与单片机 LED 联动

页面在治疗状态变化时自动调用桥接：

| 页面状态 | 桥接调用 | 单片机 |
|---|---|---|
| 开始治疗（软启动 / 运行中） | `GET /on` | 向 SRAM `0x20004000` 写 1 → **绿灯亮** |
| 停止 / 暂停 / 报警 | `GET /off` | 写 0 → **绿灯灭** |

链路：页面 → 桥接 `127.0.0.1:8799` → SWD 写单片机 SRAM → 固件驱动 GPIO。

前提：桥接窗口保持运行；页面需先绑定患者且有有效处方，真正进入“治疗中”状态才会亮灯。

### 在离线版中使用硬件功能

`胃电刺激治疗系统UI-离线版.html` 与 GitHub Pages 在线版使用**同一份**硬件代码，硬件状态卡片和 LED 联动的效果与本地完整版一致，不需要 Node 后端与 MySQL，**只需启动桥接**：

1. 双击 `硬件联动_便携包\启动硬件联动.bat`
2. 打开离线版（本地文件或线上地址均可）
3. 治疗页显示绿灯「硬件已接入」，开始治疗时单片机绿灯点亮

桥接返回 `Access-Control-Allow-Origin: *`，因此 `file://` 本地文件、GitHub Pages（https）、本地 8788 三种来源都能读取硬件状态。

## HL7 v2.5.1 接口（HIMS 联调）

`server/hl7/` 提供 HL7 v2.5.1 接口：接收 `ADT^A01/A04/A08` 患者消息与 `ORM^O01` 医嘱，生成并回传 `ORU^R01` 治疗记录，传输层为 MLLP（TCP，默认 6661）。

```bash
cd server
node hl7/server.js      # 启动 HL7 接口
node hl7/test-send.js   # 模拟 HIS 发送 ADT + ORM
```

字段映射、ACK 规则与已知限制见 [server/hl7/README.md](server/hl7/README.md)。

## 离线演示版

`胃电刺激治疗系统UI-离线版.html` 内嵌全部演示数据，双击即可打开，无需后端与数据库，适合断网演示；硬件状态卡片与 LED 联动同样可用（见上一节）。

## 许可证

未指定，默认保留所有权利。如需开源请自行补充 LICENSE。
