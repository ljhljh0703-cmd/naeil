import type Database from "better-sqlite3";
import type { ActorKind } from "./db/store.js";
import { AppError, BadInput, Forbidden, RuleViolation } from "./errors.js";

const FIELDS = `issue_url AS issueUrl, execution_id AS executionId,
  commit_sha AS "commit", result, finished_at AS finishedAt, evidence_url AS evidenceUrl,
  recorded_by AS recordedBy, recorded_at AS recordedAt`;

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

type Receipt = {
  workspace: string;
  taskId: string;
  actor: string;
  kind: ActorKind | null;
  issueUrl: () => string | null;
  now: () => string;
  log: (run: VerificationRun) => void;
};

// 실행 결과 수신 경계. 주소 확인, 저장과 재전송 판정은 여기서 맡는다.
export function receiveVerification(
  db: Database.Database,
  context: Receipt,
  input: VerificationInput,
): VerificationRun {
  if (context.kind !== "ci") throw new Forbidden("자동 검사 API 키로만 실행 결과를 남길 수 있어요");
  const finished = new Date(input.finishedAt);
  if (Number.isNaN(finished.getTime())) throw new BadInput("검사가 끝난 시각을 확인해 주세요");
  const run = {
    ...input,
    issueUrl: address(input.issueUrl),
    evidenceUrl: address(input.evidenceUrl),
    commit: normalizeCommit(input.commit),
    finishedAt: finished.toISOString(),
  };
  return db.transaction(() => {
    if (context.issueUrl() !== run.issueUrl) {
      throw new RuleViolation("ops-issue-changed", "현재 연결된 운영 이슈와 원문 주소가 달라요");
    }
    const scope = [context.workspace, context.taskId, run.issueUrl, run.executionId];
    const inserted = db
      .prepare(`INSERT INTO verification_runs
        (workspace_id, task_id, issue_url, execution_id, commit_sha, result, finished_at, evidence_url, recorded_by, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING ${FIELDS}`)
      .get(
        ...scope,
        run.commit,
        run.result,
        run.finishedAt,
        run.evidenceUrl,
        context.actor,
        context.now(),
      ) as VerificationRun | undefined;
    if (inserted) {
      context.log(inserted);
      return inserted;
    }
    const previous = db
      .prepare(`SELECT ${FIELDS} FROM verification_runs
        WHERE workspace_id = ? AND task_id = ? AND issue_url = ? AND execution_id = ?`)
      .get(...scope) as VerificationRun | undefined;
    if (
      previous?.commit === run.commit &&
      previous.result === run.result &&
      previous.finishedAt === run.finishedAt &&
      previous.evidenceUrl === run.evidenceUrl
    ) {
      return previous;
    }
    throw new AppError(
      409,
      "verification-conflict",
      "검사 결과 충돌",
      "같은 실행 번호로 이미 다른 검사 결과를 받았어요",
    );
  })();
}

export function listVerificationRuns(
  db: Database.Database,
  workspace: string,
  taskId: string,
  issueUrl: string | null,
): VerificationRun[] {
  if (!issueUrl) return [];
  return db
    .prepare(`SELECT ${FIELDS} FROM verification_runs
      WHERE workspace_id = ? AND task_id = ? AND issue_url = ?
      ORDER BY finished_at DESC, execution_id DESC LIMIT 50`)
    .all(workspace, taskId, issueUrl) as VerificationRun[];
}

export function latestVerificationRun(
  db: Database.Database,
  workspace: string,
  taskId: string,
  issueUrl: string,
  commit: string,
): VerificationRun | null {
  return (
    (db
      .prepare(`SELECT ${FIELDS} FROM verification_runs
        WHERE workspace_id = ? AND task_id = ? AND issue_url = ?
        ORDER BY (commit_sha = ?) DESC, finished_at DESC, execution_id DESC LIMIT 1`)
      .get(workspace, taskId, issueUrl, commit) as VerificationRun | undefined) ?? null
  );
}
