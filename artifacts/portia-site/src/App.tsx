import { useEffect, useLayoutEffect, useRef } from "react";
import { ClerkProvider, SignIn, SignUp, useClerk, useAuth as useClerkAuth } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Route, Switch, Router as WouterRouter, useLocation, Redirect } from 'wouter';

import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import NotFound from '@/pages/not-found';

// Marketing pages
import Home from '@/pages/Home';
import Features from '@/pages/Features';
import About from '@/pages/About';
import PrivacyPage from '@/pages/legal/privacy';
import TermsPage from '@/pages/legal/terms';
import HipaaPage from '@/pages/legal/hipaa';

// App pages
import HomePage from '@/pages/app/HomePage';
import LearnersPage from '@/pages/app/LearnersPage';
import CreateLearnerPage from '@/pages/app/CreateLearnerPage';
import LearnerDetailPage from '@/pages/app/LearnerDetailPage';
import EditLearnerPage from '@/pages/app/EditLearnerPage';
import SessionNotePage from '@/pages/app/SessionNotePage';
import TeamPage from '@/pages/app/TeamPage';
import CurriculumLibraryPage from '@/pages/app/CurriculumLibraryPage';
import EidbiMandatePage from '@/pages/app/EidbiMandatePage';
import SettingsPage from '@/pages/app/SettingsPage';
import LicensingPage from '@/pages/app/LicensingPage';
import ItpImportPage from '@/pages/app/ItpImportPage';
import SessionNoteReportPage from '@/pages/app/SessionNoteReportPage';
import BillingWorksheetPage from '@/pages/app/BillingWorksheetPage';
import StaffHoursPage from '@/pages/app/StaffHoursPage';
import AirtableSyncPage from '@/pages/app/AirtableSyncPage';
import PortalHomePage from '@/pages/portal/PortalHomePage';
import PortalLearnerPage from '@/pages/portal/PortalLearnerPage';
import SchedulePage from '@/pages/app/SchedulePage';
import { setAuthTokenGetter as setGeneratedAuthTokenGetter } from '@workspace/api-client-react';

// Platform pages
import PlatformOrganizationsPage from '@/pages/platform/PlatformOrganizationsPage';
import PlatformOrganizationDetailPage from '@/pages/platform/PlatformOrganizationDetailPage';
import { useAuth } from '@/lib/useAuth';
import {
  resetAuthSessionInvalidation,
  SessionInvalidError,
  setAuthSessionInvalidHandler,
  setAuthTokenGetter,
} from '@/lib/api';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A Clerk session failure triggers a redirect to sign-in. Retrying while
      // that happens would only ask the stale session for another token.
      retry: (failureCount, error) =>
        !(error instanceof SessionInvalidError) && failureCount < 3,
    },
  },
});

const rawClerkPublishableKey =
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
const externalClerk =
  import.meta.env.VITE_CLERK_SOURCE === 'external';
const clerkPubKey = externalClerk
  ? rawClerkPublishableKey
  : publishableKeyFromHost(
      window.location.hostname,
      rawClerkPublishableKey,
    );

const clerkProxyUrl = externalClerk
  ? undefined
  : import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY');
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: '#1c6ef2',
    colorForeground: '#0f172a',
    colorMutedForeground: '#64748b',
    colorDanger: '#ef4444',
    colorBackground: '#ffffff',
    colorInput: '#f8fafc',
    colorInputForeground: '#0f172a',
    colorNeutral: '#e2e8f0',
    fontFamily: "'Onest', system-ui, sans-serif",
    borderRadius: '0.75rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-white rounded-2xl w-[440px] max-w-full overflow-hidden shadow-xl',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: 'text-slate-900 font-bold',
    headerSubtitle: 'text-slate-500',
    socialButtonsBlockButtonText: 'text-slate-700 font-medium',
    formFieldLabel: 'text-slate-700 font-medium',
    footerActionLink: 'text-blue-600 font-medium hover:text-blue-700',
    footerActionText: 'text-slate-500',
    dividerText: 'text-slate-400',
    identityPreviewEditButton: 'text-blue-600',
    formFieldSuccessText: 'text-green-600',
    alertText: 'text-slate-700',
    logoBox: 'flex justify-center mb-2',
    logoImage: 'h-8 w-auto',
    socialButtonsBlockButton: 'border border-slate-200 hover:bg-slate-50',
    formButtonPrimary: 'bg-blue-600 hover:bg-blue-700 text-white font-semibold',
    formFieldInput: 'border-slate-200 bg-slate-50 text-slate-900 focus:border-blue-500',
    footerAction: 'bg-slate-50',
    dividerLine: 'bg-slate-200',
    alert: 'bg-red-50 border-red-200',
    otpCodeFieldInput: 'border-slate-200 text-slate-900',
    formFieldRow: 'gap-2',
    main: 'gap-4',
  },
};

