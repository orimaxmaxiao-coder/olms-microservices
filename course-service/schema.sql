-- course-service database: course_db
CREATE TABLE IF NOT EXISTS courses (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(20)  NOT NULL UNIQUE,
  name        VARCHAR(150) NOT NULL,
  credits     TINYINT      NOT NULL,
  seats       INT          NOT NULL,
  teacher_id  INT          NOT NULL,               -- id from auth-service
  status      ENUM('open','ended') NOT NULL DEFAULT 'open',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS enrollments (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  student_id  INT NOT NULL,                        -- id from auth-service
  course_id   INT NOT NULL,
  grade       ENUM('A','B+','B','C+','C','D+','D','F') NULL,
  enrolled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_enroll (student_id, course_id),
  CONSTRAINT fk_enroll_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
);

-- read-only copy of users, filled from the "user.registered" event
CREATE TABLE IF NOT EXISTS users (
  id        INT PRIMARY KEY,
  username  VARCHAR(50) NOT NULL,
  user_id   VARCHAR(20) NOT NULL,
  role      ENUM('student','teacher') NOT NULL
);

-- NEW: course announcements written by the teacher
CREATE TABLE IF NOT EXISTS announcements (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  course_id  INT          NOT NULL,
  title      VARCHAR(150) NOT NULL,
  body       TEXT         NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ann_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
);

-- NEW: course materials (slides, PDFs) uploaded by the teacher
CREATE TABLE IF NOT EXISTS materials (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  course_id   INT          NOT NULL,
  title       VARCHAR(150) NOT NULL,
  file_name   VARCHAR(255) NOT NULL,
  file_path   VARCHAR(255) NOT NULL,
  url         VARCHAR(500) NULL,                 -- NEW: a link instead of a file
  module_id   INT          NULL,                 -- NEW: week/module (NULL = not in a module)
  uploaded_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mat_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
);

-- NEW: weeks / modules of a class. Assignments (assignment-service), quizzes (quiz-service)
-- and materials keep the module id; when a module is deleted, "module.deleted" tells the others.
CREATE TABLE IF NOT EXISTS modules (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  course_id   INT          NOT NULL,
  title       VARCHAR(120) NOT NULL,
  description TEXT         NULL,
  position    INT          NOT NULL DEFAULT 0,
  CONSTRAINT fk_mod_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
);

-- NEW (SRS FR-05): a class with a fee needs a payment proof that an admin approves before the student is enrolled
CREATE TABLE IF NOT EXISTS payment_requests (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  course_id   INT NOT NULL,
  student_id  INT NOT NULL,
  amount      DECIMAL(10,2) NOT NULL,
  file_name   VARCHAR(255) NOT NULL,
  file_path   VARCHAR(255) NOT NULL,
  status      ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  note        VARCHAR(255) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at  DATETIME NULL,
  INDEX idx_pay_status (status),
  CONSTRAINT fk_pay_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
);
