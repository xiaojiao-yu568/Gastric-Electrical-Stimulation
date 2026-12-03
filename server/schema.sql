-- GES-100 胃电刺激治疗系统 · 数据库结构
-- MySQL 8.0 / utf8mb4

CREATE DATABASE IF NOT EXISTS ges100
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE ges100;

-- 1. 患者基本信息表
CREATE TABLE IF NOT EXISTS patients (
  id          VARCHAR(32)  NOT NULL COMMENT '患者ID（就诊卡号/住院号）',
  name        VARCHAR(64)  NOT NULL COMMENT '姓名',
  gender      VARCHAR(8)   DEFAULT NULL COMMENT '性别',
  birth       VARCHAR(20)  DEFAULT NULL COMMENT '出生日期 YYYY-MM-DD',
  diagnosis   VARCHAR(200) DEFAULT NULL COMMENT '临床诊断',
  contact     VARCHAR(64)  DEFAULT NULL COMMENT '联系方式',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '建档时间',
  created_by  VARCHAR(64)  DEFAULT NULL COMMENT '建档人',
  updated_at  DATETIME     DEFAULT NULL COMMENT '最后修改时间',
  is_deleted  TINYINT      NOT NULL DEFAULT 0 COMMENT '软删除标记',
  PRIMARY KEY (id),
  KEY idx_pat_name (name),
  KEY idx_pat_deleted (is_deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='患者基本信息';

-- 2. 治疗处方案表（医生权限）
CREATE TABLE IF NOT EXISTS prescriptions (
  id           VARCHAR(40)  NOT NULL COMMENT '处方ID',
  patient_id   VARCHAR(32)  NOT NULL COMMENT '患者ID',
  doctor_name  VARCHAR(64)  DEFAULT NULL COMMENT '开方医生',
  name         VARCHAR(120) NOT NULL COMMENT '处方名称',
  df           SMALLINT     DEFAULT NULL COMMENT '差频 Hz',
  tens_freq    SMALLINT     DEFAULT NULL COMMENT 'TENS 频率 Hz',
  pw           SMALLINT     DEFAULT NULL COMMENT '脉宽 μs',
  phase        SMALLINT     DEFAULT NULL COMMENT '相位差 °',
  max_current  DECIMAL(4,1) DEFAULT NULL COMMENT '最大输出电流 mA',
  session_min  SMALLINT     DEFAULT NULL COMMENT '单次治疗时长 min',
  ceiling      DECIMAL(4,1) DEFAULT NULL COMMENT '强度安全上限 mA',
  active       TINYINT      NOT NULL DEFAULT 1 COMMENT '是否当前有效',
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  replaced_at  DATETIME     DEFAULT NULL COMMENT '被替换时间',
  PRIMARY KEY (id),
  KEY idx_rx_patient (patient_id, active),
  CONSTRAINT fk_rx_patient FOREIGN KEY (patient_id) REFERENCES patients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='治疗处方';

-- 3. 治疗执行记录表（仅追加，可修订状态）
CREATE TABLE IF NOT EXISTS treatment_records (
  id              BIGINT       NOT NULL AUTO_INCREMENT,
  log_id          BIGINT       DEFAULT NULL COMMENT '前端会话ID，用于幂等',
  patient_id      VARCHAR(32)  DEFAULT NULL,
  patient_name    VARCHAR(64)  DEFAULT NULL,
  rx_id           VARCHAR(40)  DEFAULT NULL,
  operator_role   VARCHAR(16)  DEFAULT NULL,
  operator_name   VARCHAR(64)  DEFAULT NULL,
  start_time      DATETIME     DEFAULT NULL,
  end_time        DATETIME     DEFAULT NULL,
  planned_sec     INT          DEFAULT NULL,
  actual_sec      INT          DEFAULT NULL,
  intensity_peak  DECIMAL(4,1) DEFAULT NULL,
  z_avg1          DECIMAL(6,2) DEFAULT NULL,
  z_avg2          DECIMAL(6,2) DEFAULT NULL,
  status          VARCHAR(16)  DEFAULT NULL COMMENT '完成/中断',
  params          JSON         DEFAULT NULL,
  events          JSON         DEFAULT NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_log_id (log_id),
  KEY idx_tr_patient_time (patient_id, start_time),
  KEY idx_tr_time (start_time),
  CONSTRAINT fk_tr_patient FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='治疗执行记录';

-- 4. 操作审计日志表
CREATE TABLE IF NOT EXISTS audit_logs (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  actor       VARCHAR(64)  DEFAULT NULL,
  action      VARCHAR(64)  DEFAULT NULL,
  target      VARCHAR(120) DEFAULT NULL,
  old_value   VARCHAR(255) DEFAULT NULL,
  new_value   VARCHAR(255) DEFAULT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_audit_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='操作审计日志';
