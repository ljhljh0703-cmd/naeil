// AI 와 가져오기가 쓰는 할 일을 정리하는 규칙 (작가 2026-12-07 「그대로 두면 슬롭. 정해진 규칙대로 정리해서 분류」)
// 사람이 직접 쓴 것은 건드리지 않는다.

// 등록된 프로젝트에 안 맞는 일을 모아 두는 칸. 가져오기 때마다 다시 맞춰 보고, 14일 동안 안 맞으면 휴지통으로
export const INBOX = "분류 대기";

// 손 안 댄 지 7일이면 흐리게, 14일이면 오늘 화면에서 빼서 「나중」으로 (작가 선택 2026-12-07)
export const FADE_DAYS = 7;
export const LATER_DAYS = 14;

const DAY = 24 * 60 * 60 * 1000;

export function quietDays(updatedAt: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(updatedAt)) / DAY);
}

// 제목에서 뺄 것: 날짜, 걸리는 시간, 세션 번호, 파일 경로, AI 이름. 뺀 말은 상세로 옮긴다
const RULES: RegExp[] = [
  // 날짜, 시간, 작가 메모가 든 괄호 덩어리: (3~4시간) (작가 11-13 「제안대로」 승인) 같은 진행 메모
  /\s*[(（][^()（）]*(?:\d+\s*(?:[~-]\s*\d+\s*)?(?:시간|분)|(?<![\w-])\d{1,2}[/-]\d{1,2}|\d{1,2}월|작가)[^()（）]*[)）]/g,
  // 날짜: 2026-11-30, 11/30, 11-30, 11월 30일
  // (앞이 영문, 숫자면 이름의 일부: M1-2, v1/2 는 그대로)
  /(?<![\w-])\d{4}-\d{1,2}-\d{1,2}(?![\w-])/g,
  /(?<![\w/])\d{1,2}\/\d{1,2}(?![\w/])/g,
  /(?<![\w-])\d{1,2}-\d{1,2}(?![\w-])/g,
  /\d{1,2}월\s*\d{1,2}일/g,
  // 걸리는 시간: 3~4시간, 약 2시간, 30분
  // (뒤에 한글이 붙으면 다른 말: 3분기, 1시간에 는 그대로)
  /(?:약\s*)?\d+(?:\s*[~-]\s*\d+)?\s*(?:시간|분)(?:\s*정도)?(?![가-힣\w])/g,
  // 세션 번호
  /(?<![\w가-힣])(?:session|세션)[-_ ]?[\w-]*\d[\w-]*/gi,
  // 파일 경로: C:\..., ~/..., a/b/c.md
  /(?:[A-Za-z]:\\|~\/|\.{0,2}\/)?[\w.-]+(?:[\\/][\w.-]+)+\.\w{1,5}/g,
  // AI 이름 머리표: [Claude] Codex: (claude-mac)
  /[[(]\s*(?:claude|codex|gpt|gemini)[\w-]*\s*[\])]/gi,
  /^\s*(?:claude|codex|gpt|gemini)[\w-]*\s*[:：]\s*/gi,
];

export function cleanTitle(raw: string): { title: string; removed: string[] } {
  let title = raw;
  const removed: string[] = [];
  for (const re of RULES) {
    title = title.replace(re, (m) => {
      const t = m.trim();
      if (t) removed.push(t);
      return " ";
    });
  }
  title = title
    .replace(/\s*[:：·,]\s*$/u, "")
    .replace(/^\s*[:：·,]\s*/u, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  // 다 지워져 뜻이 사라지면 원래 제목을 그대로 둔다
  if (title.length < 2) return { title: raw.trim(), removed: [] };
  return { title, removed };
}

// 같은 일인가: 띄어쓰기와 문장부호를 뺀 두 글자 묶음이 85% 이상 겹치면 같은 일로 본다
const key = (s: string) => s.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
function pairs(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}
export function sameWork(a: string, b: string): boolean {
  const ka = key(a);
  const kb = key(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const pa = pairs(ka);
  const pb = pairs(kb);
  if (pa.size < 3 || pb.size < 3) return false;
  let both = 0;
  for (const p of pa) if (pb.has(p)) both++;
  return both / (pa.size + pb.size - both) >= 0.85;
}