function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col min-h-screen">
      <Navbar />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}

function SignInPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#040B1B] px-4">
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
    </div>
  );
}

function SignUpPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#040B1B] px-4">
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
    </div>
  );
}

const Spinner = () => (
  <div className="min-h-screen bg-[#040B1B] flex items-center justify-center">
    <div className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin" />
  </div>
);

/** Guard for authenticated routes. */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useClerkAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (isLoaded && !isSignedIn) navigate('/sign-in', { replace: true });
  }, [isLoaded, isSignedIn, navigate]);

  if (!isLoaded) return <Spinner />;
  if (!isSignedIn) return null;
  return <>{children}</>;
}

/** Guard for Platform Admin routes. */
function RequirePlatformAdmin({ children }: { children: React.ReactNode }) {
  const { platformAdmin, isLoading } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (!isLoading && !platformAdmin) navigate('/app', { replace: true });
  }, [isLoading, platformAdmin, navigate]);

  if (isLoading) return <Spinner />;
  if (!platformAdmin) return null;
  return <>{children}</>;
}


/** Home: show Home marketing page to guests, redirect to /app for signed-in users. */
function HomeRedirect() {
  const { isLoaded, isSignedIn } = useClerkAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (isLoaded && isSignedIn) navigate('/app', { replace: true });
  }, [isLoaded, isSignedIn, navigate]);

  if (!isLoaded) return <Spinner />;
  if (isSignedIn) return null;
  return <MarketingLayout><Home /></MarketingLayout>;
}

/** Invalidate react-query cache on user change. */
function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, qc]);

  return null;
}

function ClerkApiTokenSetter() {
  const { getToken, isSignedIn, sessionId } = useClerkAuth();
  const { signOut } = useClerk();
  const qc = useQueryClient();
  const activeSessionIdRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!isSignedIn || !sessionId) {
      activeSessionIdRef.current = null;
      setAuthTokenGetter(null);
      setGeneratedAuthTokenGetter(null);
      return () => {
        setAuthTokenGetter(null);
        setGeneratedAuthTokenGetter(null);
      };
    }

    // Hook function identities may change while Clerk still reports the same
    // stale session. Only a genuinely new session may reopen API traffic.
    if (activeSessionIdRef.current !== sessionId) {
      activeSessionIdRef.current = sessionId;
      resetAuthSessionInvalidation();
    }
    const tokenGetter = () => getToken();
    setAuthTokenGetter(tokenGetter);
    setGeneratedAuthTokenGetter(tokenGetter);
    setAuthSessionInvalidHandler(async () => {
      qc.clear();
      await signOut({ redirectUrl: `${basePath}/sign-in` });
    });

    return () => {
      setAuthTokenGetter(null);
      setGeneratedAuthTokenGetter(null);
      setAuthSessionInvalidHandler(null);
    };
  }, [getToken, isSignedIn, qc, sessionId, signOut]);

  return null;
}

