"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useSchoolData } from "@/context/SchoolDataContext";
import { REPORT_FORMAT, addDays, buildReport, emailReport, lastSaturday, openReport, printReport, weekStart } from "@/lib/report";
import { describeError } from "@/lib/errors";
import { canPrintReports, roleLabel } from "@/domain/roles";
import { fmtDay, fmtDayCompact, givenName, todayISO } from "@/utils/format";
import { Avatar, Icon, PageHead, useFeedback } from "@/components/dash/ui";

/**
 * The printed sheets, built from the same reportData/reportHtml the app
 * uses, so the office files one document whichever device produced it.
 *
 * Like the app's ReportPreview, "Show report" opens the sheet right here,
 * looking like the paper, and what to do with it — print, email a colleague,
 * open it on its own — floats under it. Printing goes through the browser's
 * dialog, which also saves as PDF.
 *
 * Laid out like Bulk add: pick the sheet from three cards, pick the days with
 * one-tap chips, and the report eases in below.
 */

const A4_PX = 794; // 210mm at 96dpi
const DESK = "#E8E4DC";
// Screen-only dressing: a sheet of paper on a desk. `@media screen` keeps it
// out of the printed copy, which is built from the same html.
const SCREEN_CSS = `@media screen {
  html { background: ${DESK}; }
  body { background: #fff; width: ${A4_PX}px; max-width: calc(100% - 28px); box-sizing: border-box; margin: 18px auto; padding: 12mm; box-shadow: 0 4px 24px rgba(0,0,0,.12); border-radius: 4px; }
}`;
const forScreen = (html) => {
  const head = `<style>${SCREEN_CSS}</style>`;
  return html.includes("<head>") ? html.replace("<head>", `<head>${head}`) : head + html;
};

