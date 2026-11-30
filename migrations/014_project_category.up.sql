-- 014 프로젝트 분류 (작가 요청 2026-11-30 「색이 아닌 아이콘으로, 게임 AX 취업 글 이런 식으로 내 작업에 맞춰 분류」).
-- 분류마다 그림 하나를 화면에 쓴다. 비어 있으면 「분류 없음」
ALTER TABLE projects ADD COLUMN category TEXT
  CHECK (category IS NULL OR category IN ('game', 'ax', 'job', 'writing', 'study', 'tool'));
