-- notification-service database: notification_db
-- One row = one message in a user's bell (🔔) list.
CREATE TABLE IF NOT EXISTS notifications (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT          NOT NULL,              -- id from auth-service (student or teacher)
  type       VARCHAR(40)  NOT NULL,              -- the RabbitMQ event that created it, e.g. assignment.created
  title      VARCHAR(255) NOT NULL,
  body       VARCHAR(500) NOT NULL DEFAULT '',
  course_id  INT          NULL,                  -- id from course-service (click -> open that class)
  is_read    TINYINT(1)   NOT NULL DEFAULT 0,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user (user_id, is_read, created_at)
);
