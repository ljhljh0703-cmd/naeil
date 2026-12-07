// 화면에 보이는 말과 시각 표시. 한곳에 모아 두면 화면마다 같은 말을 쓴다.
import type { BlockedReason, Status } from "./today.js";

export const STATUS: Record<Status, string> = { todo: "할 일", doing: "진행 중", done: "완료" };

export const BLOCKED: Record<BlockedReason, string> = {
  my_decision: "골라야 해요",
  ai_working: "AI 작업 중",
  external: "외부 응답 대기",
  tech: "기술 문제",
};

export const ACTION: Record<string, string> = {
  create: "생성",
  status: "상태 변경",
  update: "수정",
  block: "보류",
  unblock: "보류 해제",
  trash: "휴지통",
  revive: "되돌림",
  import: "가져옴",
  ask: "결정 요청",
  decide: "결정",
  "done-claimed": "AI가 끝냈다고 보고",
  "decide-closed": "질문 닫힘",
  hold: "잡음",
  release: "놓음",
  merge: "합침",
  "merge-in": "같은 일에 합침",
  sorted: "제자리로 옮김",
};

// 가져오기 기록 한 줄의 「무엇이 바뀌었나」 (M1-3)
export const IMPORT_CHANGE: Record<string, string> = {
  create: "가져옴",
  update: "출처에서 고침",
  close: "출처에서 끝남",
  reopen: "출처에서 다시 열림",
};

const timeFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const dayFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "long",
  day: "numeric",
});

export const todayFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  weekday: "long",
});

export const timeOf = (iso: string) => timeFmt.format(new Date(iso));
export const dayOf = (iso: string) => dayFmt.format(new Date(iso));

export const dLabel = (n: number) => (n === 0 ? "오늘 마감" : n > 0 ? `D-${n}` : `${-n}일 지남`);

// 누가 했나는 「나」 「AI」 「가져옴」 셋만. 도구 이름과 세션 번호는 화면에 내지 않는다 (작가 2026-12-07 「세션 번호 보이는 것도 열받아」)
export const whoOf = (c: { actor: string; actorKind?: string | null }) =>
  c.actorKind === "human"
    ? "나"
    : c.actorKind === "ai"
      ? "AI"
      : c.actor === "import"
        ? "가져옴"
        : "AI";
