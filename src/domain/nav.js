import {
  ROLES,
  canAddStudent,
  canDeclareHoliday,
  canManageRoster,
  canMark,
  canPrintReports,
  canWorkGate,
  isOversight,
  receivesGateNotices,
} from "./roles";

/**
 * Which dashboard pages each role is offered — the web version of the app's
 * RootNavigator tabs. Like everything in roles.js this decides what the
 * interface OFFERS; the database's RLS policies are the actual boundary.
 *
 * `group` places a page in the sidebar; `tab` puts it on the phone's bottom
 * bar (at most four, the rest live under "More"). Reception holds the gate
 * register and nothing else, as in the app.
 */
const PAGES = [
  { href: "/dashboard", label: "Today", icon: "today", group: "Daily work", tab: true, show: (u) => u.role !== ROLES.RECEPTION },
  { href: "/dashboard/duties", label: "Duties", icon: "duties", group: "Daily work", tab: true, show: (u) => canMark(u.role) },
  {
    href: "/dashboard/students",
    label: "Students",
    icon: "students",
    group: "Daily work",
    tab: true,
    // A class teacher sees their own class; oversight and the nurse see the school.
    show: (u) => isOversight(u.role) || u.role === ROLES.NURSE || !!u.classKey,
  },
  // Bulk add from a spreadsheet (052). Not in the sidebar: opened from Students
  // and Account, like the app opens it from Roster and Account. Listed here so
  // a teacher with no Students page may still open it.
  { href: "/dashboard/students/import", label: "Bulk add students", icon: "students", hidden: true, show: (u) => canAddStudent(u.role) },
  { href: "/dashboard/gate", label: "Gate desk", icon: "gate", group: "Office", tab: (u) => u.role === ROLES.RECEPTION, show: (u) => canWorkGate(u.role) },
  { href: "/dashboard/reports", label: "Reports", icon: "reports", group: "Office", show: (u) => canPrintReports(u.role) || !!u.classKey },
  { href: "/dashboard/staff", label: "Staff", icon: "staff", group: "Office", show: (u) => isOversight(u.role) },
  // Checkpoints, their groups, who marks them and on which days (036, 046).
  { href: "/dashboard/checkpoints", label: "Checkpoints", icon: "duties", group: "Office", show: (u) => canManageRoster(u.role) },
  { href: "/dashboard/timings", label: "Timings", icon: "today", group: "Office", show: (u) => canDeclareHoliday(u.role) },
  { href: "/dashboard/holidays", label: "Holidays", icon: "holiday", group: "Office", show: (u) => canDeclareHoliday(u.role) },
  // Reading a submitted register back, day by day (the app's Records tab).
  { href: "/dashboard/records", label: "Records", icon: "reports", group: "Records", show: (u) => isOversight(u.role) || !!u.classKey },
  { href: "/dashboard/activity", label: "Activity", icon: "activity", group: "Records", show: (u) => u.role !== ROLES.RECEPTION },
  // Every gate sign-out and sign-in (migration 047), for the people a missing child escalates to.
  { href: "/dashboard/notifications", label: "Notifications", icon: "bell", group: "Records", show: (u) => receivesGateNotices(u.role) },
];

export const navFor = (user) => (user ? PAGES.filter((p) => !p.hidden && p.show(user)) : []);

/** The pages, grouped for the sidebar, in order. */
export const navGroups = (user) => {
  const groups = [];
  for (const p of navFor(user)) {
    let g = groups.find((x) => x.name === p.group);
    if (!g) groups.push((g = { name: p.group, pages: [] }));
    g.pages.push(p);
  }
  return groups;
};

/** Up to four pages for the phone's bottom bar. */
export const tabsFor = (user) =>
  navFor(user)
    .filter((p) => (typeof p.tab === "function" ? p.tab(user) : p.tab))
    .slice(0, 4);

/** The page title for a path, for the phone's top bar. */
export const titleFor = (user, pathname) => {
  if (pathname.startsWith("/dashboard/account")) return "Account";
  // Hidden pages included, so "Bulk add students" gets its own title.
  const page = (user ? PAGES.filter((p) => p.show(user)) : [])
    .sort((a, b) => b.href.length - a.href.length)
    .find((p) => pathname === p.href || pathname.startsWith(`${p.href}/`));
  return page?.label || "BG-SAAR";
};

/** Whether `user` may open `pathname` — used to send them home instead. */
export const canOpen = (user, pathname) => {
  if (!user) return false;
  if (pathname === "/dashboard/account") return true;
  const page = [...PAGES]
    .sort((a, b) => b.href.length - a.href.length)
    .find((p) => pathname === p.href || pathname.startsWith(`${p.href}/`));
  return page ? page.show(user) : true;
};

/** Where a role lands after signing in. */
export const homeFor = (user) => navFor(user)[0]?.href || "/dashboard/account";
