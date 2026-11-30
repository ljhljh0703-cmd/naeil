-- 013 되돌리기: 표지와 일 번호를 없앤다
DROP INDEX tasks_project_seq;
ALTER TABLE tasks DROP COLUMN seq;
ALTER TABLE projects DROP COLUMN color;
ALTER TABLE projects DROP COLUMN short_name;
