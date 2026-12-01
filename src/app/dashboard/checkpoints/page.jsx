"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useSchoolData } from "@/context/SchoolDataContext";
import { canManageRoster } from "@/domain/roles";
import { listClasses } from "@/domain/classGroups";
import { resolveGroup } from "@/lib/duties";
import { daysLabel, parseHHMM, removeCheckpoint, saveCheckpoint, setCheckpointActive, toHHMM, useRoster } from "@/lib/roster";
import { describeError } from "@/lib/errors";
import { haptics } from "@/lib/haptics";
import { fmtTime, plural } from "@/utils/format";
import { Empty, ErrorPanel, Icon, PageHead, Segmented, Skeleton, useFeedback } from "@/components/dash/ui";
import GroupEditorDialog from "@/components/dash/GroupEditorDialog";

/**
 * The coordinator's roster desk — the web version of the app's Checkpoints
 * screen: which checkpoints the school takes, which groups each is split into,
 * who marks each group, and on which days.
 *
 * Two ways to read the same roster, because the school asks both questions:
 *  - By checkpoint: "who is covering Dinner?" — the timetable, top to bottom.
 *  - By class: "is 6 Krishna counted at every checkpoint today?" — where a gap
 *    in the safety net actually shows up.
 *
 * The built-in registers (Morning attendance per class, Mangalarati, meals,
 * night) are made by the nightly generator from the register itself, not
 * from a group here; they are shown as a count so a card does not look empty.
 */
const VIEWS = [
  { value: "checkpoint", label: "By checkpoint" },
  { value: "class", label: "By class" },
];

const blank = { id: null, name: "", start: "", end: "", mandatoryEscalation: false };

