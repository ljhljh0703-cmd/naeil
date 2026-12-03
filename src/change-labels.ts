// 화면과 인수인계에서 함께 쓰는 변경 기록 이름.
export const ACTION: Record<string, string> = {
  create: "생성",
  status: "상태 변경",
  "verification-recorded": "검사 실행 기록",
  "fix-commit": "수정 커밋 변경",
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
};

export const heldByLabel = (value: string) => value.replaceAll(" · ", " / ");
