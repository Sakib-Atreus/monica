-- The automated test suite runs against a dedicated schema so that a test run
-- never truncates development data. Created on first container boot.
CREATE DATABASE IF NOT EXISTS envobyte_import_test
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

GRANT ALL PRIVILEGES ON envobyte_import_test.* TO 'envobyte'@'%';
GRANT ALL PRIVILEGES ON envobyte_import.* TO 'envobyte'@'%';
FLUSH PRIVILEGES;
