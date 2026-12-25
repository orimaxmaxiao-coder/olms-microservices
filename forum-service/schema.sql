-- forum-service database: forum_db
-- A discussion board per class: threads (questions) and their replies
CREATE TABLE IF NOT EXISTS threads (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  course_id     INT          NOT NULL,              -- id from course-service
  author_id     INT          NOT NULL,              -- id from auth-service
  title         VARCHAR(150) NOT NULL,
  body          TEXT         NOT NULL,
  pinned        TINYINT(1)   NOT NULL DEFAULT 0,    -- the teacher can pin important threads to the top
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_activity DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_course (course_id, pinned, last_activity)
);
CREATE TABLE IF NOT EXISTS posts (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  thread_id  INT      NOT NULL,
  author_id  INT      NOT NULL,
  body       TEXT     NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_post_thread FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
);

-- read-only copies filled from RabbitMQ events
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
