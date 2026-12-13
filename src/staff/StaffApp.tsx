import { useEffect, useState, type ReactNode } from "react";
import { BarChart3, LineChart, ClipboardCheck, FileStack, Gavel, History, MonitorPlay, Users, BrainCircuit, MessageSquareWarning } from "lucide-react";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/context";
import { navigate, useRoute } from "../lib/router";
import { getStaffSession, listApplicationsForStaff, selectConsole, staffLogout } from "../lib/api";
import { AdminLogin } from "../admin/AdminLogin";
import { ConsoleLayout, ConsoleProvider, useConsoleSession, type NavItem } from "../admin/AdminApp";
import { AuditLog } from "../admin/AuditLog";
import { StaffAccounts } from "../admin/StaffAccounts";
import { Insights } from "./Insights";
import { FeedbackPage } from "./Feedback";
import { Counter } from "./Counter";
import { StaffApplications } from "./StaffApplications";
import { Review } from "./Review";
import { Reports } from "./Reports";
import { Overview } from "./Overview";

/** Staff console for clerks and managers (#/staff). Not linked from the customer site. */
export function StaffApp() {
  selectConsole("staff"); // this tab acts as the staff console
  const { t } = useT();
  const { toast } = useApp();
  const { path } = useRoute();
  const { setSession, ctx } = useConsoleSession(getStaffSession, "/staff");
  const role = ctx?.session.user.role;
  const home = role === "manager" ? "/staff/overview" : "/staff/counter";

  // Small count on the menu so nothing waits unnoticed.
  const [counts, setCounts] = useState({ review: 0, decide: 0 });
  useEffect(() => {
    if (!ctx) return;
    let alive = true;
    const load = () =>
      Promise.all([listApplicationsForStaff({ status: "submitted" }), listApplicationsForStaff({ status: "forwarded" })])
        .then(([a, b]) => alive && setCounts({ review: a.length, decide: b.length }))
        .catch(() => {});
    load();
    const id = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [ctx, path]);

  useEffect(() => {
    if (ctx && path === "/staff") navigate(home);
  }, [ctx, path, home]);

  if (!ctx)
    return (
      <AdminLogin
        kind="staff"
        onSignedIn={(s) => {
          setSession(s);
          navigate(s.user.role === "manager" ? "/staff/overview" : "/staff/counter");
        }}
      />
    );

  const on = (...p: string[]) => p.includes(path);
  const items: NavItem[] =
    role === "manager"
      ? [
          { to: "/staff/overview", label: t("stf.nav.overview"), icon: BarChart3, on: on("/staff/overview", "/staff") },
          { to: "/staff/applications?status=forwarded", label: t("stf.nav.decisions"), icon: Gavel, on: false, badge: counts.decide },
          { to: "/staff/applications", label: t("stf.nav.applications"), icon: FileStack, on: on("/staff/applications", "/staff/application") },
          { to: "/staff/insights", label: t("ins.nav"), icon: BrainCircuit, on: on("/staff/insights") },
          { to: "/staff/feedback", label: t("fb.nav"), icon: MessageSquareWarning, on: on("/staff/feedback") },
          { to: "/staff/reports", label: t("rep.nav"), icon: LineChart, on: on("/staff/reports") },
          { to: "/staff/accounts", label: t("stf.nav.clerks"), icon: Users, on: on("/staff/accounts") },
          { to: "/staff/audit", label: t("adm.nav.audit"), icon: History, on: on("/staff/audit") },
        ]
      : [
          { to: "/staff/counter", label: t("stf.nav.counter"), icon: MonitorPlay, on: on("/staff/counter", "/staff") },
          { to: "/staff/applications?status=submitted", label: t("stf.nav.toReview"), icon: ClipboardCheck, on: false, badge: counts.review },
          { to: "/staff/applications", label: t("stf.nav.applications"), icon: FileStack, on: on("/staff/applications", "/staff/application") },
        ];

  let page: ReactNode;
  if (path === "/staff/application") page = <Review />;
  else if (path === "/staff/applications") page = <StaffApplications />;
  else if (role === "manager" && path === "/staff/reports") page = <Reports />;
  else if (role === "manager" && path === "/staff/insights") page = <Insights />;
  else if (role === "manager" && path === "/staff/feedback") page = <FeedbackPage />;
  else if (role === "manager" && path === "/staff/accounts") page = <StaffAccounts />;
  else if (role === "manager" && path === "/staff/audit") page = <AuditLog />;
  else if (role === "manager") page = <Overview />;
  else page = <Counter />;

  return (
    <ConsoleProvider value={ctx}>
      <ConsoleLayout
        brand={t("stf.brand")}
        items={items}
        onLogout={async () => {
          await staffLogout();
          setSession(null);
          toast(t("adm.signedOut"), "info");
          navigate("/staff");
        }}
      >
        {page}
      </ConsoleLayout>
    </ConsoleProvider>
  );
}