export default function ReportsPage() {
  const { user } = useAuth();
  const { staff } = useSchoolData();
  const feedback = useFeedback();
  const schoolWide = canPrintReports(user.role);
  const today = todayISO();

  const formats = [
    { id: REPORT_FORMAT.REGISTER, icon: "students", title: schoolWide ? "Attendance register" : `${user.classLabel || "Class"} register`, text: "Every student and every checkpoint, one row each. What goes in the file.", show: true },
    { id: REPORT_FORMAT.HEADCOUNT, icon: "duties", title: "Headcount report", text: "Counts per checkpoint, then only the children who were not present, with the reason.", show: schoolWide },
    { id: REPORT_FORMAT.SATURDAY, icon: "reports", title: "Saturday assembly sheet", text: "The school's own assembly sheet: grade band by house, ready for signatures.", show: schoolWide },
  ].filter((f) => f.show);

  const [format, setFormat] = useState(formats[0].id);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  // The report on screen: { state: "loading" | "ready" | "empty", title, subtitle, report }.
  const [preview, setPreview] = useState(null);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState(null);
  const [frameReady, setFrameReady] = useState(false);
  const previewRef = useRef(null);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(t);
  }, [notice]);

  const saturday = format === REPORT_FORMAT.SATURDAY;
  const quick = saturday
    ? [
        { label: "Last Saturday", from: lastSaturday(today), to: lastSaturday(today) },
        { label: "The one before", from: addDays(lastSaturday(today), -7), to: addDays(lastSaturday(today), -7) },
      ]
    : [
        { label: "Today", from: today, to: today },
        { label: "This week", from: weekStart(today), to: today },
        { label: "Last Saturday", from: lastSaturday(today), to: lastSaturday(today) },
      ];
  const quickOn = (qk) => qk.from === from && (saturday || qk.to === to);
  const range = saturday || from === to ? fmtDay(from) : `${fmtDay(from < to ? from : to)} to ${fmtDay(from < to ? to : from)}`;

  async function show() {
    const start = from < to || saturday ? from : to;
    const end = saturday ? from : from < to ? to : from;
    const title = formats.find((f) => f.id === format)?.title || "Attendance report";
    setBusy(true);
    setNotice(null);
    setFrameReady(false);
    setPreview({
      state: "loading",
      title,
      subtitle: start === end ? fmtDay(start) : `${fmtDayCompact(start)} to ${fmtDayCompact(end)}`,
      emptyMessage: start === end ? "No checkpoint was submitted on this day." : "No checkpoint was submitted between these dates.",
      report: null,
    });
    requestAnimationFrame(() => previewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    try {
      const report = await buildReport({
        from: start,
        to: end,
        format,
        generatedBy: user.name,
        classKey: schoolWide ? null : user.classKey,
        classLabel: schoolWide ? null : user.classLabel,
      });
      setPreview((p) => ({ ...p, report, state: report.empty ? "empty" : "ready" }));
    } catch (e) {
      setPreview(null);
      const d = describeError(e, { message: "The report could not be built." });
      feedback.alert({ title: d.title, message: d.message });
    } finally {
      setBusy(false);
    }
  }

  const report = preview?.report;
  const onPrint = async () => {
    try {
      await printReport(report.html);
    } catch (e) {
      const d = describeError(e, { title: "Could not print the report", message: "Please try again." });
      feedback.alert({ title: d.title, message: d.message });
    }
  };
  // Opens the person's mail program addressed to one colleague.
  const onEmail = (person) => {
    setPicking(false);
    const what = preview?.title || "Attendance report";
    const when = preview?.subtitle ? ` — ${preview.subtitle}` : "";
    emailReport({
      to: person.email,
      subject: `${what}${when}`,
      body:
        `Dear ${givenName(person.name) || person.name},\n\n` +
        `Please find the ${what.toLowerCase()}${preview?.subtitle ? ` for ${preview.subtitle}` : ""} attached.\n\n` +
        `Regards,\n${user?.name || ""}`,
    });
    setNotice(`Email to ${person.name} opened. A browser cannot attach files: use Print → Save as PDF, then attach it.`);
  };

  const screenHtml = useMemo(() => (report?.html ? forScreen(report.html) : ""), [report]);

  return (
    <>
      <PageHead title="Reports" lede="Build a sheet and it opens right here. Print it, email it to a colleague, or open it on its own." />

      <div className="imp-enter">
        {/* 1 — which sheet: three cards side by side, one tap each. */}
        <p className="imp-kicker"><span className="imp-step">1</span>Which sheet</p>
        <div className="rpt-sheets" role="radiogroup" aria-label="Which sheet">
          {formats.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={format === f.id} className="rpt-sheet" onClick={() => setFormat(f.id)}>
              <span className="rpt-sheet-top">
                <span className="rpt-sheet-icon"><Icon name={f.icon} size={22} /></span>
                <span className="rpt-sheet-tick" aria-hidden="true"><Icon name="check" size={14} /></span>
              </span>
              <b>{f.title}</b>
              <small>{f.text}</small>
            </button>
          ))}
        </div>

        {/* 2 — which days: chips for the usual answers, dates for the rest. */}
        <section className="imp-card rpt-dates">
          <div className="rpt-dates-pick">
            <p className="imp-kicker"><span className="imp-step">2</span>{saturday ? "Which Saturday" : "Which days"}</p>
            <div className="imp-choices">
              {quick.map((qk) => (
                <button
                  key={qk.label}
                  type="button"
                  className="imp-choice"
                  aria-checked={quickOn(qk)}
                  role="radio"
                  onClick={() => {
                    setFrom(qk.from);
                    setTo(qk.to);
                  }}
                >
                  {quickOn(qk) && <Icon name="check" size={15} />}
                  {qk.label}
                </button>
              ))}
            </div>
            <div className="rpt-date-fields">
              <label className="field">
                <span className="field-label">{saturday ? "Saturday" : "From"}</span>
                <input className="input" type="date" max={today} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
              </label>
              {!saturday && (
                <label className="field">
                  <span className="field-label">To</span>
                  <input className="input" type="date" max={today} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
                </label>
              )}
            </div>
          </div>
          <div className="rpt-go">
            <span className="rpt-go-range"><Icon name="today" size={18} />{range}</span>
            <button className="btn btn-primary imp-dock-btn" onClick={show} disabled={busy}>
              <Icon name="reports" size={18} />{busy ? "Preparing…" : "Show report"}
            </button>
          </div>
        </section>
      </div>

      {preview && (
        <section className="rpt-preview imp-enter" ref={previewRef} aria-label="The report">
          <div className="rpt-preview-head">
            <span className="rpt-sheet-icon"><Icon name="reports" size={22} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 className="imp-result-title">{preview.title}</h2>
              <p className="panel-note">{preview.subtitle}</p>
            </div>
            {preview.state === "ready" && (
              <button className="btn btn-ghost btn-sm" onClick={() => openReport(report.html)}>Open in a new tab</button>
            )}
          </div>

          <div className="rpt-desk">
            {preview.state === "loading" && (
              <div className="rpt-paper is-loading" role="status" aria-live="polite">
                {[0.6, 0.35, 1, 1, 0.85, 1, 0.7, 0.9].map((w, i) => (
                  <span key={i} className="rpt-line" style={{ width: `${w * 100}%`, animationDelay: `${i * 80}ms` }} />
                ))}
                <span className="rpt-loading-text">Preparing the report…</span>
              </div>
            )}
            {preview.state === "empty" && (
              <div className="rpt-paper rpt-empty">
                <span className="imp-orb"><Icon name="reports" size={28} /></span>
                <b className="imp-drop-title">Nothing to show yet</b>
                <span className="panel-note">{preview.emptyMessage}</span>
              </div>
            )}
            {preview.state === "ready" && (
              <iframe
                className={`report-frame${frameReady ? " is-ready" : ""}`}
                title={preview.title}
                srcDoc={screenHtml}
                sandbox="allow-same-origin allow-modals"
                onLoad={() => setFrameReady(true)}
              />
            )}
          </div>

          {/* What to do with it, floating where the hand already is. */}
          {preview.state === "ready" && (
            <div className="imp-dock rpt-dock">
              {notice ? (
                <span className="rpt-notice" role="status"><Icon name="info" size={18} />{notice}</span>
              ) : (
                <span className="imp-dock-note">Your browser&apos;s print dialog can also save it as a PDF.</span>
              )}
              <div className="rpt-dock-actions">
                <button className="btn btn-ghost rpt-dock-ghost" onClick={() => setPicking(true)}><Icon name="mail" size={18} />Email a colleague</button>
                <button className="btn btn-primary imp-dock-btn" onClick={onPrint}><Icon name="print" size={18} />Print</button>
              </div>
            </div>
          )}
        </section>
      )}

      <RecipientDialog open={picking} people={staff} meId={user?.id} onClose={() => setPicking(false)} onPick={onEmail} />
    </>
  );
}

