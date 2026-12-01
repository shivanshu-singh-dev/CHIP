import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from './App.jsx';

afterEach(() => {
  cleanup();
});

function createMockApi(overrides = {}) {
  return {
    getOperatorMe: async () => ({
      ok: true,
      status: 200,
      body: {
        authEnabled: true,
        authenticated: true,
        needsBootstrap: false,
        operator: { id: 'op-1', username: 'dr_sharma', role: 'admin' }
      }
    }),
    registerOperator: async () => ({ ok: true, status: 201, body: {} }),
    loginOperator: async () => ({ ok: true, status: 200, body: {} }),
    logoutOperator: async () => ({ ok: true, status: 200, body: {} }),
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
    getM2Children: async () => ({
      ok: true,
      status: 200,
      body: {
        children: [
          {
            id: 'child-1',
            chip_patient_code: 'CHIP-CH-001',
            full_name: 'Aarav Rao',
            date_of_birth: '2022-05-14',
            gender: 'M',
            guardian_name: 'Meera Rao',
            guardian_abha_address: 'meera.rao@sbx'
          }
        ]
      }
    }),
    getM2CareContexts: async () => ({
      ok: true,
      status: 200,
      body: {
        careContexts: [
          {
            id: 'cc-1',
            child_id: 'child-1',
            reference_number: 'CC-IMM-001',
            display: 'BCG Childhood Immunisation',
            hi_type: 'ImmunizationRecord',
            link_status: 'unlinked',
            child_name: 'Aarav Rao'
          }
        ]
      }
    }),
    getM2Records: async () => ({
      ok: true,
      status: 200,
      body: {
        records: [
          {
            id: 'rec-1',
            care_context_id: 'cc-1',
            child_id: 'child-1',
            hi_type: 'ImmunizationRecord',
            title: 'BCG Childhood Immunisation',
            practitioner_name: 'Dr. Ananya Sharma',
            care_context_reference: 'CC-IMM-001',
            link_status: 'unlinked',
            fhir_valid: true,
            bundle_sha256: 'abc1234567890def',
            child_name: 'Aarav Rao'
          }
        ]
      }
    }),
    getM2RecordById: async () => ({
      ok: true,
      status: 200,
      body: {
        record: {
          id: 'rec-1',
          hi_type: 'ImmunizationRecord',
          title: 'BCG Childhood Immunisation',
          child_name: 'Aarav Rao',
          care_context_reference: 'CC-IMM-001',
          practitioner_name: 'Dr. Ananya Sharma',
          fhir_valid: true,
          bundle_sha256: 'abc1234567890def',
          fhir_profile: 'https://nrces.in/ndhm/fhir/r4/StructureDefinition/ImmunizationRecord',
          clinical_data: { vaccineName: 'BCG Vaccine', doseNumber: 1 },
          fhir_bundle: { resourceType: 'Bundle', type: 'document', entry: [] }
        }
      }
    }),
    getM2Dashboard: async () => ({
      ok: true,
      status: 200,
      body: {
        readiness: {
          hipId: null,
          hipConfigured: false,
          bridgeCallbackUrl: 'https://example.invalid/callback',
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
        consentRequests: [
          {
            id: 'cr-1',
            patient_abha_address: 'aarav.rao@sbx',
            purpose_code: 'CAREMGT',
            hi_types: ['ImmunizationRecord'],
            consent_status: 'REQUESTED',
            tx_status: 'accepted_waiting',
            consent_request_id: null
          }
        ],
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
    runM3RetentionCleanup: async () => ({
      ok: true,
      status: 200,
      body: { erasedRecordsCount: 1, erasedKeysCount: 1, expiredArtefactsCount: 0 }
    }),
    ...overrides
  };
}

describe('CHIP Clinical Platform UI', () => {
  test('renders clean clinical overview without internal developer or milestone jargon', async () => {
    render(<App api={createMockApi()} />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Clinical Care Overview' })).toBeInTheDocument();
    });

    expect(screen.getByText('Registered Children')).toBeInTheDocument();
    expect(screen.getByText('Clinical Health Records')).toBeInTheDocument();
    expect(screen.getByText('Record Access Consents')).toBeInTheDocument();
    expect(screen.getByText('Clinical Directory')).toBeInTheDocument();
    expect(await screen.findByText('BCG Childhood Immunisation')).toBeInTheDocument();
    expect(screen.getByText('Awaiting Patient Response')).toBeInTheDocument();

    const pageText = document.body.textContent;
    expect(pageText).not.toMatch(/\b(M1|M2|M3|M4|HIP|HIU|HPR|HFR|NHPR|Sandbox Prototype)\b/);
    expect(pageText).not.toContain('guardian_fallback');
    expect(pageText).not.toContain('Pending WombTo18');
    expect(pageText).not.toContain('OpenAPI');
    expect(pageText).not.toContain('PostgreSQL');
  });

  test('renders AuthGate for first-time administrator bootstrap and enters operational workspace after setup', async () => {
    let authenticated = false;
    const registerSpy = vi.fn(async () => ({ ok: true, status: 201, body: {} }));
    const loginSpy = vi.fn(async () => {
      authenticated = true;
      return { ok: true, status: 200, body: {} };
    });

    const mockApi = createMockApi({
      getOperatorMe: async () => ({
        ok: true,
        status: 200,
        body: {
          authEnabled: true,
          authenticated,
          needsBootstrap: !authenticated,
          operator: authenticated ? { id: 'op-1', username: 'clinic_admin', role: 'admin' } : null
        }
      }),
      registerOperator: registerSpy,
      loginOperator: loginSpy
    });

    render(<App api={mockApi} />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'First-Time Administrator Setup' })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/^Administrator Username/i), { target: { value: 'clinic_admin' } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: 'StrongPass123!' } });
    fireEvent.change(screen.getByLabelText(/^Confirm Password/i), { target: { value: 'StrongPass123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Administrator & Continue' }));

    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith({ username: 'clinic_admin', password: 'StrongPass123!' });
      expect(loginSpy).toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: 'Clinical Care Overview' })).toBeInTheDocument();
    });
  });

  test('navigates across Patients, Health Records (FHIR behind Technical View modal), Consent & Access, Professionals, Facilities, and Settings Diagnostics', async () => {
    render(<App api={createMockApi()} />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Clinical Care Overview' })).toBeInTheDocument();
    });

    const nav = within(screen.getByLabelText('Primary navigation'));

    // Patients & Identity + ABHA Consent Enforcement
    fireEvent.click(nav.getByRole('button', { name: 'Patients & Identity' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Patients & Identity' })).toBeInTheDocument();
    });
    expect(screen.getByText('Aarav Rao')).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('tablist')).getByRole('button', { name: /Register ABHA Identity/i }));
    await waitFor(() => {
      expect(screen.getByText('Sample verbatim terms')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send Aadhaar OTP' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Please confirm the parent or guardian agrees to the ABHA identity terms before continuing.'
    );

    // Health Records + Technical View Modal
    fireEvent.click(nav.getByRole('button', { name: 'Health Records' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Health Records' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'View Record' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    expect(screen.getByText('BCG Vaccine')).toBeInTheDocument();
    expect(screen.queryByText(/"resourceType": "Bundle"/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Technical View (FHIR Data)' }));
    expect(screen.getByText(/"resourceType": "Bundle"/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    // Consent & Access
    fireEvent.click(nav.getByRole('button', { name: 'Consent & Access' }));
    await waitFor(() => {
      expect(screen.getByText(/personal ABHA \/ PHR app/i)).toBeInTheDocument();
    });
    expect(screen.getByText('aarav.rao@sbx')).toBeInTheDocument();

    // Healthcare Professionals
    fireEvent.click(nav.getByRole('button', { name: 'Healthcare Professionals' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Healthcare Professionals' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Register & Assign Clinic/i }));
    expect(screen.getByText('Local Facility Assignment')).toBeInTheDocument();

    // Healthcare Facilities
    fireEvent.click(nav.getByRole('button', { name: 'Healthcare Facilities' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Healthcare Facilities' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Register New Facility/i }));
    expect(screen.getByText('4-Step Facility Registration Wizard')).toBeInTheDocument();

    // Settings -> Integration Diagnostics preserves system & OpenAPI inspection inside Settings
    fireEvent.click(nav.getByRole('button', { name: 'Settings' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Settings & Administration' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Integration Diagnostics' }));
    await waitFor(() => {
      expect(screen.getByText('Healthy')).toBeInTheDocument();
    });
    expect(screen.getByText('Connected (chip)')).toBeInTheDocument();
    expect(screen.getByText('guardian_fallback')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'OpenAPI Specification' })).toHaveAttribute('href', '/api-docs');
  });

  test('renders clear failure alert when backend is unreachable', async () => {
    const failingFetcher = async () => {
      throw new Error('Network down');
    };

    render(<App fetcher={failingFetcher} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to reach CHIP backend service.');
    });
  });
});
