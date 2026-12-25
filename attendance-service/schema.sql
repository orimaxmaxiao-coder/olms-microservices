-- attendance-service database: attendance_db
-- One row = one check-in the teacher opened in class (with a 6-digit code)
CREATE TABLE IF NOT EXISTS sessions (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  course_id  INT          NOT NULL,              -- id from course-service
  title      VARCHAR(100) NOT NULL,
  code       CHAR(6)      NOT NULL,              -- shown on the projector, typed by students
  opens_at   DATETIME     NOT NULL,
  closes_at  DATETIME     NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_course (course_id)
);

-- a student who checked in (or whom the teacher marked present)
CREATE TABLE IF NOT EXISTS checkins (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  session_id INT        NOT NULL,
  student_id INT        NOT NULL,                -- id from auth-service
  checked_at DATETIME   NOT NULL,
  by_teacher TINYINT(1) NOT NULL DEFAULT 0,      -- 1 = marked by the teacher, not by the code
  UNIQUE KEY uq_checkin (session_id, student_id),
  CONSTRAINT fk_chk_session FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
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
