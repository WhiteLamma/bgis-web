"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSchoolData } from "@/context/SchoolDataContext";
import { roleLabel } from "@/domain/roles";
import { classKeyList, listClasses } from "@/domain/classGroups";
import { housesIn } from "@/domain/houses";
import { resolveGroup } from "@/lib/duties";
import { COVERAGE, EVERY_DAY, SCHOOL_DAYS, WEEKDAYS, coverageOf, removeGroup, saveGroup } from "@/lib/roster";
import { describeError } from "@/lib/errors";
import { haptics } from "@/lib/haptics";
import { fmtTime, plural } from "@/utils/format";
import { Icon, Segmented, useFeedback } from "./ui";

/**
 * One group of one checkpoint: who is in it, who marks it, on which days.
 * The web version of the app's GroupEditorScreen.
 *
 * The count at the foot is the real answer, not a description: it runs the
 * same `resolveGroup` the marking page will run, so what a coordinator sees
 * here is exactly the list the teacher will be handed.
 *
 * Students are added two ways, as in the app: "Pick students" builds a list
 * from nothing (the Remedial batch); "Leave out" removes a few children from
 * an otherwise whole group (a medical exemption from sports).
 */
const COVER = [
  { value: COVERAGE.CLASS, label: "A class" },
  { value: COVERAGE.BAND, label: "A band" },
  { value: COVERAGE.HOUSE, label: "A house" },
  { value: COVERAGE.SCHOOL, label: "Whole school" },
  { value: COVERAGE.PICK, label: "Pick students" },
];

const BANDS = [
  { key: "Primary", hint: "Grades 2–5" },
  { key: "Middle", hint: "Grades 6–8" },
  { key: "Senior", hint: "Grades 9–12" },
];

const toggleIn = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/**
 * `editing` is `{ group }` for a saved group, or `{ checkpointId?, classKey? }`
 * to start a new one pre-filled; null when closed.
 */
export default function GroupEditorDialog({ editing, checkpoints, onClose, onSaved }) {
  const ref = useRef(null);
  const open = !!editing;
  useEffect(() => {
    const el = ref.current;
    if (open && el && !el.open) el.showModal();
  }, [open]);

  return (
    <dialog className="dlg dlg-wide" ref={ref} onClose={onClose} aria-labelledby="group-title">
      {open && <Editor key={editing.group?.id || `${editing.checkpointId}-${editing.classKey}`} editing={editing} checkpoints={checkpoints} close={() => ref.current.close()} onSaved={onSaved} />}
    </dialog>
  );
}

