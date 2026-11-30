import { describe, expect, test, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from './App.jsx';

afterEach(() => {
  cleanup();
});

function createMockApi(overrides = {}) {
  return {
    loadFoundationStatus: async () => ({
      health: { ok: true, status: 200, body: { status: 'ok' } },
      db: { ok: true, status: 200, body: { status: 'connected', database: 'chip' } },
      capabilities: {
        ok: true,
        status: 200,
        body: {
          identityStrategy: 'guardian_fallback',
          integratorClassification: 'unconfirmed',
          consentWordingsFinalized: false,
          childAbhaEnabled: false,
          sandboxCredentialsConfigured: false
        }
      }
    }),
    getEnrolmentConsent: async () => ({
      ok: true,
      status: 200,
      body: {
        consentCode: 'abha-enrollment',
        consentVersion: '1.4',
        facilityConsentFinalized: false,
        pendingNotice: 'WombTo18 classification unconfirmed.',
        termsAndConditions: 'Sample verbatim terms'
      }
    }),
    requestEnrolAadhaarOtp: async () => ({ ok: true, status: 200, body: {} }),
    resendEnrolAadhaarOtp: async () => ({ ok: true, status: 200, body: {} }),
    verifyEnrolAadhaarOtp: async () => ({ ok: true, status: 200, body: {} }),
    getAbhaAddressSuggestions: async () => ({ ok: true, status: 200, body: { abhaAddressList: [] } }),
    claimPreferredAbhaAddress: async () => ({ ok: true, status: 200, body: {} }),
    requestLoginOtp: async () => ({ ok: true, status: 200, body: {} }),
    verifyLoginOtp: async () => ({ ok: true, status: 200, body: {} }),
    selectMobileLoginAccount: async () => ({ ok: true, status: 200, body: {} }),
    resendLoginOtp: async () => ({ ok: true, status: 200, body: {} }),
    syncAbhaProfile: async () => ({ ok: true, status: 200, body: {} }),
    getGuardianSummary: async () => ({ ok: true, status: 200, body: { guardian: null, children: [] } }),
    registerChildForGuardian: async () => ({ ok: true, status: 201, body: {} }),
    getM2Children: async () => ({ ok: true, status: 200, body: { children: [] } }),
    getM2CareContexts: async () => ({ ok: true, status: 200, body: { careContexts: [] } }),
    getM2Records: async () => ({ ok: true, status: 200, body: { records: [] } }),
    getM2Dashboard: async () => ({
      ok: true,
      status: 200,
      body: {
        readiness: {
          hipId: null,
          hipConfigured: false,
          callbackConfigured: false,
          blockers: ['ABDM_HIP_ID is not configured.'],
          warnings: []
        },
        linkTokens: [],
        linkRequests: [],
        consents: [],
        dataRequests: []
      }
    }),
    getM3Dashboard: async () => ({
      ok: true,
      status: 200,
      body: {
        readiness: {
          hiuId: null,
          hiuConfigured: false,
          hiuDataPushUrl: 'http://localhost:4000/api/m3/data-push',
          blockers: ['ABDM_HIU_ID is not configured.'],
          warnings: []
        },
        consentRequests: [],
        artefacts: [],
        dataRequests: [],
        receivedRecords: []
      }
    }),
    getM4Dashboard: async () => ({
      ok: true,
      status: 200,
      body: {
        readiness: {
          nhprBaseUrl: 'https://apihspsbx.abdm.gov.in/v4/int',
          bridgeId: null,
          bridgeConfigured: false,
          credentialsConfigured: false,
          blockers: ['ABDM_CLIENT_ID / ABDM_CLIENT_SECRET are not configured.'],
          warnings: []
        },
        authSessions: [],
        professionals: [],
        facilities: [],
        profFacilityLinks: [],
        bridgeLinks: []
      }
    }),
    ...overrides
  };
}

describe('CHIP M1 Console', () => {
  test('renders connected backend, PostgreSQL status, and M1 guardrails', async () => {
    render(<App api={createMockApi()} />);

    await waitFor(() => {
      expect(screen.getByText('Healthy')).toBeInTheDocument();
    });
    expect(screen.getByText('Connected (chip)')).toBeInTheDocument();
    expect(screen.getByText('guardian_fallback')).toBeInTheDocument();
    expect(screen.getByText('Disabled (Pending NHA Approval)')).toBeInTheDocument();
    expect(screen.getByText('Pending WombTo18')).toBeInTheDocument();
  });

  test('enforces consent before Aadhaar OTP in EnrolPanel and switches to Login & Profile tabs', async () => {
    render(<App api={createMockApi()} />);

    await waitFor(() => {
      expect(screen.getByText('Sample verbatim terms')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Send Aadhaar OTP' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Please agree to the ABHA enrolment consent terms before proceeding.'
    );

    fireEvent.click(screen.getByRole('button', { name: '2. Login Guardian (Aadhaar / Mobile)' }));
    expect(screen.getByText('Parent / Guardian ABHA Login')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '3. Profile & Child Association' }));
    expect(screen.getByText(/Guardian ABHA is used strictly as the verified/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '4. Health Records & HIP (M2)' }));
    await waitFor(() => {
      expect(screen.getByText('M2 — HIP Readiness & Care Context Summary')).toBeInTheDocument();
    });
    expect(screen.getByText(/ABDM_HIP_ID is not configured/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '5. Consent & Health Exchange (M3)' }));
    await waitFor(() => {
      expect(screen.getByText(/M3 — HIU Readiness/)).toBeInTheDocument();
    });
    expect(screen.getByText(/ABDM_HIU_ID is not configured/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '6. HPR & HFR Registries (M4)' }));
    await waitFor(() => {
      expect(screen.getByText(/M4 — HPR & HFR Registry Readiness/)).toBeInTheDocument();
    });
    expect(screen.getByText(/ABDM_CLIENT_ID \/ ABDM_CLIENT_SECRET are not configured/)).toBeInTheDocument();
  });

  test('renders clear failure alert when backend is unreachable', async () => {
    const failingFetcher = async () => {
      throw new Error('Network down');
    };

    render(<App fetcher={failingFetcher} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to reach CHIP backend service.');
    });
    expect(screen.getByText('Connection Failed')).toBeInTheDocument();
  });
});
