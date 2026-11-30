-- 013 프로젝트 표지와 일 번호 (작가 요청 2026-11-30 「같은 프로젝트에서 나온 작업끼린 한 눈에」).
-- 표지 = 짧은 이름 + 색. 비어 있으면 화면이 이름에서 짧은 이름을, 번호에서 색을 정한다.
-- 일 번호 = 프로젝트 안에서 1부터. 「회귀-12」처럼 표지와 붙여 부른다. 휴지통에 든 일도 번호를 지킨다
ALTER TABLE projects ADD COLUMN short_name TEXT;
ALTER TABLE projects ADD COLUMN color TEXT;
ALTER TABLE tasks ADD COLUMN seq INTEGER;

UPDATE tasks SET seq = (
  SELECT COUNT(*) FROM tasks t2
  WHERE t2.project_id = tasks.project_id
    AND (t2.created_at < tasks.created_at OR (t2.created_at = tasks.created_at AND t2.rowid <= tasks.rowid))
);

CREATE UNIQUE INDEX tasks_project_seq ON tasks (project_id, seq);
