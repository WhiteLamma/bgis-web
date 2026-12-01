"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTransitionRouter as useRouter } from "@/components/transition/PageTransition";
import { useAuth } from "@/context/AuthContext";
import { useSchoolData } from "@/context/SchoolDataContext";
import { canAddStudent, canStartClass, isOversight } from "@/domain/roles";
import { listClasses } from "@/domain/classGroups";
import { HOUSE_ORDER, housesIn } from "@/domain/houses";
import {
  draftsFromSheet,
  importContext,
  validateDrafts,
  importTally,
  rowMessages,
  FIELD_LABEL,
  MAX_IMPORT_ROWS,
  STUDENT_TYPE_VALUES,
} from "@/domain/studentImport";
import {
  saveTemplate,
  readPickedFile,
  readSpreadsheet,
  lookupAdmissions,
  importRows,
  nextFrame,
  SPREADSHEET_ACCEPT,
} from "@/lib/studentImport";
import { STUDENT_TYPES } from "@/lib/students";
import { invalidate } from "@/lib/cache";
import { describeError } from "@/lib/errors";
import { haptics } from "@/lib/haptics";
import { plural } from "@/utils/format";
import { Chip, Empty, Icon, PageHead, useFeedback } from "@/components/dash/ui";

/**
 * Adding a whole class — or a whole intake — from a spreadsheet (migration
 * 052). The web version of the app's BulkAddStudentsScreen: same three steps,
 * same row rules (the shared `domain/studentImport.js`), same wording.
 *
 * Get the template, fill it in elsewhere, upload it. Nothing is written until
 * the person has seen every row and pressed Import. Rows are fixed or removed
 * here rather than by going back to Excel. Import sends ready rows in batches
 * of 100; rows the server refuses come back with its reason and stay in the
 * list, rows that went in leave it. A child can never be added twice: the
 * server refuses a number it already has.
 */

const FILTERS = { all: "all", fix: "fix", ready: "ready" };
const typeLabel = Object.fromEntries(STUDENT_TYPES.map((t) => [t.value, t.label]));

