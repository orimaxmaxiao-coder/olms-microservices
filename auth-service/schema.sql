-- auth-service database: auth_db
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  user_id       VARCHAR(20)  NOT NULL UNIQUE,     -- student / staff ID
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('student','teacher','admin') NOT NULL,   -- NEW: admin
  active        TINYINT(1)   NOT NULL DEFAULT 1,                -- NEW: admin can disable an account
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