function Editor({ editing, checkpoints, close, onSaved }) {
  const { students, staff, staffName, refresh } = useSchoolData();
  const feedback = useFeedback();
  const existing = editing.group || null;
  const classes = useMemo(() => listClasses(students), [students]);
  const houses = useMemo(() => housesIn(students), [students]);

  const [f, setF] = useState(() =>
    existing
      ? { ...existing, coverage: coverageOf(existing), residential: existing.scope === "res", members: existing.members || [], excluded: existing.excluded || [] }
      : {
          id: null,
          checkpointId: editing.checkpointId || "",
          label: "",
          coverage: editing.classKey ? COVERAGE.CLASS : COVERAGE.BAND,
          classKey: editing.classKey || null,
          band: editing.classKey ? null : "Primary",
          house: null,
          members: [],
          excluded: [],
          staffId: null,
          days: SCHOOL_DAYS,
          residential: false,
        }
  );
  const set = (patch) => setF((prev) => ({ ...prev, ...patch }));
  const [panel, setPanel] = useState(null); // "pick" | "exclude" | null
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);

  const checkpoint = checkpoints.find((c) => c.id === f.checkpointId) || null;

  // One class or several (046): the group's class is a comma-separated list.
  const picked = classKeyList(f.classKey);
  const pickedClasses = classes.filter((c) => picked.includes(c.key));
  const cls = pickedClasses.length
    ? { label: pickedClasses.map((c) => c.label).join(" + "), students: pickedClasses.reduce((n, c) => n + c.students, 0) }
    : null;
  const toggleClass = (key) => {
    const next = toggleIn(picked, key);
    // Kept in register order so the same set always reads the same way.
    const ordered = classes.map((c) => c.key).filter((k) => next.includes(k));
    set({ classKey: ordered.length ? ordered.join(",") : null, excluded: [] });
  };

  /** What the group would be as a duty, so `resolveGroup` can answer for it. */
  const asDuty = {
    classKey: f.coverage === COVERAGE.CLASS ? f.classKey : null,
    band: f.coverage === COVERAGE.BAND ? f.band : null,
    house: f.coverage === COVERAGE.HOUSE ? f.house : null,
    members: f.coverage === COVERAGE.PICK ? f.members : null,
    excluded: f.coverage === COVERAGE.PICK ? null : f.excluded,
    scope: f.residential ? "res" : "all",
  };
  const covered = resolveGroup(asDuty, students);
  const beforeExclusions = resolveGroup({ ...asDuty, excluded: null }, students);

  const suggestedLabel = () => {
    const res = f.residential ? " · residential" : "";
    if (f.coverage === COVERAGE.CLASS) {
      if (!cls) return "";
      const full = `Class ${cls.label}`;
      // Group names stop at 60 characters; a long set falls back to a count.
      return full.length <= 60 ? full : `${pickedClasses.length} classes${res}`;
    }
    if (f.coverage === COVERAGE.BAND) return f.band ? `${f.band}${res}` : "";
    if (f.coverage === COVERAGE.HOUSE) return f.house ? `${f.house} house${res}` : "";
    if (f.coverage === COVERAGE.SCHOOL) return f.residential ? "All residential students" : "Whole school";
    return "";
  };
  const label = f.label.trim() || suggestedLabel();

  const problem = !f.checkpointId
    ? "Choose the checkpoint"
    : f.coverage === COVERAGE.CLASS && !f.classKey
      ? "Choose the class"
      : f.coverage === COVERAGE.HOUSE && !f.house
        ? "Choose the house"
        : f.coverage === COVERAGE.PICK && !f.members.length
          ? "Pick at least one student"
          : !label
            ? "Give the group a name"
            : !f.days.length
              ? "Pick at least one day"
              : covered.length === 0
                ? "Nobody is in this group as it stands"
                : null;

  const markers = useMemo(() => (staff || []).filter((s) => !["nurse", "reception"].includes(s.role)), [staff]);

  async function save(event) {
    event.preventDefault();
    setTried(true);
    if (problem || saving) return;
    setSaving(true);
    try {
      await saveGroup({
        id: f.id,
        checkpointId: f.checkpointId,
        label,
        classKey: asDuty.classKey,
        band: asDuty.band,
        house: asDuty.house,
        members: asDuty.members,
        excluded: asDuty.excluded,
        scope: asDuty.scope,
        staffId: f.staffId,
        days: f.days,
      });
      haptics.success();
      feedback.toast(`${label} saved · on today's roster if it runs today`);
      refresh();
      onSaved?.();
      close();
    } catch (e) {
      const d = describeError(e, { title: "Group not saved", message: "Nothing was changed. Try again." });
      feedback.alert({ title: d.title, message: d.message });
    } finally {
      setSaving(false);
    }
  }

  const confirmRemove = () => {
    const id = f.id;
    const name = label;
    close();
    feedback.confirm({
      title: `Remove ${name}?`,
      message: "Today's and tomorrow's registers for this group are withdrawn if nobody has started them. Registers already filled in stay in the record.",
      confirmLabel: "Remove group",
      destructive: true,
      onConfirm: async () => {
        try {
          await removeGroup(id);
          haptics.success();
          feedback.toast(`${name} removed`);
          refresh();
          onSaved?.();
        } catch (e) {
          const d = describeError(e, { title: "Not removed" });
          setTimeout(() => feedback.alert({ title: d.title, message: d.message }), 0);
        }
      },
    });
  };

  const toggleDay = (d) => set({ days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d].sort() });

  // The pick / leave-out list: chosen first, so a coordinator sees what they did.
  const q = query.trim().toLowerCase();
  const pool = panel === "exclude" ? beforeExclusions : students;
  const chosen = panel === "exclude" ? f.excluded : f.members;
  const listed = (q
    ? pool.filter((s) => s.name.toLowerCase().includes(q) || String(s.adm).toLowerCase().includes(q) || s.label.toLowerCase().includes(q))
    : [...pool].sort((a, b) => Number(chosen.includes(b.adm)) - Number(chosen.includes(a.adm)))
  ).slice(0, 200);

  return (
    <form onSubmit={save} noValidate>
      <div className="dlg-body">
        <h2 className="dlg-title" id="group-title">{label || (existing ? "Group" : "New group")}</h2>
        <p className="dlg-text">{checkpoint ? `${checkpoint.name} · ${fmtTime(checkpoint.start)}–${checkpoint.end >= 1440 ? "midnight" : fmtTime(checkpoint.end)}` : "Choose a checkpoint"}</p>

        <label className="field">
          <span className="field-label">Checkpoint</span>
          <select className="select" value={f.checkpointId || ""} onChange={(e) => set({ checkpointId: e.target.value })}>
            <option value="">Choose checkpoint</option>
            {checkpoints.map((c) => (
              <option key={c.id} value={c.id}>{c.name} · {fmtTime(c.start)}–{c.end >= 1440 ? "midnight" : fmtTime(c.end)}{c.active ? "" : " · switched off"}</option>
            ))}
          </select>
        </label>

        <div className="field">
          <span className="field-label">Who is in it</span>
          <Segmented label="Who is in it" value={f.coverage} onChange={(coverage) => { setPanel(null); set({ coverage }); }} options={COVER} />
        </div>

        {f.coverage === COVERAGE.CLASS && (
          <div className="field">
            <span className="field-label">Classes {cls ? `· ${plural(cls.students, "student")}` : "· tick one or more"}</span>
            <div className="pick-list pick-grid ge-classes">
              {classes.map((c) => (
                <label key={c.key} className="pick-item">
                  <input type="checkbox" checked={picked.includes(c.key)} onChange={() => toggleClass(c.key)} />
                  <span><b>Class {c.label}</b><small>{plural(c.students, "student")}</small></span>
                </label>
              ))}
            </div>
          </div>
        )}

        {f.coverage === COVERAGE.BAND && (
          <div className="field">
            <span className="field-label">Band</span>
            <Segmented label="Band" value={f.band} onChange={(band) => set({ band })} options={BANDS.map((b) => ({ value: b.key, label: `${b.key} · ${b.hint}` }))} />
          </div>
        )}

        {f.coverage === COVERAGE.HOUSE && (
          <label className="field">
            <span className="field-label">House</span>
            <select className="select" value={f.house || ""} onChange={(e) => set({ house: e.target.value || null })}>
              <option value="">Choose house</option>
              {houses.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
          </label>
        )}

        <label className="ge-check">
          <input type="checkbox" checked={f.residential} onChange={(e) => set({ residential: e.target.checked })} />
          <span><b>Residential only</b><small>Day scholars are left out of this group</small></span>
        </label>

        {(
          <div className="field">
            <div className="ge-pick-head">
              <span className="field-label">
                {f.coverage === COVERAGE.PICK
                  ? `${plural(f.members.length, "student")} picked`
                  : f.excluded.length
                    ? `${plural(f.excluded.length, "student")} left out of ${beforeExclusions.length}`
                    : "Nobody left out"}
              </span>
              {f.coverage !== COVERAGE.PICK && (
                <button type="button" className="btn btn-text" onClick={() => { setQuery(""); setPanel(panel === "exclude" ? null : "exclude"); }}>
                  {panel === "exclude" ? "Done" : "Leave out students"}
                </button>
              )}
            </div>
            {(f.coverage === COVERAGE.PICK || panel === "exclude") && (
              <>
                <div className="search" style={{ marginBottom: 8 }}>
                  <Icon name="search" size={17} />
                  <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, admission no. or class" aria-label="Search students" />
                </div>
                <div className="pick-list ge-students">
                  {listed.length === 0 && <p className="cell-sub" style={{ padding: 12 }}>No match.</p>}
                  {listed.map((s) => (
                    <label key={s.id || s.adm} className={`pick-item${panel === "exclude" ? " is-exclude" : ""}`}>
                      <input
                        type="checkbox"
                        checked={chosen.includes(s.adm)}
                        onChange={() => (panel === "exclude" ? set({ excluded: toggleIn(f.excluded, s.adm) }) : set({ members: toggleIn(f.members, s.adm) }))}
                      />
                      <span><b>{s.name}</b><small>Class {s.label} · {s.adm}{s.type === "D" ? " · day scholar" : ""}</small></span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <div className="form-2">
          <label className="field">
            <span className="field-label">Name</span>
            <input className="input" value={f.label} onChange={(e) => set({ label: e.target.value })} placeholder={suggestedLabel() || "Remedial batch, Choir…"} maxLength={60} />
          </label>
          <label className="field">
            <span className="field-label">Marked by</span>
            <select className="select" value={f.staffId || ""} onChange={(e) => set({ staffId: e.target.value || null })}>
              <option value="">Not chosen · falls to a coordinator</option>
              {markers.map((s) => (
                <option key={s.id} value={s.id}>{s.name} · {roleLabel(s.role)}{s.classLabel ? ` · ${s.classLabel}` : ""}</option>
              ))}
            </select>
            {f.staffId && !markers.some((m) => m.id === f.staffId) && <span className="field-help">Currently {staffName(f.staffId) || "someone no longer on the staff list"}</span>}
          </label>
        </div>

        <div className="field">
          <span className="field-label">Days</span>
          <div className="ge-days" role="group" aria-label="Days">
            {WEEKDAYS.map((d, i) => (
              <button key={d} type="button" aria-pressed={f.days.includes(i)} onClick={() => toggleDay(i)}>{d}</button>
            ))}
            <span className="ge-days-quick">
              <button type="button" className="btn btn-text" onClick={() => set({ days: SCHOOL_DAYS })}>Mon–Fri</button>
              <button type="button" className="btn btn-text" onClick={() => set({ days: EVERY_DAY })}>Every day</button>
            </span>
          </div>
        </div>

        {existing && (
          <button type="button" className="btn btn-text staff-deactivate" onClick={confirmRemove} style={{ marginTop: 6 }}>
            <Icon name="trash" size={17} />Remove this group
          </button>
        )}
      </div>

      <div className="dlg-actions ge-foot">
        <span className="ge-count">
          <b>{plural(covered.length, "student")}</b>
          <small className={tried && problem ? "is-bad" : ""}>{problem || (f.days.length === 7 ? "Every day" : `${f.days.length} days a week`)}</small>
        </span>
        <button type="button" className="btn btn-ghost" onClick={close} disabled={saving}>Cancel</button>
        <button className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save group"}</button>
      </div>
    </form>
  );
}