export default function CheckpointsPage() {
  const { user } = useAuth();
  const { duties, students, staffName, refresh } = useSchoolData();
  const feedback = useFeedback();
  const { checkpoints, groups, loading, error, reload, applyCheckpoint } = useRoster();
  const [view, setView] = useState("checkpoint");
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [editing, setEditing] = useState(null); // group editor
  const [classOpen, setClassOpen] = useState(null);
  const draftRef = useRef(null);
  const classRef = useRef(null);

  useEffect(() => {
    const el = draftRef.current;
    if (draft && el && !el.open) el.showModal();
  }, [draft]);
  useEffect(() => {
    const el = classRef.current;
    if (classOpen && el && !el.open) el.showModal();
  }, [classOpen]);

  const groupsBy = useMemo(() => {
    const m = {};
    groups.forEach((g) => (m[g.checkpointId] = m[g.checkpointId] || []).push(g));
    return m;
  }, [groups]);

  // Today's registers the generator made without a group behind them.
  const builtinBy = useMemo(() => {
    const m = {};
    duties.forEach((d) => {
      if (d.defaultId) return;
      const e = (m[d.checkpointId] = m[d.checkpointId] || { classes: 0 });
      if (d.classKey !== "*|VEDIC") e.classes += 1;
    });
    return m;
  }, [duties]);

  const classes = useMemo(() => listClasses(students), [students]);

  /** For each class, today's duties that cover at least one of its students. */
  const coverage = useMemo(() => {
    const byClass = {};
    classes.forEach((c) => (byClass[c.key] = []));
    duties.forEach((d) => {
      const seen = new Set();
      resolveGroup(d, students).forEach((s) => {
        if (seen.has(s.key)) return;
        seen.add(s.key);
        byClass[s.key]?.push(d);
      });
    });
    Object.values(byClass).forEach((list) => list.sort((a, b) => a.start - b.start));
    return byClass;
  }, [classes, duties, students]);

  // A gap is a checkpoint MOST classes are on and this one is not.
  const usual = useMemo(() => {
    const counts = {};
    Object.values(coverage).forEach((list) =>
      new Set(list.map((d) => d.checkpointId)).forEach((id) => (counts[id] = (counts[id] || 0) + 1))
    );
    const half = classes.length / 2;
    return Object.keys(counts).filter((id) => counts[id] > half);
  }, [coverage, classes.length]);
  const missingFor = (key) => {
    const have = new Set((coverage[key] || []).map((d) => d.checkpointId));
    return usual.filter((id) => !have.has(id));
  };
  const checkpointName = (id) => checkpoints.find((c) => c.id === id)?.name || duties.find((d) => d.checkpointId === id)?.checkpoint || id;

  const fail = (e, title) => {
    const d = describeError(e, { title, message: "Nothing was changed. Try again." });
    setTimeout(() => feedback.alert({ title: d.title, message: d.message }), 0);
  };

  const afterChange = async (message) => {
    haptics.success();
    feedback.toast(message);
    await reload();
    refresh();
  };

  // ── Checkpoint add / edit ──────────────────────────────────────────────
  const draftStart = draft ? parseHHMM(draft.start) : null;
  let draftEnd = draft ? parseHHMM(draft.end) : null;
  // <input type="time"> has no 24:00; 00:00 as a closing time means midnight.
  if (draftEnd === 0) draftEnd = 1440;
  const draftProblem = !draft
    ? null
    : draft.name.trim().length < 2
      ? "Give it a name"
      : draftStart == null || draftEnd == null
        ? "Choose when it opens and closes"
        : draftEnd <= draftStart
          ? "The window has to end after it starts"
          : null;

  const openNew = () => {
    setTried(false);
    setDraft({ ...blank });
  };
  const openEdit = (cp) => {
    setTried(false);
    setDraft({ id: cp.id, name: cp.name, start: toHHMM(cp.start), end: toHHMM(cp.end % 1440), mandatoryEscalation: cp.mandatoryEscalation });
  };

  async function submitDraft(event) {
    event.preventDefault();
    setTried(true);
    if (draftProblem || saving) return;
    setSaving(true);
    try {
      const saved = await saveCheckpoint({ id: draft.id, name: draft.name.trim(), start: draftStart, end: draftEnd, mandatoryEscalation: draft.mandatoryEscalation });
      const wasNew = !draft.id;
      draftRef.current.close();
      applyCheckpoint(saved);
      await afterChange(wasNew ? `${saved.name} added · now add the groups it covers` : `${saved.name} updated`);
    } catch (e) {
      fail(e, draft.id ? "Checkpoint not updated" : "Checkpoint not added");
    } finally {
      setSaving(false);
    }
  }

  const toggleActive = (cp) => {
    const turningOff = cp.active;
    const run = async () => {
      try {
        await setCheckpointActive(cp.id, !turningOff);
        await afterChange(turningOff ? `${cp.name} switched off` : `${cp.name} is back on the roster`);
      } catch (e) {
        fail(e, "Not changed");
      }
    };
    if (!turningOff) return run();
    feedback.confirm({
      title: `Switch off ${cp.name}?`,
      message: "Today's and tomorrow's registers that nobody has started are withdrawn, and no new ones are made until you switch it back on. Registers already filled in are kept.",
      confirmLabel: "Switch off",
      destructive: true,
      onConfirm: run,
    });
  };

  const confirmRemove = (cp) =>
    feedback.confirm({
      title: `Remove ${cp.name}?`,
      message: "If it has never been marked it is deleted with its groups. If any register was ever filled in against it, it is switched off instead so that history stays readable.",
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: async () => {
        try {
          const outcome = await removeCheckpoint(cp.id);
          await afterChange(outcome === "deleted" ? `${cp.name} removed` : `${cp.name} has history, so it was switched off instead`);
        } catch (e) {
          fail(e, "Not removed");
        }
      },
    });

  if (!canManageRoster(user.role)) {
    return (
      <>
        <PageHead title="Checkpoints" />
        <section className="panel">
          <Empty title="Coordinators only">Checkpoints and their groups decide every teacher&rsquo;s day, so they are set by a coordinator or the administrator.</Empty>
        </section>
      </>
    );
  }

  const body = error ? (
    <ErrorPanel message={describeError(error).message} onRetry={reload} />
  ) : loading && !checkpoints.length ? (
    <section className="panel"><Skeleton rows={6} /></section>
  ) : null;

  return (
    <>
      <PageHead title="Checkpoints" lede="Which checkpoints the school takes, the groups each one covers, who marks them and on which days.">
        <button className="btn btn-primary" onClick={openNew}>+ New checkpoint</button>
      </PageHead>

      <div style={{ marginBottom: 16 }}>
        <Segmented label="View" value={view} onChange={setView} options={VIEWS} />
      </div>

      {body ||
        (view === "checkpoint" ? (
          checkpoints.length === 0 ? (
            <section className="panel"><Empty title="No checkpoints yet" action={<button className="btn btn-primary" onClick={openNew}>Add the first one</button>}>A name and a time window.</Empty></section>
          ) : (
            <div className="cp-list">
              {checkpoints.map((cp) => {
                const list = groupsBy[cp.id] || [];
                const builtin = builtinBy[cp.id]?.classes || 0;
                const empty = !list.length && !builtin;
                const meta = !cp.active ? "Switched off" : list.length ? plural(list.length, "group") : builtin ? `${plural(builtin, "register")} made automatically` : "No groups yet";
                return (
                  <section key={cp.id} className={`panel cp-card${cp.active ? "" : " is-off"}`}>
                    <div className="cp-top">
                      <span className="cp-time">{fmtTime(cp.start)}<small>{cp.end >= 1440 ? "midnight" : fmtTime(cp.end)}</small></span>
                      <span className="cp-title">
                        <span className="cp-name">
                          {cp.name}
                          {cp.mandatoryEscalation && <span className="chip wait plain" title="A missed register goes straight to the Principal">Escalates</span>}
                        </span>
                        <span className={`cell-sub${empty && cp.active ? " is-warn" : ""}`}>{meta}</span>
                      </span>
                      <span className="cp-actions">
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditing({ checkpointId: cp.id })}>+ Group</button>
                        <details className="cp-more">
                          <summary className="btn btn-ghost btn-sm" aria-label={`More for ${cp.name}`}>More</summary>
                          <div className="cp-menu" role="menu">
                            <button role="menuitem" onClick={(e) => { e.currentTarget.closest("details").open = false; openEdit(cp); }}>Edit name and time</button>
                            <button role="menuitem" onClick={(e) => { e.currentTarget.closest("details").open = false; toggleActive(cp); }}>{cp.active ? "Switch off" : "Switch back on"}</button>
                            <button role="menuitem" className="is-danger" onClick={(e) => { e.currentTarget.closest("details").open = false; confirmRemove(cp); }}>Remove checkpoint</button>
                          </div>
                        </details>
                      </span>
                    </div>
                    {list.length > 0 && (
                      <ul className="cp-groups">
                        {list.map((g) => (
                          <li key={g.id}>
                            <button type="button" onClick={() => setEditing({ group: g })} aria-label={`${g.label}, marked by ${staffName(g.staffId) || "a coordinator"}. Edit`}>
                              <span className="cp-group-name">{g.label}</span>
                              <span className="cp-group-who">{staffName(g.staffId) || "Unassigned"}</span>
                              <span className="cp-group-days">{daysLabel(g.days)}</span>
                              <Icon name="right" size={16} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          )
        ) : (
          <section className="panel">
            <ul className="rowlist">
              {classes.map((c) => {
                const list = coverage[c.key] || [];
                const missing = missingFor(c.key);
                return (
                  <li key={c.key}>
                    <button type="button" className="row-link" onClick={() => setClassOpen(c)}>
                      <span className="row-body">
                        <span className="cell-main" style={{ display: "block" }}>Class {c.label}</span>
                        <span className={`cell-sub${missing.length ? " is-warn" : ""}`}>
                          {missing.length
                            ? `Missing ${missing.map(checkpointName).join(", ")}`
                            : list.length
                              ? `${plural(c.students, "student")} · covered at every usual checkpoint`
                              : `${plural(c.students, "student")} · no register includes this class today`}
                        </span>
                      </span>
                      <span className="row-side">
                        <span className={`cp-count${missing.length ? " is-warn" : ""}`}>{list.length}</span>
                        <Icon name="right" size={18} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

      {/* Add / edit a checkpoint */}
      <dialog className="dlg" ref={draftRef} onClose={() => setDraft(null)} onClick={(e) => e.target === draftRef.current && !saving && draftRef.current.close()} aria-labelledby="cp-title">
        {draft && (
          <form onSubmit={submitDraft} noValidate>
            <div className="dlg-body">
              <h2 className="dlg-title" id="cp-title">{draft.id ? "Edit checkpoint" : "New checkpoint"}</h2>
              <p className="dlg-text">{draft.id ? "Changing the window moves reminders and escalation with it." : "Then add the groups it covers: a class, a band, a house or a hand-picked list."}</p>
              <label className="field">
                <span className="field-label">Name</span>
                <input className="input" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Evening sports, Choir practice…" maxLength={40} autoFocus={!draft.id} />
              </label>
              <div className="form-2">
                <label className="field">
                  <span className="field-label">Opens at</span>
                  <input className="input" type="time" value={draft.start} onChange={(e) => setDraft((d) => ({ ...d, start: e.target.value }))} />
                </label>
                <label className="field">
                  <span className="field-label">Closes at</span>
                  <input className="input" type="time" value={draft.end} onChange={(e) => setDraft((d) => ({ ...d, end: e.target.value }))} />
                  <span className="field-help">00:00 means midnight.</span>
                </label>
              </div>
              <label className="ge-check">
                <input type="checkbox" checked={draft.mandatoryEscalation} onChange={(e) => setDraft((d) => ({ ...d, mandatoryEscalation: e.target.checked }))} />
                <span><b>Mandatory escalation</b><small>A missed register goes straight to the Principal (meals and night).</small></span>
              </label>
              {tried && draftProblem && <p role="alert" style={{ color: "var(--negative)", marginTop: 14 }}>{draftProblem}</p>}
            </div>
            <div className="dlg-actions">
              <button type="button" className="btn btn-ghost" onClick={() => draftRef.current.close()} disabled={saving}>Cancel</button>
              <button className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : draft.id ? "Save changes" : "Add checkpoint"}</button>
            </div>
          </form>
        )}
      </dialog>

      {/* A class's day */}
      <dialog className="dlg" ref={classRef} onClose={() => setClassOpen(null)} onClick={(e) => e.target === classRef.current && classRef.current.close()} aria-labelledby="cls-title">
        {classOpen && (
          <>
            <div className="dlg-body">
              <h2 className="dlg-title" id="cls-title">Class {classOpen.label}</h2>
              <p className="dlg-text">{plural(classOpen.students, "student")} · today&rsquo;s checkpoints</p>
              {(coverage[classOpen.key] || []).length ? (
                <ul className="rowlist" style={{ padding: 0 }}>
                  {coverage[classOpen.key].map((d) => (
                    <li key={d.id} className="row-link">
                      <span className="row-time">{fmtTime(d.start)}</span>
                      <span className="row-body">
                        <span className="cell-main" style={{ display: "block" }}>{d.checkpoint}</span>
                        <span className="cell-sub">{d.group} · {staffName(d.staffId) || "Unassigned"}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="cell-sub">No register includes this class today.</p>
              )}
            </div>
            <div className="dlg-actions">
              <button className="btn btn-ghost" onClick={() => classRef.current.close()}>Close</button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  const key = classOpen.key;
                  classRef.current.close();
                  setEditing({ classKey: key });
                }}
              >
                + Add a checkpoint for this class
              </button>
            </div>
          </>
        )}
      </dialog>

      <GroupEditorDialog editing={editing} checkpoints={checkpoints} onClose={() => setEditing(null)} onSaved={reload} />
    </>
  );
}
