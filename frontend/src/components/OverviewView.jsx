import { useEffect, useState } from 'react';
import { Icon } from './ui/Icon.jsx';
import { EmptyState, PageHeader, StatusBadge } from './ui/Primitives.jsx';

const RECORD_TYPE_LABELS = {
  ImmunizationRecord: 'Immunisation Record',
  WellnessRecord: 'Child Wellness Check',
  OPConsultRecord: 'Outpatient Consultation',
  DischargeSummary: 'Discharge Summary',
  DiagnosticReport: 'Diagnostic Report',
  HealthDocumentRecord: 'Clinical Document',
  Prescription: 'Prescription'
};

const PURPOSE_LABELS = {
  CAREMGT: 'Care Management',
  BTG: 'Emergency Access',
  PUBHLTH: 'Public Health',
  HPAYMT: 'Healthcare Billing',
  DSRCH: 'Disease Research'
};

function mapConsentBadge(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'GRANTED') return { tone: 'success', label: 'Approved' };
  if (s === 'DENIED') return { tone: 'danger', label: 'Declined' };
  if (s === 'REVOKED') return { tone: 'danger', label: 'Declined' };
  if (s === 'EXPIRED') return { tone: 'neutral', label: 'Expired' };
  return { tone: 'warning', label: 'Awaiting approval' };
}

function mapLinkBadge(linkStatus) {
  if (linkStatus === 'linked') return { tone: 'success', label: 'Available' };
  if (linkStatus === 'pending') return { tone: 'warning', label: 'Awaiting approval' };
  return { tone: 'neutral', label: 'Available Locally' };
}

