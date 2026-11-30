// 프로젝트 표지: 짧은 이름 + 색 (0.9.0, 작가 요청 2026-11-30 「같은 프로젝트에서 나온 작업끼린 한 눈에」).
// 일에는 「회귀-12」처럼 표지와 번호를 붙인다 (Jira 의 NAEIL-42). 짧은 이름과 색은 작가가 고치고, 비어 있으면 여기서 정한다
import { PROJECT_COLORS, type Project, type ProjectCategory, type ProjectColor } from "./api.js";

// short = 짧은 이름, label = 화면에 쓰는 글 (번호가 있으면 「회귀-12」)
export type Tag = {
  projectId: string;
  short: string;
  label: string;
  color: ProjectColor;
  name: string;
  category: ProjectCategory | null;
};

export const COLOR_NAME: Record<ProjectColor, string> = {
  red: "빨강",
  orange: "주황",
  yellow: "노랑",
  green: "초록",
  teal: "청록",
  blue: "파랑",
  purple: "보라",
  pink: "분홍",
  gray: "회색",
};

// 이름 첫 낱말. 4자를 넘으면 한글은 앞 2자, 그 밖은 앞 4자 (「내일은내일」 → 「내일」, 「Coursera」 → 「Cour」)
export function shortOf(p: Pick<Project, "name" | "shortName">): string {
  if (p.shortName) return p.shortName;
  const word = [...(p.name.trim().split(/\s+/)[0] ?? "")];
  if (word.length <= 4) return word.join("");
  return word.slice(0, /[가-힣]/.test(word[0] ?? "") ? 2 : 4).join("");
}

// 색을 안 정했으면 프로젝트 번호로 고른다 (회색은 빼고). 같은 프로젝트는 늘 같은 색
export function colorOf(p: Pick<Project, "id" | "color">): ProjectColor {
  if (p.color) return p.color;
  let h = 0;
  for (const ch of p.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PROJECT_COLORS[h % (PROJECT_COLORS.length - 1)] as ProjectColor;
}

export function tagOf(
  projects: Project[],
  projectId: string,
  number?: number | null,
): Tag | undefined {
  const p = projects.find((x) => x.id === projectId);
  if (!p) return undefined;
  const short = shortOf(p);
  return {
    projectId,
    short,
    label: number ? `${short}-${number}` : short,
    color: colorOf(p),
    name: p.name,
    category: p.category ?? null,
  };
}
