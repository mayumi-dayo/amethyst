-- Optional: the server creates this automatically on first start if its MySQL
-- account has CREATE privileges. Run it by hand otherwise:
--   mysql -u root -p < database/init-mysql.sql
CREATE DATABASE IF NOT EXISTS amethyst CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE amethyst;
CREATE TABLE IF NOT EXISTS app_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  payload LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Suggested (my.cnf, [mysqld]): max_allowed_packet=256M