export default function OverviewView({ api, onNavigate }) {
  const [children, setChildren] = useState([]);
  const [careContexts, setCareContexts] = useState([]);
  const [records, setRecords] = useState([]);
  const [m3Data, setM3Data] = useState(null);
  const [m4Data, setM4Data] = useState(null);
  const [loading, setLoading] = useState(false);

  async function loadOverview() {
    setLoading(true);
    try {
      const [chRes, ccRes, recRes, m3Res, m4Res] = await Promise.all([
        api.getM2Children ? api.getM2Children() : Promise.resolve(null),
        api.getM2CareContexts ? api.getM2CareContexts() : Promise.resolve(null),
        api.getM2Records ? api.getM2Records() : Promise.resolve(null),
        api.getM3Dashboard ? api.getM3Dashboard() : Promise.resolve(null),
        api.getM4Dashboard ? api.getM4Dashboard() : Promise.resolve(null)
      ]);
      if (chRes?.ok) setChildren(chRes.body?.children || []);
      if (ccRes?.ok) setCareContexts(ccRes.body?.careContexts || []);
      if (recRes?.ok) setRecords(recRes.body?.records || []);
      if (m3Res?.ok) setM3Data(m3Res.body || null);
      if (m4Res?.ok) setM4Data(m4Res.body || null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOverview();
  }, []);

  const unlinkedCount = careContexts.filter((c) => c.link_status !== 'linked').length;
  const consentRequests = m3Data?.consentRequests || [];
  const artefacts = m3Data?.artefacts || [];
  const grantedConsents = artefacts.filter((a) => a.status === 'GRANTED').length;
  const pendingConsents = consentRequests.filter((c) => c.consent_status === 'REQUESTED').length;
  const professionalsCount = m4Data?.professionals?.length || 0;
  const facilitiesCount = m4Data?.facilities?.length || 0;

  return (
    <div className="stack">
      <PageHeader
        title="Clinical Care Overview"
        description="Track registered child patients, clinical records, shared record approvals, and clinic network activity."
        actions={
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={loadOverview} disabled={loading}>
              <Icon name="refresh" size={15} />
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => onNavigate?.('patients')}>
              <Icon name="patients" size={15} />
              <span>Patients &amp; Identity</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onNavigate?.('records')}>
              <Icon name="plus" size={15} />
              <span>Add Clinical Record</span>
            </button>
          </div>
        }
      />

      <div className="grid-metrics">
        <article className="metric-card">
          <div className="metric-top">
            <span>Registered Children</span>
            <span className="metric-icon">
              <Icon name="patients" size={17} />
            </span>
          </div>
          <div className="metric-value">{children.length}</div>
          <p className="metric-note">Independent clinical patient charts</p>
        </article>

        <article className="metric-card">
          <div className="metric-top">
            <span>Clinical Health Records</span>
            <span className="metric-icon teal">
              <Icon name="records" size={17} />
            </span>
          </div>
          <div className="metric-value">{records.length}</div>
          <p className="metric-note">
            {unlinkedCount > 0 ? `${unlinkedCount} episode(s) awaiting patient linkage` : 'All care episodes linked'}
          </p>
        </article>

        <article className="metric-card">
          <div className="metric-top">
            <span>Record Access Consents</span>
            <span className="metric-icon">
              <Icon name="consent" size={17} />
            </span>
          </div>
          <div className="metric-value">{grantedConsents}</div>
          <p className="metric-note">
            {pendingConsents > 0 ? `${pendingConsents} awaiting patient approval` : `${consentRequests.length} total requests`}
          </p>
        </article>

        <article className="metric-card">
          <div className="metric-top">
            <span>Clinical Directory</span>
            <span className="metric-icon teal">
              <Icon name="facilities" size={17} />
            </span>
          </div>
          <div className="metric-value">{professionalsCount + facilitiesCount}</div>
          <p className="metric-note">
            {professionalsCount} clinicians &middot; {facilitiesCount} facilities
          </p>
        </article>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Recent Health Records</h2>
              <p className="card-description">Latest immunisation, wellness, and outpatient entries documented at the clinic.</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate?.('records')}>
              Open Records
            </button>
          </div>

          {records.length === 0 ? (
            <EmptyState
              icon="records"
              title="No health records documented yet"
              description="Register a child under an authorised guardian first, then add an immunisation or clinical visit."
              action={
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate?.('records')}>
                  Document First Visit
                </button>
              }
            />
          ) : (
            <div className="entity-list">
              {records.slice(0, 5).map((r) => {
                const badge = mapLinkBadge(r.link_status);
                return (
                  <div key={r.id} className="entity-row">
                    <div>
                      <strong>{r.title}</strong>
                      <div className="muted" style={{ fontSize: '0.84rem' }}>
                        {r.child_name} &middot; {RECORD_TYPE_LABELS[r.hi_type] || r.hi_type}
                      </div>
                    </div>
                    <StatusBadge tone={badge.tone} label={badge.label} />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <h2>Consent &amp; Access Activity</h2>
              <p className="card-description">
                Patients or guardians review and approve record access requests directly from their personal health app.
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate?.('consent')}>
              Manage Access
            </button>
          </div>

          {consentRequests.length === 0 ? (
            <EmptyState
              icon="consent"
              title="No external record requests yet"
              description="When reviewing prior outside records for a child, initiate a patient consent request from Consent & Access."
              action={
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate?.('consent')}>
                  Request Outside Records
                </button>
              }
            />
          ) : (
            <div className="entity-list">
              {consentRequests.slice(0, 5).map((cr) => {
                const badge = mapConsentBadge(cr.consent_status);
                return (
                  <div key={cr.id} className="entity-row">
                    <div>
                      <strong>{cr.child_name || 'External Patient Record Request'}</strong>
                      <div className="muted" style={{ fontSize: '0.84rem' }}>
                        {PURPOSE_LABELS[cr.purpose_code] || cr.purpose_code} &middot;{' '}
                        {(cr.hi_types || []).map((t) => RECORD_TYPE_LABELS[t] || t).join(', ')}
                      </div>
                    </div>
                    <StatusBadge tone={badge.tone} label={badge.label} />
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
