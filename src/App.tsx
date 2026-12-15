import { useEffect, useState } from "react";
import { AppProvider, useApp } from "./lib/context";
import { useT } from "./lib/i18n";
import { navigate, useRoute } from "./lib/router";
import { BACKEND, resetDemoData } from "./lib/api";
import { BottomTabs, Navbar, OfflineBanner } from "./components/Navbar";
import { DemoInbox, Toasts } from "./components/Overlays";
import { Home } from "./pages/Home";
import { ForgotPage, LoginPage, RegisterPage, VerifyPage } from "./pages/Auth";
import { DashboardPage, NotFoundPage, ProfilePage } from "./pages/Account";
import { AdminApp } from "./admin/AdminApp";
import { StaffApp } from "./staff/StaffApp";
import { ServicesPage } from "./pages/Services";
import { DocumentsPage } from "./pages/Documents";
import { BookPage } from "./pages/Book";
import { PriorityPage } from "./pages/Priority";
import { ApplicationPage, ApplyPage } from "./pages/Application";
import { MyApplicationsPage, TrackPage } from "./pages/Applications";
import { BoardPage } from "./pages/Board";
import { LEGAL, LegalLinks, Portal } from "./components/Portal";
import { LegalPage } from "./pages/Legal";
import { HelpChat } from "./components/HelpChat";
import { LoanCheckPage } from "./pages/LoanCheck";
import { CheckinPage } from "./pages/Checkin";

/** The only customer pages anyone can open without signing in. Everything else needs an account. */
const PUBLIC = ["/login", "/register", "/verify", "/forgot"];

function Router() {
  const { path, query } = useRoute();
  const { session } = useApp();

  // Pages outside the customer site (consoles, hall display, policies) have their own rules.
  const outside = /^\/(admin|staff)(\/|$)/.test(path) || path === "/board" || (LEGAL as readonly string[]).includes(path);
  const needsLogin = !PUBLIC.includes(path) && !session && !outside;
  const qs = query.toString();
  useEffect(() => {
    // remember where the customer was going, so login can send them back
    if (needsLogin) navigate(path === "/" && !qs ? "/login" : "/login?next=" + encodeURIComponent(path + (qs ? "?" + qs : "")));
  }, [needsLogin, path, qs]);

  if (needsLogin) return null;
  switch (path) {
    case "/":
      return <Home />;
    case "/login":
      return <LoginPage />;
    case "/register":
      return <RegisterPage />;
    case "/verify":
      return <VerifyPage email={query.get("email") ?? ""} />;
    case "/forgot":
      return <ForgotPage />;
    case "/dashboard":
      return <DashboardPage />;
    case "/profile":
      return <ProfilePage />;
    case "/services":
      return <ServicesPage />;
    case "/documents":
      return <DocumentsPage />;
    case "/book":
      return <BookPage />;
    case "/priority":
      return <PriorityPage />;
    case "/apply":
      return <ApplyPage />;
    case "/application":
      return <ApplicationPage />;
    case "/applications":
      return <MyApplicationsPage />;
    case "/track":
      return <TrackPage />;
    case "/checkin":
      return <CheckinPage />;
    case "/loan-check":
      return <LoanCheckPage />;
    default:
      return <NotFoundPage />;
  }
}

function Footer() {
  const { t } = useT();
  const { toast } = useApp();
  const [dev] = useState(() => location.search.includes("dev=1") || location.hash.includes("dev=1"));
  return (
    <footer className="print:hidden border-t-4 border-mari-400 bg-[#1b1b1b] px-4 pb-24 pt-6 text-center text-sm text-slate-300 md:pb-6">
      <LegalLinks className="mb-3 font-medium text-slate-100" />
      <p>{t(BACKEND === "local" ? "foot.text" : "foot.textShared")}</p>
      <a href="demo-documents/index.html" target="_blank" rel="noreferrer" className="mt-2 inline-block text-slate-300 underline">
        {t("foot.demoDocs")}
      </a>
      {/* Only the offline demo can be wiped; the shared database never is. */}
      {dev && BACKEND === "local" && (
        <button
          className="mt-3 rounded-lg border border-dashed border-slate-400 px-3 py-1.5 font-medium"
          onClick={async () => {
            await resetDemoData();
            toast(t("dev.resetDone"), "success");
            setTimeout(() => location.reload(), 600);
          }}
        >
          {t("dev.reset")}
        </button>
      )}
    </footer>
  );
}

/** Customer site and admin console share nothing on screen: different header, menu, session. */
function Shell() {
  const { path } = useRoute();
  const { session } = useApp();
  if (path === "/admin" || path.startsWith("/admin/")) return <AdminApp />;
  if (path === "/staff" || path.startsWith("/staff/")) return <StaffApp />;
  if (path === "/board") return <BoardPage />; // the waiting-hall screen: no menus
  if ((LEGAL as readonly string[]).includes(path)) return <LegalPage />; // open to everyone, signed in or not
  if (PUBLIC.includes(path) && !session)
    return (
      <>
        <Portal>
          <Router />
        </Portal>
        <HelpChat />
      </>
    );
  return (
    <div className="flex min-h-screen flex-col">
      <OfflineBanner />
      <Navbar />
      <main className="flex-1">
        <Router />
      </main>
      <Footer />
      <BottomTabs />
      <HelpChat />
    </div>
  );
}

/**
 * The on-screen inbox exists only in the offline demo, which cannot send email.
 * With the real backend, codes and notices go to the person's email and nothing is shown here.
 */
function InboxUnlessBoard() {
  const { path } = useRoute();
  return BACKEND !== "local" || path === "/board" ? null : <DemoInbox />;
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
      <InboxUnlessBoard />
      <Toasts />
    </AppProvider>
  );
}