// The stored label is usually "Class 10 Balram" already; never "Class Class …".
const classText = (label) => (!label ? null : /^class\b/i.test(label) ? label : `Class ${label}`);

/**
 * Who to email the report to: the staff list, searchable by name, role, class
 * or address. Only people with an email address are offered. The sender is
 * listed last, as "(you)" — emailing it to yourself is a common way to get it
 * somewhere else.
 */
function RecipientDialog({ open, people, meId, onClose, onPick }) {
  const ref = useRef(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      setQuery("");
      el.showModal();
    }
    if (!open && el.open) el.close();
  }, [open]);

  const withEmail = useMemo(
    () =>
      (people || [])
        .filter((p) => p.email && p.active !== false)
        .sort((a, b) => (a.id === meId) - (b.id === meId) || a.name.localeCompare(b.name)),
    [people, meId]
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return withEmail;
    return withEmail.filter((p) =>
      [p.name, p.email, roleLabel(p.role), p.classLabel, p.classKey].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
    );
  }, [withEmail, query]);

  return (
    <dialog className="dlg imp-dlg" ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()} aria-labelledby="email-to-title">
      {open && (
        <>
          <div className="dlg-body">
            <div className="imp-dlg-head">
              <span className="rpt-sheet-icon"><Icon name="mail" size={22} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 className="dlg-title" id="email-to-title">Email the report to…</h2>
                <p className="dlg-text">Your email program opens addressed to them. Nothing is sent until you press Send.</p>
              </div>
            </div>
            <div className="search rpt-search">
              <Icon name="search" size={17} />
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, role or class" aria-label="Search the staff list" autoFocus />
            </div>
            {shown.length === 0 ? (
              <div className="rpt-none">
                <b>{withEmail.length ? "No one found" : "No email addresses yet"}</b>
                <span className="panel-note">
                  {withEmail.length ? `Nobody on the staff list matches “${query.trim()}”.` : "Staff email addresses are added on the Staff page."}
                </span>
              </div>
            ) : (
              <ul className="rpt-people">
                {shown.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="rpt-person" onClick={() => onPick(p)}>
                      <Avatar name={p.name} url={p.photoUrl} />
                      <span className="rpt-person-text">
                        <b>{p.id === meId ? `${p.name} (you)` : p.name}</b>
                        <small>{[roleLabel(p.role), classText(p.classLabel), p.email].filter(Boolean).join(" · ")}</small>
                      </span>
                      <Icon name="right" size={18} className="rpt-person-go" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="dlg-actions">
            <button className="btn btn-ghost" onClick={() => ref.current.close()}>Cancel</button>
          </div>
        </>
      )}
    </dialog>
  );
}
