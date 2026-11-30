// 분류 그림과 상태 모양 (0.10.0, 작가 선택 2026-11-30 「가 시안, 색이 아닌 아이콘으로」).
// 글을 읽기 전에 눈이 먼저 알아보게: 프로젝트는 분류 그림, 할 일 상태는 모양 (빈 원, 반 찬 원, 물음표, 꽉 찬 원)
import type { ReactElement } from "react";
import type { ProjectCategory } from "./api.js";

export const CATEGORIES: { id: ProjectCategory; label: string }[] = [
  { id: "game", label: "게임" },
  { id: "ax", label: "AX" },
  { id: "job", label: "취업" },
  { id: "writing", label: "글" },
  { id: "study", label: "학습" },
  { id: "tool", label: "도구" },
];

export const categoryLabel = (c: ProjectCategory | null | undefined) =>
  CATEGORIES.find((x) => x.id === c)?.label ?? "분류 없음";

const PATHS: Record<ProjectCategory | "none", ReactElement> = {
  game: (
    <>
      <rect x="2" y="7" width="20" height="11" rx="4" />
      <path d="M7 11v3M5.5 12.5h3" />
      <circle cx="16" cy="11.5" r="0.6" />
      <circle cx="18" cy="13.5" r="0.6" />
    </>
  ),
  ax: (
    <>
      <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </>
  ),
  job: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18" />
    </>
  ),
  writing: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="M13.5 6.5l4 4" />
    </>
  ),
  study: (
    <>
      <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" />
      <path d="M4 19V5M9 8h6" />
    </>
  ),
  tool: (
    <path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8V21h3.2l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.5-.6-.6-2.5z" />
  ),
  none: <circle cx="12" cy="12" r="7" strokeDasharray="3 3" />,
};

// 그림만으로도 뜻을 읽어 주게 title 을 단다. 옆에 글이 같이 있으면 decorative 로 숨긴다
export function CategoryIcon({
  category,
  size = 16,
  decorative = true,
}: {
  category: ProjectCategory | null | undefined;
  size?: number;
  decorative?: boolean;
}) {
  return (
    <svg
      className="cat-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={decorative || undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : categoryLabel(category)}
    >
      {PATHS[category ?? "none"]}
    </svg>
  );
}

export type Mark = "todo" | "doing" | "ask" | "done";
export const MARK_LABEL: Record<Mark, string> = {
  todo: "할 일",
  doing: "하는 중",
  ask: "골라야 해요",
  done: "끝",
};

// 상태 모양. 화면낭독기는 aria-label 로 상태 이름을 읽는다
export function StatusMark({ mark }: { mark: Mark }) {
  return (
    <span className={`smark smark-${mark}`} role="img" aria-label={`상태 ${MARK_LABEL[mark]}`}>
      {mark === "ask" ? "?" : ""}
    </span>
  );
}