function AppRouter() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: {
          start: {
            title: 'Welcome back',
            subtitle: 'Sign in to access Aspire Pro',
          },
        },
        signUp: {
          start: {
            title: 'Create your account',
            subtitle: 'Join your Aspire Pro clinic',
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <ClerkApiTokenSetter />
          <ClerkQueryClientCacheInvalidator />
          <Switch>
            {/* Home — marketing or redirect to /app */}
            <Route path="/" component={HomeRedirect} />

            {/* Marketing */}
            <Route path="/features">
              <MarketingLayout><Features /></MarketingLayout>
            </Route>
            <Route path="/about">
              <MarketingLayout><About /></MarketingLayout>
            </Route>

            {/* Legal */}
            <Route path="/privacy">
              <MarketingLayout><PrivacyPage /></MarketingLayout>
            </Route>
            <Route path="/terms">
              <MarketingLayout><TermsPage /></MarketingLayout>
            </Route>
            <Route path="/hipaa">
              <MarketingLayout><HipaaPage /></MarketingLayout>
            </Route>

            {/* Legacy /login redirect */}
            <Route path="/login">
              <Redirect to="/sign-in" />
            </Route>

            {/* Clerk sign-in/up — MUST use /*? wildcard verbatim */}
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignUpPage} />

            {/* Platform Admin */}
            <Route path="/platform/organizations">
              <RequireAuth>
                <RequirePlatformAdmin>
                  <PlatformOrganizationsPage />
                </RequirePlatformAdmin>
              </RequireAuth>
            </Route>
            <Route path="/platform/organizations/:orgId">
              {(params) => (
                <RequireAuth>
                  <RequirePlatformAdmin>
                    <PlatformOrganizationDetailPage orgId={params.orgId} />
                  </RequirePlatformAdmin>
                </RequireAuth>
              )}
            </Route>

            {/* App root */}
            <Route path="/app">
              <RequireAuth><HomePage /></RequireAuth>
            </Route>

            {/* Learners */}
            <Route path="/app/learners">
              <RequireAuth><LearnersPage /></RequireAuth>
            </Route>
            <Route path="/app/learners/new">
              <RequireAuth><CreateLearnerPage /></RequireAuth>
            </Route>
            <Route path="/app/learners/itp-import">
              <RequireAuth><ItpImportPage /></RequireAuth>
            </Route>
            <Route path="/app/learners/:learnerId/notes/new">
              {(params) => (
                <RequireAuth>
                  <SessionNotePage learnerId={params.learnerId} />
                </RequireAuth>
              )}
            </Route>
            <Route path="/app/learners/:learnerId/notes/:noteId">
              {(params) => (
                <RequireAuth>
                  <SessionNotePage learnerId={params.learnerId} noteId={params.noteId} />
                </RequireAuth>
              )}
            </Route>
            <Route path="/app/learners/:learnerId/edit">
              {(params) => (
                <RequireAuth>
                  <EditLearnerPage learnerId={params.learnerId} />
                </RequireAuth>
              )}
            </Route>
            <Route path="/app/learners/:learnerId">
              {(params) => (
                <RequireAuth>
                  <LearnerDetailPage learnerId={params.learnerId} />
                </RequireAuth>
              )}
            </Route>

            {/* Team */}
            <Route path="/app/schedule">
              <RequireAuth><SchedulePage /></RequireAuth>
            </Route>

            <Route path="/app/team">
              <RequireAuth><TeamPage /></RequireAuth>
            </Route>

            {/* Curriculum Library */}
            <Route path="/app/programs">
              <RequireAuth><CurriculumLibraryPage /></RequireAuth>
            </Route>

            {/* EIDBI Mandate */}
            <Route path="/app/eidbi">
              <RequireAuth><EidbiMandatePage /></RequireAuth>
            </Route>

            {/* Settings */}
            <Route path="/app/settings">
              <RequireAuth><SettingsPage /></RequireAuth>
            </Route>

            {/* Reports */}
            <Route path="/app/reports/session-notes">
              <RequireAuth><SessionNoteReportPage /></RequireAuth>
            </Route>
            <Route path="/app/reports/billing">
              <RequireAuth><BillingWorksheetPage /></RequireAuth>
            </Route>
            <Route path="/app/reports/staff-hours">
              <RequireAuth><StaffHoursPage /></RequireAuth>
            </Route>
            <Route path="/app/settings/airtable">
              <RequireAuth><AirtableSyncPage /></RequireAuth>
            </Route>

            {/* Family portal (guardians; no clinic membership required) */}
            <Route path="/portal">
              <RequireAuth><PortalHomePage /></RequireAuth>
            </Route>
            <Route path="/portal/learners/:learnerId">
              {(params) => (
                <RequireAuth>
                  <PortalLearnerPage learnerId={params.learnerId} />
                </RequireAuth>
              )}
            </Route>

            {/* Private organization licensing workspace */}
            <Route path="/app/licensing">
              <RequireAuth><LicensingPage /></RequireAuth>
            </Route>

            <Route component={NotFound} />
          </Switch>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <AppRouter />
    </WouterRouter>
  );
}

export default App;
