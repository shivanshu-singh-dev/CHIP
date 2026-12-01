import { useEffect, useState } from 'react';
import * as defaultApi from './api/client.js';
import AuthGate from './components/AuthGate.jsx';
import ConsentExchangeView from './components/ConsentExchangeView.jsx';
import FacilitiesView from './components/FacilitiesView.jsx';
import HealthRecordsView from './components/HealthRecordsView.jsx';
import OverviewView from './components/OverviewView.jsx';
import PatientsIdentityView from './components/PatientsIdentityView.jsx';
import ProfessionalsView from './components/ProfessionalsView.jsx';
import SettingsView from './components/SettingsView.jsx';
import { Icon } from './components/ui/Icon.jsx';
import { AlertBanner } from './components/ui/Primitives.jsx';

const NAV_GROUPS = [
  {
    label: 'Clinical Operations',
    items: [
      { id: 'overview', label: 'Overview', icon: 'overview' },
      { id: 'patients', label: 'Patients & Identity', icon: 'patients' },
      { id: 'records', label: 'Health Records', icon: 'records' },
      { id: 'consent', label: 'Consent & Access', icon: 'consent' }
    ]
  },
  {
    label: 'Clinic Network',
    items: [
      { id: 'professionals', label: 'Healthcare Professionals', icon: 'professionals' },
      { id: 'facilities', label: 'Healthcare Facilities', icon: 'facilities' }
    ]
  },
  {
    label: 'Administration',
    items: [{ id: 'settings', label: 'Settings', icon: 'settings' }]
  }
];

const PAGE_LABELS = {
  overview: 'Overview',
  patients: 'Patients & Identity',
  records: 'Health Records',
  consent: 'Consent & Access',
  professionals: 'Healthcare Professionals',
  facilities: 'Healthcare Facilities',
  settings: 'Settings'
};

const ROLE_LABELS = {
  admin: 'Administrator',
  clinician: 'Clinician',
  staff: 'Clinic Staff',
  operator: 'Clinic Staff'
};

export default function App({ api = defaultApi, fetcher = null }) {
  const effectiveApi = fetcher
    ? {
        ...defaultApi,
        loadFoundationStatus: fetcher,
        getOperatorMe: async () => ({ ok: false })
      }
    : api;

  const [section, setSection] = useState('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [foundationData, setFoundationData] = useState(null);
  const [operatorInfo, setOperatorInfo] = useState(null);
  const [activeSession, setActiveSession] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setErrorMessage('');
    try {
      const [foundationResult, opResult] = await Promise.all([
        effectiveApi.loadFoundationStatus(),
        effectiveApi.getOperatorMe ? effectiveApi.getOperatorMe() : Promise.resolve(null)
      ]);
      setFoundationData(foundationResult);
      if (opResult?.ok) {
        setOperatorInfo(opResult.body);
      } else {
        setOperatorInfo(null);
      }
    } catch {
      setErrorMessage('Unable to reach CHIP backend service.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleLogout() {
    await effectiveApi.logoutOperator?.();
    setSection('overview');
    setActiveSession(null);
    await refresh();
  }

  function handleNavigate(targetSection) {
    setSection(targetSection);
    setMobileMenuOpen(false);
  }

  if (loading) {
    return (
      <main className="auth-screen">
        <section className="auth-card" aria-busy="true">
          <div className="auth-header">
            <div className="brand-mark">
              <Icon name="brand" size={20} />
            </div>
            <h1>CHIP</h1>
            <p>Connecting to clinic workspace...</p>
          </div>
        </section>
      </main>
    );
  }

  if (operatorInfo?.authEnabled && !operatorInfo.authenticated) {
    return (
      <AuthGate
        api={effectiveApi}
        needsBootstrap={Boolean(operatorInfo.needsBootstrap)}
        onAuthenticated={refresh}
      />
    );
  }

  return (
    <div className="app-shell">
      {mobileMenuOpen ? (
        <div
          className="sidebar-overlay open"
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
        />
      ) : null}

      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`} aria-label="Primary navigation">
        <div className="sidebar-brand">
          <div className="brand-lockup">
            <div className="brand-mark">
              <Icon name="brand" size={20} />
            </div>
            <div>
              <div className="brand-title">CHIP</div>
              <div className="brand-subtitle">Child Health Platform</div>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-close-btn"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              <div className="nav-list">
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`nav-item ${section === item.id ? 'active' : ''}`}
                    aria-current={section === item.id ? 'page' : undefined}
                    onClick={() => handleNavigate(item.id)}
                  >
                    <Icon name={item.icon} size={18} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div>Child Health Infrastructure Platform</div>
          <div style={{ marginTop: '0.2rem', opacity: 0.78 }}>Paediatric Care Workspace</div>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Icon name="menu" size={20} />
            </button>
            <span className="topbar-breadcrumb">{PAGE_LABELS[section] || 'CHIP'}</span>
          </div>

          <div className="topbar-right">
            {operatorInfo?.authenticated && operatorInfo.operator ? (
              <>
                <div className="operator-pill">
                  <span className="operator-role">
                    {ROLE_LABELS[operatorInfo.operator.role] || 'Clinic Staff'}
                  </span>
                </div>
                <button type="button" className="btn btn-subtle btn-sm" onClick={handleLogout}>
                  <Icon name="logout" size={15} />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-subtle btn-sm" onClick={refresh}>
                <Icon name="refresh" size={15} />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </header>

        <main className="page-content">
          {errorMessage ? (
            <div style={{ marginBottom: '1rem' }}>
              <AlertBanner tone="danger">{errorMessage}</AlertBanner>
            </div>
          ) : null}

          {section === 'overview' ? (
            <OverviewView api={effectiveApi} onNavigate={handleNavigate} />
          ) : null}
          {section === 'patients' ? (
            <PatientsIdentityView
              api={effectiveApi}
              activeSession={activeSession}
              onGuardianSession={setActiveSession}
            />
          ) : null}
          {section === 'records' ? (
            <HealthRecordsView api={effectiveApi} onNavigate={handleNavigate} />
          ) : null}
          {section === 'consent' ? (
            <ConsentExchangeView api={effectiveApi} />
          ) : null}
          {section === 'professionals' ? (
            <ProfessionalsView api={effectiveApi} />
          ) : null}
          {section === 'facilities' ? (
            <FacilitiesView api={effectiveApi} />
          ) : null}
          {section === 'settings' ? (
            <SettingsView
              api={effectiveApi}
              operatorInfo={operatorInfo}
              onLogout={handleLogout}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