export default function BulkAddStudentsPage() {
  const { user } = useAuth();
  const { students, refresh } = useSchoolData();
  const feedback = useFeedback();
  const router = useRouter();
  const fileRef = useRef(null);

  const allowed = canAddStudent(user?.role);
  const mayStartClass = canStartClass(user?.role);
  const classes = useMemo(() => listClasses(students), [students]);
  const houses = useMemo(() => [...new Set([...HOUSE_ORDER, ...housesIn(students)])], [students]);
  const ownClass = classes.find((c) => c.key === user?.classKey) || null;
  // Where Back goes: the register for those who have a Students page, else Account.
  const backTo = isOversight(user?.role) || user?.role === "nurse" || user?.classKey ? "/dashboard/students" : "/dashboard/account";

  // "idle" → "reading" → "preview" ⇄ "importing" → (preview with a result)
  const [phase, setPhase] = useState("idle");
  const [busyText, setBusyText] = useState("");
  const [fileName, setFileName] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [known, setKnown] = useState(() => new Map());
  const [ignored, setIgnored] = useState([]);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [filter, setFilter] = useState(FILTERS.all);
  const [editing, setEditing] = useState(null); // draft id
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState(null); // { added, failed, notSent, dutiesError, stopped }
  const [dragging, setDragging] = useState(false);

  const ctx = useMemo(
    () => importContext({ students, known, houses, mayStartClass, ownClassKey: user?.classKey }),
    [students, known, houses, mayStartClass, user?.classKey]
  );
  const rows = useMemo(() => validateDrafts(drafts, ctx), [drafts, ctx]);
  const tally = useMemo(() => importTally(rows), [rows]);
  const shown = useMemo(
    () => (filter === FILTERS.fix ? rows.filter((r) => !r.ok) : filter === FILTERS.ready ? rows.filter((r) => r.ok) : rows),
    [rows, filter]
  );

  // ── Leaving with unsent work ──────────────────────────────────────────────
  const unsent = phase === "importing" || (phase === "preview" && drafts.length > 0);
  useEffect(() => {
    if (!unsent) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  const goBack = () => {
    if (phase === "importing") {
      feedback.toast("Wait for the import to finish");
      return;
    }
    if (!unsent) return router.push(backTo);
    feedback.confirm({
      title: "Leave without importing?",
      message: "The students still in the list have not been added. You can upload the file again later.",
      cancelLabel: "Stay",
      confirmLabel: "Leave",
      destructive: true,
      onConfirm: () => router.push(backTo),
    });
  };

  // ── Template ──────────────────────────────────────────────────────────────
  const downloadTemplate = (format) => {
    try {
      const name = saveTemplate(format, {
        classes: classes.map((c) => c.label),
        houses,
        ownClassLabel: ownClass?.label || null,
        mayStartClass,
      });
      feedback.toast(`Template downloaded · ${name}`);
    } catch (e) {
      const d = describeError(e, { title: "Template not saved", message: e?.message });
      feedback.alert({ title: d.title, message: d.message });
    }
  };

  // ── Reading a file ────────────────────────────────────────────────────────
  const failRead = (e, name) => {
    setPhase(drafts.length ? "preview" : "idle");
    const d = describeError(e, {
      title: "Could not read the file",
      message: `“${name || "The file"}” could not be read. Save it as .xlsx or CSV from the template and try again.`,
    });
    feedback.alert({ title: d.title, message: d.message, destructive: !d.offline });
  };

  const chooseFile = () => {
    if (fileRef.current) {
      fileRef.current.value = "";
      fileRef.current.click();
    }
  };

  const takeFile = async (file) => {
    if (!file || phase === "importing") return;
    let picked;
    try {
      picked = await readPickedFile(file);
    } catch (e) {
      failRead(e, file.name);
      return;
    }

    setPhase("reading");
    setBusyText(`Reading ${picked.name}…`);
    // Let the spinner paint before the synchronous parse of a big file.
    await nextFrame();
    try {
      const sheet = readSpreadsheet(picked);
      const parsed = draftsFromSheet(sheet);
      if (parsed.problem) throw Object.assign(new Error(parsed.problem), { code: "22023" });

      setBusyText(`Checking ${plural(parsed.drafts.length, "student")} against the register…`);
      await nextFrame();
      let found = new Map();
      let failed = false;
      try {
        found = await lookupAdmissions(parsed.drafts.map((d) => d.values.admissionNo.toUpperCase()));
      } catch {
        // Offline or refused. The preview still works from the register
        // already loaded; the server re-checks on import.
        failed = true;
      }
      setKnown(found);
      setLookupFailed(failed);
      setDrafts(parsed.drafts);
      setIgnored(parsed.ignored || []);
      setFileName(picked.name);
      setResult(null);
      setFilter(FILTERS.all);
      setPhase("preview");
    } catch (e) {
      failRead(e, picked.name);
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    takeFile(e.dataTransfer?.files?.[0]);
  };

  // ── Editing and removing rows ─────────────────────────────────────────────
  const saveEdit = async (id, values) => {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, values, serverError: null } : d)));
    setEditing(null);
    const adm = values.admissionNo.trim().toUpperCase();
    if (adm && !known.has(adm)) {
      try {
        const hit = await lookupAdmissions([adm]);
        if (hit.size) setKnown((prev) => new Map([...prev, ...hit]));
      } catch {
        // The server checks again on import.
      }
    }
  };

  const removeRow = (row) => {
    haptics.select();
    setDrafts((prev) => prev.filter((d) => d.id !== row.id));
    feedback.toast(`Row ${row.line} removed`);
  };

  const removeAllProblems = () => {
    feedback.confirm({
      title: `Remove ${plural(tally.fix, "row")} that need fixing?`,
      message: "They are only taken out of this list. Nothing on the register changes.",
      cancelLabel: "Keep them",
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: () => {
        const keep = new Set(rows.filter((r) => r.ok).map((r) => r.id));
        setDrafts((prev) => prev.filter((d) => keep.has(d.id)));
        setFilter(FILTERS.all);
      },
    });
  };

  // ── Import ────────────────────────────────────────────────────────────────
  const confirmImport = () => {
    const ready = rows.filter((r) => r.ok);
    if (!ready.length) return;
    const newClasses = [...new Set(ready.filter((r) => r.newClass).map((r) => r.classLabel))];
    haptics.warn();
    feedback.confirm({
      title: `Add ${plural(ready.length, "student")} to the register?`,
      message:
        (newClasses.length ? `This starts ${plural(newClasses.length, "new class", "new classes")}: ${newClasses.join(", ")}. ` : "") +
        (tally.fix ? `${plural(tally.fix, "row")} that still need fixing will be left in the list. ` : "") +
        "Each student is logged under your name in the activity log.",
      cancelLabel: "Review",
      confirmLabel: "Add students",
      // Not awaited: the dialog closes and the progress bar takes over.
      onConfirm: () => {
        runImport(ready);
      },
    });
  };

  const runImport = async (ready) => {
    setPhase("importing");
    setProgress({ done: 0, total: ready.length });
    const out = await importRows(ready, { onProgress: (done, total) => setProgress({ done, total }) });

    // Added rows leave the list; refused rows stay with the server's reason.
    setDrafts((prev) =>
      prev.filter((d) => !out.added.has(d.id)).map((d) => (out.failed.has(d.id) ? { ...d, serverError: out.failed.get(d.id) } : d))
    );
    setResult({
      added: out.added.size,
      failed: out.failed.size,
      notSent: ready.length - out.added.size - out.failed.size,
      dutiesError: out.dutiesError,
      stopped: out.stopped,
    });
    setFilter(FILTERS.all);
    setPhase("preview");

    if (out.added.size) {
      haptics.success();
      // The register is cached for hours; drop it so every page sees the children.
      invalidate("students");
      refresh();
      feedback.toast(`${plural(out.added.size, "student")} added to the register`);
    }
    if (out.stopped) {
      const d = describeError(
        out.stopped,
        { title: "Import stopped", message: out.stopped?.message },
        out.added.size
          ? `${plural(out.added.size, "student")} were added before the connection dropped. The rest are still in the list.`
          : "Nothing was added. The students are still in the list."
      );
      feedback.alert({ title: d.title, message: d.message, destructive: !d.offline });
    }
  };

  const startOver = () => {
    setDrafts([]);
    setKnown(new Map());
    setIgnored([]);
    setFileName(null);
    setResult(null);
    setPhase("idle");
  };

  // ── Rendering ─────────────────────────────────────────────────────────────
  if (!allowed) {
    return (
      <>
        <PageHead title="Bulk add students" />
        <section className="panel">
          <Empty title="Not available">Students are added by teachers, coordinators and the office.</Empty>
        </section>
      </>
    );
  }

  const editingRow = editing ? rows.find((r) => r.id === editing) : null;
  const inPreview = phase === "preview" || phase === "importing";
  const importing = phase === "importing";

  return (
    <>
      <PageHead eyebrow="Register" title="Bulk add students" lede={inPreview && fileName ? fileName : "From an Excel or CSV file"}>
        <button className="btn btn-ghost" onClick={goBack} disabled={importing}>
          <Icon name="left" size={18} />Back
        </button>
        {inPreview && !importing && (
          <button className="btn btn-ghost" onClick={chooseFile}>Change file</button>
        )}
      </PageHead>

      <input ref={fileRef} type="file" accept={SPREADSHEET_ACCEPT} hidden onChange={(e) => takeFile(e.target.files?.[0])} />

      {!inPreview && (
        <div className="imp-start imp-enter">
          {/* Left: get the template and what to write in it. */}
          <section className="imp-card">
            <p className="imp-kicker"><span className="imp-step">1</span>Start with the template</p>
            <p className="panel-note">The Excel template has drop-downs for student type and house, and a sheet explaining each column.</p>
            <div className="imp-files">
              <button className="imp-file" onClick={() => downloadTemplate("xlsx")}>
                <span className="imp-file-icon is-xlsx"><Icon name="sheet" size={22} /></span>
                <span className="imp-file-text"><b>Excel (.xlsx)</b><small>Recommended · drop-downs built in</small></span>
                <Icon name="download" size={18} className="imp-file-go" />
              </button>
              <button className="imp-file" onClick={() => downloadTemplate("csv")}>
                <span className="imp-file-icon"><Icon name="reports" size={22} /></span>
                <span className="imp-file-text"><b>CSV</b><small>Plain columns, opens anywhere</small></span>
                <Icon name="download" size={18} className="imp-file-go" />
              </button>
            </div>

            <p className="imp-kicker" style={{ marginTop: 26 }}><span className="imp-step">2</span>Fill in one student per row</p>
            <ul className="imp-tips">
              <li><Icon name="check" size={16} />Admission No, Student Name and Student Type are required.</li>
              <li><Icon name="check" size={16} />Leave Roll No blank to give the next free number.</li>
              {ownClass && <li><Icon name="check" size={16} />Leave Grade and Section blank to add to your class, {ownClass.label}.</li>}
              {!mayStartClass && <li><Icon name="info" size={16} />Students can only join classes already on the register.</li>}
            </ul>
          </section>

          {/* Right: one big, forgiving target for the filled-in file. */}
          <section
            className={`imp-drop${dragging ? " is-over" : ""}${phase === "reading" ? " is-reading" : ""}`}
            onClick={() => phase !== "reading" && chooseFile()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && phase !== "reading" && (e.preventDefault(), chooseFile())}
            role="button"
            tabIndex={phase === "reading" ? -1 : 0}
            aria-label="Upload the filled-in file"
            onDragEnter={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDragging(false)}
            onDrop={onDrop}
          >
            <p className="imp-kicker imp-drop-kicker"><span className="imp-step">3</span>Upload it</p>
            {phase === "reading" ? (
              <div className="imp-drop-body" role="status" aria-live="polite">
                <span className="imp-orb"><Icon name="refresh" size={28} className="spin" /></span>
                <b className="imp-drop-title">{busyText}</b>
                <span className="imp-indeterminate" aria-hidden="true" />
              </div>
            ) : (
              <div className="imp-drop-body">
                <span className="imp-orb"><Icon name="upload" size={30} /></span>
                <b className="imp-drop-title">{dragging ? "Let go to upload" : "Drop your filled-in file here"}</b>
                <span className="imp-or">or</span>
                <span className="btn btn-primary imp-drop-btn">Choose file</span>
                <span className="imp-drop-foot">
                  Excel (.xlsx) or CSV, up to {MAX_IMPORT_ROWS.toLocaleString("en-IN")} students. Every row is checked first — nothing is saved until you press Import.
                </span>
              </div>
            )}
          </section>
        </div>
      )}

      {inPreview && (
        <div className="imp-enter">
          {!!result && <ResultCard result={result} remaining={rows.length} onDone={() => router.push(backTo)} onAnother={startOver} />}

          {/* The counts ARE the filter: click "Need fixing" to see only those. */}
          {rows.length > 0 && (
            <div className="imp-tiles" role="group" aria-label="Show rows">
              <FilterTile on={filter === FILTERS.all} onClick={() => setFilter(FILTERS.all)} value={tally.total} label="All rows" hint={tally.warned ? `${tally.warned} to check` : "From your file"} />
              <FilterTile on={filter === FILTERS.ready} onClick={() => setFilter(FILTERS.ready)} tone="ok" value={tally.ready} label="Ready" hint="Will be added" />
              <FilterTile on={filter === FILTERS.fix} onClick={() => setFilter(FILTERS.fix)} tone={tally.fix ? "bad" : "ok"} value={tally.fix} label="Need fixing" hint={tally.fix ? "Click a row to fix it" : "Nothing to fix"} />
            </div>
          )}

          {(lookupFailed || ignored.length > 0) && (
            <div className="banners">
              {lookupFailed && (
                <div className="banner wait">
                  <Icon name="wifiOff" />
                  <span>Could not check these admission numbers against students who have left. The server checks again when you import.</span>
                </div>
              )}
              {ignored.length > 0 && (
                <div className="banner info">
                  <Icon name="info" />
                  <span>
                    Not imported: the {plural(ignored.length, "column")} {ignored.map((h) => `“${h}”`).join(", ")}. Only the template's columns are read.
                  </span>
                </div>
              )}
            </div>
          )}

          <section className="panel imp-list">
            {filter === FILTERS.fix && tally.fix > 1 && !importing && (
              <div className="imp-list-head">
                <span className="panel-note">Click a row to correct it, or take them all out of this import.</span>
                <button className="btn btn-ghost btn-sm" onClick={removeAllProblems}><Icon name="trash" size={16} />Remove all</button>
              </div>
            )}

            {shown.length === 0 ? (
              rows.length === 0 ? (
                result ? null : <Empty title="No rows left">Every row was removed. Choose the file again to start over.</Empty>
              ) : filter === FILTERS.fix ? (
                <Empty title="Nothing to fix">Every row is ready to import.</Empty>
              ) : (
                <Empty title="No row is ready yet">Fix the rows marked in red, or remove them.</Empty>
              )
            ) : (
              <ImportList rows={shown} onOpen={(r) => setEditing(r.id)} onRemove={removeRow} disabled={importing} />
            )}

          </section>

          {/* Floats over the list, so the one thing to do next is always in reach. */}
          {rows.length > 0 && (
            <div className="imp-dock">
              {importing ? (
                <div className="imp-progress" role="status" aria-live="polite">
                  <div className="imp-progress-head">
                    <b>Adding students…</b>
                    <span>{progress.done} of {progress.total}</span>
                  </div>
                  <div className="imp-bar"><span style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
                  <span className="imp-dock-note">Keep this page open until it finishes.</span>
                </div>
              ) : (
                <>
                  <span className="imp-dock-note">
                    {tally.fix
                      ? `${plural(tally.fix, "row")} with problems will be left out. Click one to fix it.`
                      : "Every row is ready. Nothing is saved until you import."}
                  </span>
                  <button className="btn btn-primary imp-dock-btn" onClick={confirmImport} disabled={!tally.ready}>
                    <Icon name="upload" size={18} />
                    {tally.ready ? `Import ${plural(tally.ready, "student")}` : "No rows ready to import"}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <EditRowDialog
        row={editingRow}
        houses={ctx.houseNames}
        ownClass={ownClass}
        onClose={() => setEditing(null)}
        onSave={saveEdit}
        onRemove={(row) => {
          setEditing(null);
          removeRow(row);
        }}
        validate={(id, values) =>
          validateDrafts(
            drafts.map((d) => (d.id === id ? { ...d, values, serverError: null } : d)),
            ctx
          ).find((r) => r.id === id)
        }
      />
    </>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function ResultCard({ result, remaining, onDone, onAnother }) {
  const allIn = result.failed === 0 && result.notSent === 0 && remaining === 0;
  const tone = allIn ? "ok" : result.added ? "wait" : "bad";
  return (
    <section className={`imp-result is-${tone}`} role="status">
      <span className="imp-result-mark"><Icon name={allIn ? "check" : "alert"} size={22} /></span>
      <div className="imp-result-body">
        <h2 className="imp-result-title">{result.added ? `${plural(result.added, "student")} added` : "No students added"}</h2>
        {result.failed > 0 && (
          <p>{plural(result.failed, "student was", "students were")} not added — the reason is on each row below. Fix them and import again.</p>
        )}
        {result.notSent > 0 && (
          <p>{plural(result.notSent, "student was", "students were")} not sent because the import stopped. They are still in the list.</p>
        )}
        {!!result.dutiesError && (
          <p>The new class&apos;s registers for today could not be built. They will appear with tonight&apos;s roster; a coordinator can check the Duties list.</p>
        )}
        {allIn && <p>Everyone in the file is on the register now.</p>}
      </div>
      <div className="imp-result-actions">
        <button className="btn btn-ghost" onClick={onAnother}>Import another file</button>
        {allIn && <button className="btn btn-primary" onClick={onDone}>Done</button>}
      </div>
    </section>
  );
}

function FilterTile({ on, onClick, tone, value, label, hint }) {
  return (
    <button type="button" className={`imp-tile${tone ? ` is-${tone}` : ""}`} aria-pressed={on} onClick={onClick}>
      <span className="imp-tile-label">{label}</span>
      <span className="imp-tile-value">{value}</span>
      <span className="imp-tile-hint">{hint}</span>
    </button>
  );
}

/**
 * One soft card per spreadsheet row: who, where, and — under it — anything
 * to fix, in words. The whole card opens the editor; × takes it out.
 */
function ImportList({ rows, onOpen, onRemove, disabled }) {
  return (
    <ul className="imp-rows">
      {rows.map((row, i) => {
        const c = row.clean;
        const v = row.values;
        const where = row.classLabel ? `Class ${row.classLabel}` : [v.grade, v.section].filter(Boolean).join(" ") || "No class";
        const messages = rowMessages(row);
        const meta = [c.admissionNo || v.admissionNo || "No admission no.", where, c.stype ? typeLabel[c.stype] : v.stype || null, c.house || v.house || null, c.roll ? `Roll ${c.roll}` : null]
          .filter(Boolean)
          .join(" · ");
        return (
          // The first screenful eases in; the rest just appear.
          <li key={row.id} className={`imp-row${row.ok ? "" : " is-bad"}`} style={i < 16 ? { "--i": i } : { animation: "none" }}>
            <button
              type="button"
              className="imp-row-main"
              onClick={() => onOpen(row)}
              disabled={disabled}
              aria-label={`Row ${row.line}, ${c.name || "no name"}. ${row.ok ? "Ready" : "Needs fixing"}. Open to edit.`}
            >
              <span className="imp-line">{row.line}</span>
              <span className="imp-row-text">
                <span className="imp-row-name">
                  {c.name || v.name || "No name"}
                  {row.ok && row.ownClass && <Chip tone="info">Your class</Chip>}
                  {row.ok && row.newClass && <Chip tone="wait">New class</Chip>}
                </span>
                <span className="imp-row-meta">{meta}</span>
                {messages.length > 0 && (
                  <span className="imp-msgs">
                    {messages.map((m, k) => (
                      <span key={k} className={`imp-msg ${m.tone === "danger" ? "is-bad" : "is-wait"}`}>
                        <Icon name={m.tone === "danger" ? "alert" : "info"} size={14} />
                        {m.text}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <span className="imp-row-state">
                {row.ok ? (
                  <span className="imp-ok"><Icon name="check" size={16} />Ready</span>
                ) : (
                  <span className="imp-fix">Fix<Icon name="right" size={16} /></span>
                )}
              </span>
            </button>
            <button type="button" className="imp-remove" disabled={disabled} onClick={() => onRemove(row)} aria-label={`Remove row ${row.line}`} title="Remove from this import">
              <Icon name="close" size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function EditRowDialog({ row, houses, ownClass, onClose, onSave, onRemove, validate }) {
  const ref = useRef(null);
  const [values, setValues] = useState(null);

  useEffect(() => {
    setValues(row ? { ...row.values } : null);
    // Only when a different row opens: a revalidation must not wipe the edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.id]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (row && !el.open) el.showModal();
    if (!row && el.open) el.close();
  }, [row]);

  const live = useMemo(() => (row && values ? validate(row.id, values) : null), [row, values, validate]);
  const set = (patch) => setValues((prev) => ({ ...prev, ...patch }));
  const err = (key) => live?.errors?.[key];
  const cls = (key) => `input${err(key) ? " is-bad" : ""}`;

  return (
    <dialog className="dlg imp-dlg" ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()} aria-labelledby="edit-row-title">
      {row && values && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onSave(row.id, values);
          }}
        >
          <div className="dlg-body">
            <div className="imp-dlg-head">
              <span className={`imp-line${live?.ok ? "" : " is-bad"}`}>{row.line}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 className="dlg-title" id="edit-row-title">Row {row.line}</h2>
                <p className="dlg-text">Changes apply to this import only.</p>
              </div>
              <span className={`imp-dlg-state ${live?.ok ? "is-ok" : "is-bad"}`}>{live?.ok ? "Ready" : "Needs fixing"}</span>
            </div>

            <div className="form-2">
              <Field label={FIELD_LABEL.admissionNo} error={err("admissionNo")}>
                <input className={cls("admissionNo")} value={values.admissionNo} onChange={(e) => set({ admissionNo: e.target.value })} placeholder="e.g. 20261042" maxLength={20} autoCapitalize="characters" autoComplete="off" spellCheck={false} autoFocus />
              </Field>
              <Field label="Roll No (optional)" error={err("roll")}>
                <input className={cls("roll")} inputMode="numeric" value={values.roll} onChange={(e) => set({ roll: e.target.value.replace(/[^0-9]/g, "") })} placeholder="Blank for the next free number" maxLength={4} autoComplete="off" />
              </Field>
            </div>

            <Field label={FIELD_LABEL.name} error={err("name")}>
              <input className={cls("name")} value={values.name} onChange={(e) => set({ name: e.target.value })} placeholder="As on the admission form" maxLength={80} autoComplete="off" />
            </Field>

            <div className="form-2">
              <Field label="Grade" error={err("grade")}>
                <input className={cls("grade")} inputMode="numeric" value={values.grade} onChange={(e) => set({ grade: e.target.value })} placeholder={ownClass ? String(ownClass.grade) : "1–12"} maxLength={8} autoComplete="off" />
              </Field>
              <Field label="Section" error={err("section")}>
                <input className={cls("section")} value={values.section} onChange={(e) => set({ section: e.target.value })} placeholder={ownClass ? ownClass.key.split("|")[1] : "e.g. A"} maxLength={20} autoCapitalize="characters" autoComplete="off" />
              </Field>
            </div>

            <Choices
              label="Student type"
              error={err("stype")}
              value={live?.clean?.stype || null}
              onChange={(t) => set({ stype: t })}
              options={STUDENT_TYPE_VALUES.map((t) => ({ value: t, label: typeLabel[t] || t }))}
            />
            <Choices
              label="House (optional)"
              error={err("house")}
              value={live?.clean?.house || (values.house ? null : "")}
              onChange={(h) => set({ house: h })}
              options={[{ value: "", label: "None" }, ...houses.map((h) => ({ value: h, label: h }))]}
            />

            {(live?.warnings || []).map((w, i) => (
              <p key={i} className="imp-msg is-wait" style={{ marginTop: 10 }}><Icon name="info" size={14} />{w}</p>
            ))}
            {!!err("server") && <p className="imp-msg is-bad" style={{ marginTop: 10 }}><Icon name="alert" size={14} />{err("server")}</p>}
          </div>
          <div className="dlg-actions">
            <button type="button" className="btn btn-ghost imp-dlg-remove" onClick={() => onRemove(row)}>
              <Icon name="trash" size={16} />Remove
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => ref.current.close()}>Cancel</button>
            <button className="btn btn-primary">{live?.ok ? "Save row" : "Save — still needs fixing"}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** Pill choices — one click, nothing to open — for the short fixed lists. */
function Choices({ label, error, value, onChange, options }) {
  return (
    <div className="field" role="radiogroup" aria-label={label}>
      <span className="field-label">{label}</span>
      <div className="imp-choices">
        {options.map((o) => (
          <button key={o.value || "none"} type="button" role="radio" aria-checked={o.value === value} className="imp-choice" onClick={() => onChange(o.value)}>
            {o.value === value && <Icon name="check" size={15} />}
            {o.label}
          </button>
        ))}
      </div>
      {!!error && <span className="field-help" style={{ color: "var(--negative)" }}>{error}</span>}
    </div>
  );
}

function Field({ label, error, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {!!error && <span className="field-help" style={{ color: "var(--negative)" }}>{error}</span>}
    </label>
  );
}
