-- audit-service database: audit_db
-- Every event that goes through RabbitMQ is stored here (who did what, when).
CREATE TABLE IF NOT EXISTS events (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  routing_key VARCHAR(60)  NOT NULL,             -- e.g. submission.created
  payload     JSON         NOT NULL,             -- the event body as it was published
  received_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_key (routing_key),
  INDEX idx_time (received_at)
);

-- NEW (SRS MR-03): problems reported by users with the "Report issue" button
CREATE TABLE IF NOT EXISTS issues (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  username    VARCHAR(50) NOT NULL,
  role        VARCHAR(10) NOT NULL,
  page        VARCHAR(200) NOT NULL,
  browser     VARCHAR(300) NOT NULL,
  description TEXT NOT NULL,
  last_error  VARCHAR(500) NULL,
  status      ENUM('open','resolved') NOT NULL DEFAULT 'open',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL
);

-- NEW (SRS MR-01): report templates made by the administrator in the report builder
CREATE TABLE IF NOT EXISTS report_templates (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  source      VARCHAR(30)  NOT NULL,
  config      JSON         NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
