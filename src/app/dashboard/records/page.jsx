"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@/components/transition/TransitionLink";
import { useAuth } from "@/context/AuthContext";
import { useSchoolData } from "@/context/SchoolDataContext";
import { isOversight } from "@/domain/roles";
import { classCoversClass } from "@/domain/classGroups";
import { STATUS_META } from "@/domain/status";
import { groupAttendanceRecords, recordAbsences, recordDuties, recordRoster } from "@/lib/classRecords";
import { displayName, fmtTime, plural } from "@/utils/format";
import { Chip, DayPicker, Empty, ErrorPanel, Icon, PageHead, Segmented, Skeleton } from "@/components/dash/ui";

/**
 * Reading attendance back — the web version of the app's Records
 * (ClassDayScreen): pick a day, pick a checkpoint, see the whole group that
 * checkpoint covered and where every child was.
 *
 * Teachers read only their academic class, including its part of a combined
 * or school-wide checkpoint; oversight reads the full group (`recordRoster`
 * in the shared classRecords.js). The three numbers describe this class on
 * the selected day.
 */
const statusName = (code) => (code === "P" ? "Present" : STATUS_META[code]?.label || code);
const toneOf = (code) => (code === "P" ? "ok" : code === "A" ? "bad" : "info");

const SORTS = [
  { value: "roll", label: "Roll order" },
  { value: "A", label: "Absent first" },
  { value: "E", label: "Elsewhere first" },
];

