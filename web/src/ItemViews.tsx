// 카드와 상세 칸을 그리는 공통 부품. 종류별 화면은 만들지 않고 items.ts 의 모양만 받는다.
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";
import type { VerificationStatus } from "../../src/verification.js";
import { api } from "./api.js";
import { CategoryIcon, categoryLabel, StatusMark } from "./icons.js";
import {
  type Action,
  type CardModel,
  type DetailModel,
  hrefFor,
  type ItemRef,
  refKey,
  type Section,
} from "./items.js";
import { timeOf } from "./labels.js";
import type { Tag } from "./tags.js";

export type OpenFn = (ref: ItemRef, list: ItemRef[], opener: HTMLElement) => void;
export type ActFn = (ref: ItemRef, action: Action, value?: string) => void;

// 카드 전체를 누를 수 있게. 제목은 진짜 링크(새 탭·주소 복사 가능), 그 위에 덮개를 늘려 카드 어디를 눌러도 열린다.
// 카드 안 버튼은 덮개 위로 올린다 (버튼 안에 버튼을 넣지 않는다).
export function ItemCard({
  card,
  list,
  onOpen,
  onAction,
  selected,
}: {
  card: CardModel;
  list: ItemRef[];
  onOpen: OpenFn;
  onAction?: ActFn;
  selected?: boolean;
}) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // 새 탭은 브라우저에 맡김
    e.preventDefault();
    onOpen(card.ref, list, e.currentTarget);
  };
  return (
    <li className={`item-card ${selected ? "selected" : ""}`} data-ref={refKey(card.ref)}>
      <a
        className="card-link"
        href={hrefFor(card.ref)}
        onClick={click}
        aria-current={selected || undefined}
      >
        {card.mark && <StatusMark mark={card.mark} />}
        {card.tag && <TagChip tag={card.tag} />}
        {card.title}
      </a>
      {((card.status && !card.mark) || card.chips?.length || card.meta) && (
        <span className="card-meta">
          {card.status && !card.mark && (
            <span className={`chip tone-${card.status.tone ?? "neutral"}`}>
              {card.status.label}
            </span>
          )}
          {card.chips?.map((c) => (
            <span key={c.label} className={`chip tone-${c.tone ?? "neutral"}`}>
              {c.label}
            </span>
          ))}
          {card.meta && <span className="meta-text">{card.meta}</span>}
        </span>
      )}
      {card.quickAction && onAction && (
        <button
          type="button"
          className="small card-action"
          onClick={() => onAction(card.ref, card.quickAction as Action)}
          aria-label={`「${card.title}」 ${card.quickAction.label}`}
        >
          {card.quickAction.label}
        </button>
      )}
    </li>
  );
}

// 프로젝트 표지 (「회귀-12」). 색은 styles.css 의 .ptag-<색>
// 분류 그림 + 「회귀-12」. 색은 쓰지 않는다 (작가 2026-11-30 「색이 아닌 아이콘으로」)
export function TagChip({ tag }: { tag: Tag }) {
  return (
    <span className="ptag" title={`${categoryLabel(tag.category)}: ${tag.name}`}>
      <CategoryIcon category={tag.category} size={14} />
      {tag.label}
    </span>
  );
}

// grouped 면 프로젝트별로 묶는다 (처음 나온 순서). 묶음 머리 = 표지 + 프로젝트 이름. 앞뒤 넘기기 순서는 묶은 순서
export function CardList({
  cards,
  onOpen,
  onAction,
  openRef,
  empty,
  grouped,
}: {
  cards: CardModel[];
  onOpen: OpenFn;
  onAction?: ActFn;
  openRef: ItemRef | null;
  empty: string;
  grouped?: boolean;
}) {
  if (cards.length === 0) return <p className="muted">{empty}</p>;
  const groups: { key: string; tag?: Tag; cards: CardModel[] }[] = [];
  for (const c of cards) {
    const key = grouped ? (c.tag?.projectId ?? "") : "all";
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, tag: c.tag, cards: [] };
      groups.push(g);
    }
    g.cards.push(c);
  }
  const list = groups.flatMap((g) => g.cards.map((c) => c.ref));
  const ul = (items: CardModel[]) => (
    <ul className="cards">
      {items.map((c) => (
        <ItemCard
          key={refKey(c.ref)}
          card={c}
          list={list}
          onOpen={onOpen}
          onAction={onAction}
          selected={!!openRef && refKey(openRef) === refKey(c.ref)}
        />
      ))}
    </ul>
  );
  if (!grouped) return ul(cards);
  return (
    <div className="card-groups">
      {groups.map((g) => (
        <div className="card-group" key={g.key}>
          <p className="group-head">
            {g.tag ? (
              <>
                <CategoryIcon category={g.tag.category} size={16} />
                {g.tag.name}
              </>
            ) : (
              "프로젝트 없음"
            )}
            <span className="count">{g.cards.length}</span>
          </p>
          {ul(g.cards)}
        </div>
      ))}
    </div>
  );
}

