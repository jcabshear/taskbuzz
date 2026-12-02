import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './lib/auth';
import { BeeLoader, ToastProvider } from './ui';

// Route-level code splitting: contractors opening a job link download only the job page.
const MarketingLayout = lazy(() => import('./pages/marketing/MarketingLayout'));
const Home = lazy(() => import('./pages/marketing/Home'));
const Features = lazy(() => import('./pages/marketing/Features'));
const HowItWorks = lazy(() => import('./pages/marketing/HowItWorks'));
const Agents = lazy(() => import('./pages/marketing/Agents'));
const PropertyManagers = lazy(() => import('./pages/marketing/PropertyManagers'));
const Pricing = lazy(() => import('./pages/marketing/Pricing'));
const Faq = lazy(() => import('./pages/marketing/Faq'));
const Contact = lazy(() => import('./pages/marketing/Contact'));
const Privacy = lazy(() => import('./pages/marketing/Legal').then((m) => ({ default: m.Privacy })));
const Terms = lazy(() => import('./pages/marketing/Legal').then((m) => ({ default: m.Terms })));
const SmsTerms = lazy(() => import('./pages/marketing/Legal').then((m) => ({ default: m.SmsTerms })));

const Login = lazy(() => import('./pages/auth/Auth').then((m) => ({ default: m.Login })));
const Signup = lazy(() => import('./pages/auth/Auth').then((m) => ({ default: m.Signup })));
const Forgot = lazy(() => import('./pages/auth/Auth').then((m) => ({ default: m.Forgot })));
const Reset = lazy(() => import('./pages/auth/Auth').then((m) => ({ default: m.Reset })));
const VerifyEmail = lazy(() => import('./pages/auth/Auth').then((m) => ({ default: m.VerifyEmail })));
const Invite = lazy(() => import('./pages/auth/Auth').then((m) => ({ default: m.Invite })));

const JobPage = lazy(() => import('./pages/public/JobPage'));
const Onboard = lazy(() => import('./pages/public/Onboard'));
const Profile = lazy(() => import('./pages/public/Profile'));

const AppShell = lazy(() => import('./pages/app/AppShell'));
const Dashboard = lazy(() => import('./pages/app/Dashboard'));
const Jobs = lazy(() => import('./pages/app/Jobs'));
const JobComposer = lazy(() => import('./pages/app/JobComposer'));
const JobDetail = lazy(() => import('./pages/app/JobDetail'));
const Contractors = lazy(() => import('./pages/app/Contractors'));
const ContractorDetail = lazy(() => import('./pages/app/ContractorDetail'));
const Categories = lazy(() => import('./pages/app/Categories'));
const Messages = lazy(() => import('./pages/app/Messages'));
const Analytics = lazy(() => import('./pages/app/Analytics'));
const Settings = lazy(() => import('./pages/app/Settings'));
const DevTools = lazy(() => import('./pages/app/DevTools'));
const Admin = lazy(() => import('./pages/admin/Admin'));

const Fallback = () => <div className="flex min-h-[60dvh] items-center justify-center"><BeeLoader /></div>;

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

/** Client-side gate for UX only. Every API call is authorised on the server regardless. */
function RequireAuth({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading || !me) return <Fallback />;
  if (!me.user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (admin && !me.user.is_platform_admin) return <Navigate to="/app" replace />;
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-sm font-medium text-honey-700">404</p>
      <h1 className="text-2xl">This page doesn’t exist</h1>
      <p className="text-muted">The link may be old or mistyped.</p>
      <a href="/" className="mt-2 text-sm font-medium text-ink underline">Go to TaskBuzz</a>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <ScrollToTop />
          <Suspense fallback={<Fallback />}>
            <Routes>
              <Route element={<MarketingLayout />}>
                <Route index element={<Home />} />
                <Route path="features" element={<Features />} />
                <Route path="how-it-works" element={<HowItWorks />} />
                <Route path="for-real-estate-agents" element={<Agents />} />
                <Route path="for-property-managers" element={<PropertyManagers />} />
                <Route path="pricing" element={<Pricing />} />
                <Route path="faq" element={<Faq />} />
                <Route path="contact" element={<Contact />} />
                <Route path="privacy" element={<Privacy />} />
                <Route path="terms" element={<Terms />} />
                <Route path="sms-terms" element={<SmsTerms />} />
              </Route>

              <Route path="login" element={<Login />} />
              <Route path="signup" element={<Signup />} />
              <Route path="forgot-password" element={<Forgot />} />
              <Route path="reset-password" element={<Reset />} />
              <Route path="verify-email" element={<VerifyEmail />} />
              <Route path="invite/:token" element={<Invite />} />

              {/* Contractor pages: no account, no app chrome */}
              <Route path="j/:token" element={<JobPage />} />
              <Route path="join/:token" element={<Onboard />} />
              <Route path="p/:token" element={<Profile />} />

              <Route path="app" element={<RequireAuth><AppShell /></RequireAuth>}>
                <Route index element={<Dashboard />} />
                <Route path="jobs" element={<Jobs />} />
                <Route path="jobs/new" element={<JobComposer />} />
                <Route path="jobs/:id" element={<JobDetail />} />
                <Route path="jobs/:id/edit" element={<JobComposer />} />
                <Route path="contractors" element={<Contractors />} />
                <Route path="contractors/:id" element={<ContractorDetail />} />
                <Route path="categories" element={<Categories />} />
                <Route path="messages" element={<Messages />} />
                <Route path="analytics" element={<Analytics />} />
                <Route path="settings/*" element={<Settings />} />
                <Route path="dev/*" element={<DevTools />} />
              </Route>
              <Route path="admin/*" element={<RequireAuth admin><Admin /></RequireAuth>} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
