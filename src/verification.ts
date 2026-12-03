import type { Store, Who } from "./db/store.js";
import { BadInput } from "./errors.js";

export type VerificationInput = {
  issueUrl: string;
  executionId: string;
  commit: string;
  result: "pass" | "fail";
  finishedAt: string;
  evidenceUrl: string;
};

export type VerificationRun = VerificationInput & { recordedBy: string; recordedAt: string };

export type VerificationStatus = {
  fixedCommit: string | null;
  verdict: VerificationInput["result"] | "stale" | "unknown";
  author: "waiting" | "confirmed" | "changes-requested";
  run: VerificationRun | null;
};

export function normalizeCommit(commit: string): string {
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/i.test(commit)) {
    throw new BadInput("전체 커밋 번호를 입력해 주세요");
  }
  return commit.toLowerCase();
}

function address(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BadInput("원문과 실행 기록의 주소를 확인해 주세요");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new BadInput("원문과 실행 기록에는 http 또는 https 주소를 써 주세요");
  }
  return url.href;
}

// naeil이 실행 결과 원본을 받는 경계. 수신 위치를 바꿀 때 이 호출을 맞춘다.
export function receiveVerification(
  store: Store,
  who: Who,
  taskId: string,
  input: VerificationInput,
) {
  const finished = new Date(input.finishedAt);
  if (Number.isNaN(finished.getTime())) throw new BadInput("검사가 끝난 시각을 확인해 주세요");
  return store.recordVerification(who, taskId, {
    ...input,
    issueUrl: address(input.issueUrl),
    evidenceUrl: address(input.evidenceUrl),
    commit: normalizeCommit(input.commit),
    finishedAt: finished.toISOString(),
  });
}
