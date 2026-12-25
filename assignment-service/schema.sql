-- assignment-service database: assignment_db
CREATE TABLE IF NOT EXISTS assignments (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  course_id    INT          NOT NULL,              -- id from course-service
  title        VARCHAR(150) NOT NULL,
  instructions TEXT,
  start_date   DATETIME     NOT NULL,              -- students see / submit from
  due_date     DATETIME     NOT NULL,              -- students see / submit until
  max_score    INT          NOT NULL DEFAULT 10,
  late_days    INT          NOT NULL DEFAULT 0,    -- NEW: late work accepted for N days after due_date (0 = no late work)
  is_group     TINYINT(1)   NOT NULL DEFAULT 0,    -- NEW: group assignment (one member submits for the whole group)
  module_id    INT          NULL,                  -- NEW: week/module from course-service
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS submissions (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  assignment_id INT NOT NULL,
  student_id    INT NOT NULL,                      -- id from auth-service
  file_name     VARCHAR(255) NULL,
  file_path     VARCHAR(255) NULL,
  submitted_at  DATETIME NULL,
  score         DECIMAL(5,2) NULL,
  is_late       TINYINT(1)   NOT NULL DEFAULT 0,   -- NEW: submitted after due_date
  feedback      TEXT         NULL,                 -- NEW: teacher's comment
  UNIQUE KEY uq_submission (assignment_id, student_id),
  CONSTRAINT fk_sub_assignment FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
);

-- read-only copies filled from RabbitMQ events
CREATE TABLE IF NOT EXISTS courses (               -- course.created / course.updated / course.ended
  id         INT PRIMARY KEY,
  code       VARCHAR(20)  NOT NULL,
  name       VARCHAR(150) NOT NULL,
  teacher_id INT NOT NULL,
  status     ENUM('open','ended') NOT NULL DEFAULT 'open'
);
CREATE TABLE IF NOT EXISTS enrollments (           -- enrollment.created / enrollment.dropped
  student_id INT NOT NULL,
  course_id  INT NOT NULL,
  PRIMARY KEY (student_id, course_id)
);
CREATE TABLE IF NOT EXISTS users (                 -- user.registered
  id        INT PRIMARY KEY,
  username  VARCHAR(50) NOT NULL,
  user_id   VARCHAR(20) NOT NULL,
  role      ENUM('student','teacher') NOT NULL
);

-- NEW: every (re-)submission is kept as a version; one version can have several files
CREATE TABLE IF NOT EXISTS submission_versions (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  assignment_id INT        NOT NULL,
  student_id    INT        NOT NULL,
  version       INT        NOT NULL,             -- 1, 2, 3 ... per student per assignment
  submitted_at  DATETIME   NOT NULL,
  is_late       TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_version (assignment_id, student_id, version),
  CONSTRAINT fk_ver_assignment FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS submission_files (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  version_id INT          NOT NULL,
  file_name  VARCHAR(255) NOT NULL,
  file_path  VARCHAR(255) NOT NULL,
  CONSTRAINT fk_file_version FOREIGN KEY (version_id) REFERENCES submission_versions(id) ON DELETE CASCADE
);

-- NEW: student groups of a class (a student is in at most one group per class).
-- ("groups" is a reserved word in MySQL 8, so the table is called student_groups)
CREATE TABLE IF NOT EXISTS student_groups (
  id        INT AUTO_INCREMENT PRIMARY KEY,
  course_id INT          NOT NULL,
  name      VARCHAR(60)  NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id   INT NOT NULL,
  student_id INT NOT NULL,
  PRIMARY KEY (group_id, student_id),
  CONSTRAINT fk_member_group FOREIGN KEY (group_id) REFERENCES student_groups(id) ON DELETE CASCADE
);