export default function RecordsPage() {
  const { user } = useAuth();
  const { students, duties: dayDuties, records: dayRecords, loading, error, refresh, day, setDay, staffName } = useSchoolData();
  const [selectedId, setSelectedId] = useState(null);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("roll");
  const [infoFor, setInfoFor] = useState(null);
  const infoRef = useRef(null);

  useEffect(() => {
    const el = infoRef.current;
    if (infoFor && el && !el.open) el.showModal();
  }, [infoFor]);

  // Vedic students across several registers are read as one "Vedic" record.
  const grouped = useMemo(() => groupAttendanceRecords(dayDuties, dayRecords, students), [dayDuties, dayRecords, students]);
  const { duties, records } = grouped;

  // Only submitted checkpoints have anything to show.
  const submitted = useMemo(() => duties.filter((d) => records[d.id]).sort((a, b) => a.start - b.start || String(a.group).localeCompare(String(b.group), undefined, { numeric: true })), [duties, records]);
  const readable = useMemo(() => recordDuties(submitted, students, user), [submitted, students, user]);

  const active = useMemo(
    () =>
      readable.find((d) => d.id === selectedId) ||
      (user.classKey && readable.find((d) => classCoversClass(d.classKey, user.classKey))) ||
      readable[0] ||
      null,
    [readable, selectedId, user.classKey]
  );

  const roster = useMemo(() => (active ? recordRoster(active, students, user) : []), [active, students, user]);
  const statusOf = (studentId, duty) => (duty ? records[duty.id]?.statuses?.[studentId] || "P" : null);

  const absentToday = useMemo(() => recordAbsences(readable, records, students, user), [readable, records, students, user]);

  const tally = useMemo(() => {
    const t = { present: 0, absent: 0, elsewhere: 0 };
    roster.forEach((s) => {
      const code = statusOf(s.id, active);
      if (code === "A") t.absent += 1;
      else if (code === "P") t.present += 1;
      else t.elsewhere += 1;
    });
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster, active, records]);

  // Search, then a stable sort that only lifts one group, so the rest stays
  // in the roll order a teacher checks against a paper list.
  const q = query.trim().toLowerCase();
  const found = q ? roster.filter((s) => s.name.toLowerCase().includes(q) || String(s.roll || "").includes(q) || String(s.adm).toLowerCase().includes(q)) : roster;
  const visible =
    sortBy === "roll"
      ? found
      : [...found].sort((a, b) => {
          const lift = (s) => {
            const c = statusOf(s.id, active);
            return sortBy === "A" ? c === "A" : c !== "P" && c !== "A";
          };
          return Number(lift(b)) - Number(lift(a));
        });

  const rec = active ? records[active.id] : null;
  const markedBy = rec ? (rec.submittedByIds?.length ? rec.submittedByIds.map(staffName).filter(Boolean).join(" / ") : staffName(rec.submittedBy)) : "";
  const at = rec?.submittedAt ? new Date(rec.submittedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : null;

  const infoEntries = infoFor
    ? readable.map((d) => ({ duty: d, code: recordRoster(d, students, user).some((s) => s.id === infoFor.id) ? statusOf(infoFor.id, d) : null }))
    : [];

  const scopeLabel = isOversight(user.role) ? "the whole school" : user.classLabel ? `Class ${user.classLabel}` : null;

  if (!isOversight(user.role) && !user.classKey) {
    return (
      <>
        <PageHead title="Records" />
        <section className="panel"><Empty title="No class on record">Records shows your own class&rsquo;s registers. Ask a coordinator to set your class.</Empty></section>
      </>
    );
  }

  return (
    <>
      <PageHead title="Records" eyebrow={scopeLabel ? `Attendance read back for ${scopeLabel}` : undefined} lede="Pick a day and a checkpoint to see where every child was.">
        <Link className="btn btn-ghost" href="/dashboard/reports"><Icon name="reports" size={18} />Print a report</Link>
      </PageHead>

      <div className="toolbar rec-toolbar">
        <DayPicker day={day} onChange={(d) => { setSelectedId(null); setDay(d); }} allowFuture={false} />
      </div>

      {error ? (
        <ErrorPanel message={error} onRetry={refresh} />
      ) : loading && !dayDuties.length ? (
        <section className="panel"><Skeleton rows={6} /></section>
      ) : grouped.error ? (
        <section className="panel"><Empty title="This day needs a check">{grouped.error}</Empty></section>
      ) : readable.length === 0 ? (
        <section className="panel"><Empty title="Nothing submitted for this day">{isOversight(user.role) ? "No checkpoint has been submitted yet." : "No checkpoint that includes your class has been submitted yet."}</Empty></section>
      ) : (
        <>
          <section className="figures">
            <div className="figure">
              <p className="figure-label">Checkpoints read</p>
              <p className="figure-value">{readable.length}</p>
              <p className="figure-foot">Submitted on this day</p>
            </div>
            <div className="figure">
              <p className="figure-label">In this register</p>
              <p className="figure-value">{roster.length}</p>
              <p className="figure-foot">{active?.group || "—"}</p>
            </div>
            <div className="figure">
              <p className="figure-label">Absent marks</p>
              <p className={`figure-value${absentToday ? " is-bad" : ""}`}>{absentToday}</p>
              <p className="figure-foot">Across every checkpoint read</p>
            </div>
          </section>

          <div className="grid-main rec-grid">
            <section className="panel rec-checkpoints">
              <div className="panel-head"><h2 className="panel-title">Checkpoints</h2></div>
              <ul className="rowlist">
                {readable.map((d) => {
                  const on = active?.id === d.id;
                  return (
                    <li key={d.id}>
                      <button type="button" className={`row-link${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => setSelectedId(d.id)}>
                        <span className="row-time">{fmtTime(d.start)}</span>
                        <span className="row-body">
                          <span className="cell-main" style={{ display: "block" }}>{d.checkpoint}</span>
                          <span className="cell-sub">{d.group}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="panel">
              {active && (
                <>
                  <div className="panel-head rec-head">
                    <div>
                      <h2 className="panel-title">{active.checkpoint} · {active.group}</h2>
                      <p className="panel-note">
                        {plural(tally.present, "present", "present")} · {plural(tally.absent, "absent", "absent")} · {tally.elsewhere} elsewhere
                        {markedBy ? ` · marked by ${markedBy}` : ""}{at ? ` at ${at}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="toolbar">
                    <div className="search">
                      <Icon name="search" size={17} />
                      <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, roll or admission no." aria-label="Search this register" />
                    </div>
                    <Segmented label="Order" value={sortBy} onChange={setSortBy} options={SORTS} />
                  </div>
                  {visible.length === 0 ? (
                    <Empty>No student matches.</Empty>
                  ) : (
                    <div className="table-wrap">
                      <table className="table stack">
                        <thead><tr><th className="num">Roll</th><th>Name</th><th>Class</th><th>Status</th></tr></thead>
                        <tbody>
                          {visible.map((s) => {
                            const code = statusOf(s.id, active);
                            return (
                              <tr key={s.id} className="is-link" tabIndex={0} onClick={() => setInfoFor(s)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setInfoFor(s))} aria-label={`${s.name}, ${statusName(code)}. Open the day`}>
                                <td className="num">{s.roll || "—"}</td>
                                <td><span className="cell-main">{displayName(s.name)}</span></td>
                                <td data-label="Class">{s.label}</td>
                                <td className="stack-corner"><Chip tone={toneOf(code)}>{statusName(code)}</Chip></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        </>
      )}

      <dialog className="dlg" ref={infoRef} onClose={() => setInfoFor(null)} onClick={(e) => e.target === infoRef.current && infoRef.current.close()} aria-labelledby="rec-info-title">
        {infoFor && (
          <>
            <div className="dlg-body">
              <h2 className="dlg-title" id="rec-info-title">{displayName(infoFor.name)}</h2>
              <p className="dlg-text">Class {infoFor.label} · roll {infoFor.roll || "—"} · every checkpoint read on this day</p>
              <ul className="rowlist" style={{ padding: 0 }}>
                {infoEntries.map(({ duty, code }) => (
                  <li key={duty.id} className="row-link">
                    <span className="row-time">{fmtTime(duty.start)}</span>
                    <span className="row-body">
                      <span className="cell-main" style={{ display: "block" }}>{duty.checkpoint}</span>
                      <span className="cell-sub">{duty.group}</span>
                    </span>
                    <span className="row-side">{code ? <Chip tone={toneOf(code)}>{statusName(code)}</Chip> : <span className="cell-sub">Not in this register</span>}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="dlg-actions">
              <Link className="btn btn-ghost" href={`/dashboard/students/${encodeURIComponent(infoFor.adm)}`}>Open student</Link>
              <button className="btn btn-primary" onClick={() => infoRef.current.close()} autoFocus>Close</button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
