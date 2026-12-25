-- message-service database: message_db
-- One row = one private message between two users who share a class
CREATE TABLE IF NOT EXISTS messages (
  id       INT AUTO_INCREMENT PRIMARY KEY,
  from_id  INT          NOT NULL,                -- id from auth-service
  to_id    INT          NOT NULL,
  body     TEXT         NOT NULL,
  sent_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  read_at  DATETIME(3)  NULL,                    -- NULL = the receiver has not opened it yet
  INDEX idx_pair (from_id, to_id, id),
  INDEX idx_unread (to_id, read_at)
);

-- read-only copies filled from RabbitMQ events (who shares a class with whom)
CREATE TABLE IF NOT EXISTS courses (
  id         INT PRIMARY KEY,
  code       VARCHAR(20)  NOT NULL,
  name       VARCHAR(150) NOT NULL,
  teacher_id INT NOT NULL,
  status     ENUM('open','ended') NOT NULL DEFAULT 'open'
);
CREATE TABLE IF NOT EXISTS enrollments (
  student_id INT NOT NULL,
  course_id  INT NOT NULL,
  PRIMARY KEY (student_id, course_id)
);
CREATE TABLE IF NOT EXISTS users (
  id        INT PRIMARY KEY,
  username  VARCHAR(50) NOT NULL,
  user_id   VARCHAR(20) NOT NULL,
  role      VARCHAR(10) NOT NULL
);
