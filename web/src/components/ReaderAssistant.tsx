import { useEffect, useMemo, useState } from "react";

import {
  itemTitleRequest,
  parseTagSuggestions,
  parseTitle,
  summaryRequest,
  tagSuggestionRequest,
  type ItemSource,
} from "../assistant/prompts.ts";
import { useAssistantTask } from "../assistant/useAssistantTask.ts";
import { AssistantDraft, AssistantProgress, summarizeFields } from "./AssistantParts.tsx";

export interface ReaderAssistantItem {
  id: string;
  title?: string | null;
  url: string;
  excerpt?: string | null;
  note?: string | null;
  tags: string[];
}

/**
 * Assistance for one open save. Every request starts from a button, the line
 * under the actions says what it sends, and results are proposals: dismissing
 * one changes nothing, accepting one is the same edit the owner could type.
 */
export function ReaderAssistant({
  busy,
  item,
  loadCaptured,
  onAddTags,
  onAppendToNote,
  onOpenSettings,
  onSetTitle,
  vocabulary,
}: {
  busy: boolean;
  item: ReaderAssistantItem;
  loadCaptured: () => Promise<string | null>;
  onAddTags: (tags: string[]) => Promise<boolean>;
  onAppendToNote: (text: string) => Promise<boolean>;
  onOpenSettings: () => void;
  onSetTitle: (title: string) => Promise<boolean>;
  vocabulary: string[];
}) {
  const task = useAssistantTask();
  const { snapshot, state } = task;
  const [includeNote, setIncludeNote] = useState(false);
  const [captured, setCaptured] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const hasNote = Boolean(item.note?.trim());
  const note = includeNote && hasNote;

  useEffect(() => {
    let cancelled = false;
    setCaptured(null);
    void loadCaptured().then((text) => {
      if (!cancelled) setCaptured(text);
    }, () => undefined);
    task.reset();
    return () => {
      cancelled = true;
    };
    // A different save starts clean; the captured page belongs to the save.
  }, [item.id]);

  const source: ItemSource = {
    title: item.title ?? null,
    url: item.url,
    excerpt: item.excerpt ?? null,
    note: item.note ?? null,
    captured,
  };

  const suggestions = useMemo(
    () => state.kind === "done" && state.task.id === "tags"
      ? parseTagSuggestions(state.text, vocabulary, item.tags)
      : [],
    [state, vocabulary, item.tags],
  );

  const proposedTitle = state.kind === "done" && state.task.id === "title"
    ? parseTitle(state.text)
    : null;

  useEffect(() => {
    setSelected(new Set(suggestions.filter(({ existing }) => existing).map(({ tag }) => tag)));
  }, [suggestions]);

  if (snapshot.status !== "ready" && snapshot.status !== "locked") return null;
  const preset = snapshot.preset!;
  const working = state.kind === "working" || state.kind === "consent";
  const preview = tagSuggestionRequest(source, note, vocabulary);
  const sent = summarizeFields(preview.fields);

  function toggle(tag: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }

  async function addSelected() {
    const tags = suggestions.map(({ tag }) => tag).filter((tag) => selected.has(tag));
    if (tags.length > 0 && (await onAddTags(tags))) task.reset();
  }

  function suggestTitle(rejected: string | null = null) {
    void task.run({ id: "title", label: "Suggest title", request: itemTitleRequest(source, note, rejected), stream: false });
  }

  async function acceptTitle() {
    if (proposedTitle && (await onSetTitle(proposedTitle))) task.reset();
  }

  async function appendSummary() {
    if (state.kind === "done" && (await onAppendToNote(state.text))) task.reset();
  }

  return (
    <section aria-labelledby="reader-assistant-heading" className="assistant-block assistant-block-reader">
      {/* Built from the Reader tools' own parts, so asking looks like every
          other action in the panel. */}
      <div className="tool-section">
        <h2 className="tool-label" id="reader-assistant-heading">
          Ask
        </h2>
        {snapshot.status === "ready" ? (
          <div className="tool-rows">
            <button
              className="tool-row"
              disabled={working}
              onClick={() => void task.run({ id: "tags", label: "Suggest tags", request: tagSuggestionRequest(source, note, vocabulary), stream: false })}
              type="button"
            >
              Suggest tags
              <small>you pick which to add</small>
            </button>
            <button
              className="tool-row"
              disabled={working}
              onClick={() => void task.run({ id: "summary", label: "Summarize", request: summaryRequest(source, note), stream: true })}
              type="button"
            >
              Summarize
              <small>can be added to your note</small>
            </button>
            <button
              className="tool-row"
              disabled={working}
              onClick={() => suggestTitle()}
              type="button"
            >
              Suggest title
              <small>replaces the title if used</small>
            </button>
          </div>
        ) : null}
        {snapshot.status === "locked" ? (
          <div className="tool-rows">
            <button className="tool-row" onClick={onOpenSettings} type="button">
              Enter {preset.label} key
              <small>opens Settings</small>
            </button>
          </div>
        ) : (
          <dl className="tool-facts" title={task.destination}>
            <div>
              <dt>Sends</dt>
              <dd>{sent.names.join(", ")}</dd>
            </div>
            <div>
              <dt>Size</dt>
              <dd>{sent.size} characters{sent.trimmed ? ", trimmed to fit" : ""}</dd>
            </div>
            <div>
              <dt>To</dt>
              <dd>{preset.label} · {snapshot.settings?.model}</dd>
            </div>
            {hasNote ? (
              <div>
                <dt>Note</dt>
                <dd>
                  <label className="assistant-inline-check">
                    <input
                      checked={includeNote}
                      disabled={working}
                      onChange={(event) => setIncludeNote(event.target.checked)}
                      type="checkbox"
                    />
                    include my note
                  </label>
                </dd>
              </div>
            ) : null}
          </dl>
        )}
      </div>

      <AssistantProgress onOpenSettings={onOpenSettings} task={task} />

      {state.kind === "done" && state.task.id === "tags" ? (
        suggestions.length === 0 ? (
          <div className="assistant-row">
            <p className="assistant-note">No new tags.</p>
            <div className="assistant-actions">
              <button className="assistant-action assistant-action-quiet" onClick={task.reset} type="button">Dismiss</button>
            </div>
          </div>
        ) : (
          <fieldset className="assistant-row assistant-tags">
            <legend>Suggested tags</legend>
            <div className="assistant-tag-list">
              {suggestions.map(({ tag, existing }) => (
                <button
                  aria-pressed={selected.has(tag)}
                  className="assistant-tag"
                  key={tag}
                  onClick={() => toggle(tag)}
                  type="button"
                >
                  {tag}
                  {existing ? null : <small>new</small>}
                </button>
              ))}
            </div>
            <div className="assistant-actions">
              <button
                className="assistant-action assistant-action-primary"
                disabled={busy || selected.size === 0}
                onClick={() => void addSelected()}
                type="button"
              >
                {selected.size === 0 ? "Add tags" : `Add ${selected.size} ${selected.size === 1 ? "tag" : "tags"}`}
              </button>
              <button className="assistant-action assistant-action-quiet" onClick={task.reset} type="button">Dismiss</button>
            </div>
          </fieldset>
        )
      ) : null}

      {state.kind === "done" && state.task.id === "title" ? (
        proposedTitle ? (
          <div className="assistant-row assistant-title-row">
            <p><small>Suggested title</small> <strong>{proposedTitle}</strong></p>
            <div className="assistant-actions">
              <button className="assistant-action assistant-action-primary" disabled={busy} onClick={() => void acceptTitle()} type="button">
                Use
              </button>
              <button className="assistant-action" onClick={() => suggestTitle(proposedTitle)} type="button">Another</button>
              <button className="assistant-action assistant-action-quiet" onClick={task.reset} type="button">Dismiss</button>
            </div>
          </div>
        ) : (
          <div className="assistant-row assistant-title-row">
            <p className="assistant-error" role="alert">The model did not return a usable title.</p>
            <div className="assistant-actions">
              <button className="assistant-action" onClick={() => suggestTitle()} type="button">Try again</button>
              <button className="assistant-action assistant-action-quiet" onClick={task.reset} type="button">Dismiss</button>
            </div>
          </div>
        )
      ) : null}

      {state.kind === "done" && state.task.id === "summary" ? (
        <div className="assistant-row">
          <AssistantDraft text={state.text} />
          <div className="assistant-actions">
            <button className="assistant-action assistant-action-primary" disabled={busy} onClick={() => void appendSummary()} type="button">
              Add to note
            </button>
            <button className="assistant-action" onClick={() => void navigator.clipboard?.writeText(state.text)} type="button">Copy</button>
            <button className="assistant-action assistant-action-quiet" onClick={task.reset} type="button">Discard</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
