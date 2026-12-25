-- quiz-service database: quiz_db
CREATE TABLE IF NOT EXISTS quizzes (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  course_id  INT          NOT NULL,              -- id from course-service
  title      VARCHAR(150) NOT NULL,
  start_date DATETIME     NOT NULL,              -- students can take it from
  due_date   DATETIME     NOT NULL,              -- students can take it until
  module_id  INT          NULL,                  -- NEW: week/module from course-service (NULL = not in a module)
  time_limit INT          NULL,                  -- NEW: minutes from the moment a student opens the quiz (NULL = no limit)
  shuffle    TINYINT(1)   NOT NULL DEFAULT 0,    -- NEW: each student gets the questions and choices in a different order
  pick_count INT          NULL,                  -- NEW: question bank - each student gets this many random questions
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- questions; options is a JSON array of strings
-- NEW type: single (one choice) | truefalse | multiple (several choices) | fill (type a word) | short (teacher grades)
CREATE TABLE IF NOT EXISTS questions (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  quiz_id       INT  NOT NULL,
  position      INT  NOT NULL,
  type          VARCHAR(12) NOT NULL DEFAULT 'single',
  text          TEXT NOT NULL,
  options       JSON NOT NULL,                   -- [] for fill / short
  correct_index INT  NOT NULL,                   -- single / truefalse; -1 for the other types. Never sent before finishing
  answer        JSON NULL,                       -- multiple: [indexes]; fill: ["accepted", "answers"]
  points        INT  NOT NULL DEFAULT 1,
  CONSTRAINT fk_q_quiz FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
);

-- one attempt per student per quiz, graded automatically
CREATE TABLE IF NOT EXISTS attempts (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  quiz_id      INT          NOT NULL,
  student_id   INT          NOT NULL,            -- id from auth-service
  answers      JSON         NOT NULL,            -- per question: index | [indexes] | "text" | null
  score        DECIMAL(6,2) NOT NULL,            -- auto_score + manual points (short answers can get half points)
  auto_score   INT          NOT NULL DEFAULT 0,  -- NEW: points graded by the system
  manual       JSON         NULL,                -- NEW: {"question index": points} given by the teacher for short answers
  needs_grading TINYINT(1)  NOT NULL DEFAULT 0,  -- NEW: 1 = some short answers are not graded yet
  picked       JSON         NULL,                -- NEW: question indexes this student got (random pick); NULL = all
  max_score    INT          NOT NULL,
  submitted_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attempt (quiz_id, student_id),
  CONSTRAINT fk_att_quiz FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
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
  role      VARCHAR(10) NOT NULL
);

-- NEW: when a student opened a timed quiz (the timer runs from here)
CREATE TABLE IF NOT EXISTS quiz_starts (
  quiz_id    INT      NOT NULL,
  student_id INT      NOT NULL,
  started_at DATETIME NOT NULL,
  PRIMARY KEY (quiz_id, student_id),
  CONSTRAINT fk_start_quiz FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
);