// 고르기·날짜 칸. 이름표를 같이 보여 준다 (화면낭독기도 같은 이름을 읽음)
// 글 칸. 빈 이름과 바뀌지 않은 이름은 저장 버튼을 끈다. 바깥 값이 바뀌면(저장 뒤 새로 불러옴) 칸도 새 값으로
function TextControl({
  id,
  label,
  value,
  maxLength,
  onSave,
}: {
  id: string;
  label: string;
  value: string;
  maxLength: number;
  onSave: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const next = draft.trim();
  const can = next.length > 0 && next !== value;
  return (
    <form
      className="control text-control"
      onSubmit={(e) => {
        e.preventDefault();
        if (can) onSave(next);
      }}
    >
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={draft}
        maxLength={maxLength}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button type="submit" className="small" disabled={!can}>
        저장
      </button>
    </form>
  );
}

function ControlView({ action, onChange }: { action: Action; onChange: (v: string) => void }) {
  const id = useId();
  const c = action.control;
  if (!c) return null;
  if (c.kind === "text") {
    return (
      <TextControl
        id={id}
        label={action.label}
        value={c.value}
        maxLength={c.maxLength}
        onSave={onChange}
      />
    );
  }
  return (
    <div className="control">
      <label htmlFor={id}>{action.label}</label>
      {c.kind === "select" ? (
        <select id={id} value={c.value} onChange={(e) => onChange(e.target.value)}>
          {c.choices.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input id={id} type="date" value={c.value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

const VERDICT_LABEL = { pass: "통과", fail: "실패", stale: "낡음", unknown: "모름" };
const AUTHOR_LABEL = { waiting: "기다림", confirmed: "확인함", "changes-requested": "다시 확인" };

function VerificationSummary({ taskId }: { taskId: string }) {
  const [summary, setSummary] = useState<VerificationStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api.verificationStatus(taskId).then(
      (data) => {
        if (active) setSummary(data);
      },
      (err: Error) => {
        if (active) setError(err.message);
      },
    );
    return () => {
      active = false;
    };
  }, [taskId]);
  if (error) return <p role="alert">{error}</p>;
  if (!summary) return <p role="status">검증 기록을 불러오는 중</p>;
  return (
    <dl className="fields">
      <div>
        <dt>수정됨</dt>
        <dd>
          {summary.fixedCommit ? (
            <code title={summary.fixedCommit}>{summary.fixedCommit.slice(0, 12)}</code>
          ) : (
            "커밋 없음"
          )}
        </dd>
      </div>
      <div>
        <dt>검증됨</dt>
        <dd>
          {VERDICT_LABEL[summary.verdict]}
          {summary.run && (
            <>
              {" "}
              /{" "}
              <a href={summary.run.evidenceUrl} target="_blank" rel="noopener noreferrer">
                실행 기록
              </a>
            </>
          )}
        </dd>
      </div>
      <div>
        <dt>사람 확인</dt>
        <dd>{AUTHOR_LABEL[summary.author]}</dd>
      </div>
    </dl>
  );
}

function SectionView({
  s,
  onOpen,
  onAction,
  itemRef,
}: {
  s: Section;
  onOpen: OpenFn;
  onAction: ActFn;
  itemRef: ItemRef;
}) {
  const collapsed = s.kind === "actions" && s.collapsed;
  const actions = s.kind === "actions" && (
    <div className="row">
      {s.actions.map((a) =>
        a.control ? (
          <ControlView key={a.id} action={a} onChange={(v) => onAction(itemRef, a, v)} />
        ) : a.href ? (
          <a
            className="action-link"
            key={a.id}
            href={a.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {a.label}
          </a>
        ) : (
          <button
            key={a.id}
            type="button"
            className={a.tone === "primary" ? "primary" : a.tone === "danger" ? "ghost danger" : ""}
            onClick={() => onAction(itemRef, a)}
          >
            {a.label}
          </button>
        ),
      )}
    </div>
  );
  return (
    <section className={`d-section d-${s.kind}`} aria-label={"title" in s ? s.title : undefined}>
      {collapsed ? (
        <details>
          <summary>{s.title}</summary>
          {actions}
        </details>
      ) : (
        <>
          {"title" in s && s.title && <h3>{s.title}</h3>}
          {s.kind === "verification" && (
            <>
              <VerificationSummary key={s.revision} taskId={itemRef.id} />
              <ControlView
                action={s.commit}
                onChange={(value) => onAction(itemRef, s.commit, value)}
              />
            </>
          )}
          {actions}
        </>
      )}
      {s.kind === "fields" && (
        <dl className="fields">
          {s.fields.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {s.kind === "body" && (
        <>
          {s.note && <p className="note">{s.note}</p>}
          {/* 글은 글자로만 보인다. 외부 입력 안의 태그가 화면에서 실행되지 않게 */}
          <p className="body-text">{s.text}</p>
        </>
      )}
      {s.kind === "timeline" && (
        <ol className="timeline">
          {s.events.map((e) => (
            <li key={`${e.at}-${e.text}`}>
              <span className="when">{timeOf(e.at)}</span>
              {e.who && <span className="who">{e.who}</span>}
              <span>{e.text}</span>
            </li>
          ))}
        </ol>
      )}
      {s.kind === "list" && <CardList cards={s.items} onOpen={onOpen} openRef={null} empty="" />}
    </section>
  );
}

// 상세 칸. PC 는 오른쪽 옆 패널(뒤 목록을 계속 누를 수 있음), 폰은 전체 화면. full 이면 페이지 하나로.
export function DetailPanel({
  detail,
  position,
  onClose,
  onMove,
  onOpen,
  onAction,
  onExpand,
  full,
  loading = false,
}: {
  detail: DetailModel | null;
  position: { index: number; total: number } | null;
  onClose: () => void;
  onMove: (step: 1 | -1) => void;
  onOpen: OpenFn;
  onAction: ActFn;
  onExpand: (ref: ItemRef) => void;
  full: boolean;
  loading?: boolean; // 첫 불러오기 전: 「찾을 수 없습니다」 대신 「불러오는 중」
}) {
  const head = useRef<HTMLHeadingElement>(null);
  const key = detail ? refKey(detail.ref) : "";
  // 열리거나 다른 항목으로 바뀌면 제목으로 포커스 (키보드 사용자가 열린 걸 알게)
  // biome-ignore lint/correctness/useExhaustiveDependencies: key 가 바뀔 때만
  useEffect(() => {
    head.current?.focus();
  }, [key]);

  return (
    <aside className={full ? "detail full" : "detail"} aria-labelledby="detail-title">
      <div className="detail-head">
        <span className="kind">{detail?.kindLabel ?? ""}</span>
        <div className="head-actions">
          {position && position.total > 1 && (
            <>
              <span className="pos">
                {position.index + 1} / {position.total}
              </span>
              <button
                type="button"
                className="icon"
                onClick={() => onMove(-1)}
                aria-label="이전 항목 (K)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 10l4-4 4 4" />
                </svg>
              </button>
              <button
                type="button"
                className="icon"
                onClick={() => onMove(1)}
                aria-label="다음 항목 (J)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>
            </>
          )}
          {detail && !full && (
            <button
              type="button"
              className="icon"
              aria-label="크게 보기"
              onClick={() => onExpand(detail.ref)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M9 3h4v4M7 13H3V9M13 3L9 7M3 13l4-4" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="icon"
            onClick={onClose}
            aria-label={full ? "오늘 화면으로" : "닫기 (Esc)"}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
      </div>
      {detail ? (
        <div className="detail-body">
          <h2 id="detail-title" ref={head} tabIndex={-1}>
            {detail.title}
          </h2>
          {(detail.status || detail.meta) && (
            <p className="meta">
              {detail.status && (
                <span className={`chip tone-${detail.status.tone ?? "neutral"}`}>
                  {detail.status.label}
                </span>
              )}
              {detail.meta}
            </p>
          )}
          {detail.sections.map((s) => (
            <SectionView
              key={s.id}
              s={s}
              onOpen={onOpen}
              onAction={onAction}
              itemRef={detail.ref}
            />
          ))}
        </div>
      ) : loading ? (
        <div className="detail-body">
          <h2 id="detail-title" ref={head} tabIndex={-1} aria-busy="true">
            불러오는 중입니다
          </h2>
        </div>
      ) : (
        <div className="detail-body">
          <h2 id="detail-title" ref={head} tabIndex={-1}>
            찾을 수 없습니다
          </h2>
          <p className="muted">휴지통에 들어갔거나 지워진 항목입니다.</p>
        </div>
      )}
    </aside>
  );
}
