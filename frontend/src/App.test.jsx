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
        operator: { id: 'op-1', username: 'secret_login_id', role: 'admin' }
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
          identityStrategy: 'parent_managed_child_primary',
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
            id: 'child-uuid-hidden',
            chip_patient_code: 'CHIP-CH-999',
            full_name: 'Aarav Rao',
            date_of_birth: '2022-05-14',
            gender: 'M',
            guardian_name: 'Meera Rao',
            guardian_relationship: 'mother',
            guardian_abha_address: 'meera.secret@sbx',
            child_abha_number: '12-3456-7890-9999'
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
            child_id: 'child-uuid-hidden',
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
            child_id: 'child-uuid-hidden',
            hi_type: 'ImmunizationRecord',
            title: 'BCG Childhood Immunisation',
            practitioner_name: 'Dr. Ananya Sharma',
            recorded_at: '2026-04-02T10:00:00Z',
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
          recorded_at: '2026-04-02T10:00:00Z',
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
        readiness: {},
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
        readiness: {},
        consentRequests: [
          {
            id: 'cr-1',
            child_name: 'Aarav Rao',
            patient_abha_address: 'aarav.hidden@sbx',
            purpose_code: 'CAREMGT',
            hi_types: ['ImmunizationRecord'],
            date_from: '2026-01-01T00:00:00Z',
            date_to: '2026-04-01T00:00:00Z',
            request_expiry: '2026-05-01T00:00:00Z',
            created_at: '2026-04-01T09:00:00Z',
            consent_status: 'REQUESTED',
            tx_status: 'accepted_waiting'
          }
        ],
        artefacts: [
          {
            id: 'art-row-1',
            artefact_id: 'SECRET-ARTEFACT-UUID-999',
            child_name: 'Aarav Rao',
            status: 'GRANTED',
            hi_types: ['ImmunizationRecord'],
            data_erase_at: '2026-06-01T00:00:00Z'
          }
        ],
        dataRequests: [],
        receivedRecords: [
          {
            id: 'rx-1',
            child_name: 'Aarav Rao',
            care_context_reference: 'CC-EXT-888',
            hi_type: 'OPConsultRecord',
            fhir_valid: true,
            checksum_verified: true,
            received_at: '2026-04-03T12:00:00Z',
            erased_at: null
          }
        ]
      }
    }),
    getM3ReceivedRecordById: async () => ({
      ok: true,
      status: 200,
      body: {
        record: {
          id: 'rx-1',
          child_name: 'Aarav Rao',
          care_context_reference: 'CC-EXT-888',
          hi_type: 'OPConsultRecord',
          fhir_valid: true,
          checksum_verified: true,
          received_at: '2026-04-03T12:00:00Z',
          fhir_bundle: {
            resourceType: 'Bundle',
            type: 'document',
            entry: [
              { resource: { resourceType: 'Composition', title: 'Paediatric Follow-up Consultation' } },
              { resource: { resourceType: 'MedicationRequest', medicationCodeableConcept: { text: 'Vitamin D3 Drops' } } }
            ]
          }
        }
      }
    }),
    getM4Dashboard: async () => ({
      ok: true,
      status: 200,
      body: {
        readiness: {},
        authSessions: [],
        professionals: [
          {
            id: 'prof-1',
            full_name: 'Dr. Kavita Iyer',
            category_code: '1',
            system_of_medicine: 'Modern Medicine',
            council_code: 'National Medical Commission',
            hpr_id_number: '99123456789012',
            hpr_id: 'dr.kavita@hpr.abdm',
            registration_status: 'submitted'
          }
        ],
        facilities: [
          {
            id: 'fac-1',
            facility_name: 'Lotus Child Care Clinic',
            facility_id: 'IN0610099999',
            tracking_id: 'TRK-HIDDEN-777',
            ownership_code: 'P',
            address_line1: '14 MG Road',
            pincode: '560001',
            status: 'submitted'
          }
        ],
        profFacilityLinks: [],
        bridgeLinks: []
      }
    }),
    ...overrides
  };
}

function assertNoIdsOrTechDetailsLeak(text) {
  expect(text).not.toMatch(/\b(M1|M2|M3|M4|HIP|HIU|HPR|HFR|NHPR|Sandbox Prototype|FHIR|OpenAPI|PostgreSQL)\b/);
  expect(text).not.toContain('CHIP-CH-999');
  expect(text).not.toContain('12-3456-7890-9999');
  expect(text).not.toContain('meera.secret@sbx');
  expect(text).not.toContain('aarav.hidden@sbx');
  expect(text).not.toContain('CC-IMM-001');
  expect(text).not.toContain('CC-EXT-888');
  expect(text).not.toContain('secret_login_id');
  expect(text).not.toContain('SECRET-ARTEFACT-UUID-999');
  expect(text).not.toContain('99123456789012');
  expect(text).not.toContain('dr.kavita@hpr.abdm');
  expect(text).not.toContain('IN0610099999');
  expect(text).not.toContain('TRK-HIDDEN-777');
  expect(text).not.toContain('abc1234567890def');
  expect(text).not.toContain('guardian_fallback');
}

describe('CHIP Clinical Platform UI', () => {
  test('renders clean clinical overview without login IDs, patient IDs, or developer jargon', async () => {
    render(<App api={createMockApi()} />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Clinical Care Overview' })).toBeInTheDocument();
    });

    expect(screen.getByText('Registered Children')).toBeInTheDocument();
    expect(screen.getByText('Clinical Health Records')).toBeInTheDocument();
    expect(screen.getByText('Record Access Consents')).toBeInTheDocument();
    expect(screen.getByText('Clinical Directory')).toBeInTheDocument();
    expect(await screen.findByText('BCG Childhood Immunisation')).toBeInTheDocument();
    expect(screen.getByText('Awaiting approval')).toBeInTheDocument();

    assertNoIdsOrTechDetailsLeak(document.body.textContent);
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

  test('navigates across all 7 sections enforcing zero-ID, zero-password, and zero-technical-detail rules', async () => {
    render(<App api={createMockApi()} />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Clinical Care Overview' })).toBeInTheDocument();
    });

    const nav = within(screen.getByLabelText('Primary navigation'));

    // 1. Patients & Identity (search + details modal without IDs)
    fireEvent.click(nav.getByRole('button', { name: 'Patients & Identity' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Patients & Identity' })).toBeInTheDocument();
    });
    expect(screen.getByText('Aarav Rao')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View Details' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('ABHA Linkage StatusChild ABHA Linked');
    expect(screen.getByRole('dialog')).toHaveTextContent('BCG Childhood Immunisation');
    assertNoIdsOrTechDetailsLeak(document.body.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    fireEvent.click(within(screen.getByRole('tablist')).getByRole('button', { name: /Create Parent ABHA/i }));
    await waitFor(() => {
      expect(screen.getByText('Sample verbatim terms')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send Aadhaar OTP' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Please confirm the parent or guardian agrees to the ABHA identity terms before continuing.'
    );

    // 2. Health Records (clean clinical view, NO Technical View / FHIR JSON)
    fireEvent.click(nav.getByRole('button', { name: 'Health Records' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Health Records' })).toBeInTheDocument();
    });
    assertNoIdsOrTechDetailsLeak(document.body.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'View Record' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    expect(screen.getByText('BCG Vaccine')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Technical View/i })).not.toBeInTheDocument();
    assertNoIdsOrTechDetailsLeak(document.body.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    // 3. Consent & Access (clean dates & clinical entries, zero IDs)
    fireEvent.click(nav.getByRole('button', { name: 'Consent & Access' }));
    await waitFor(() => {
      expect(screen.getByText('Submitted Consent Requests')).toBeInTheDocument();
    });
    assertNoIdsOrTechDetailsLeak(document.body.textContent);
    fireEvent.click(within(screen.getByRole('tablist')).getByRole('button', { name: /Consent Authorisations/i }));
    expect(screen.getByText('Aarav Rao')).toBeInTheDocument();
    assertNoIdsOrTechDetailsLeak(document.body.textContent);

    fireEvent.click(within(screen.getByRole('tablist')).getByRole('button', { name: /Received Records/i }));
    fireEvent.click(screen.getByRole('button', { name: 'View Record' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveTextContent('Vitamin D3 Drops');
    });
    expect(screen.queryByRole('button', { name: /Technical View/i })).not.toBeInTheDocument();
    assertNoIdsOrTechDetailsLeak(document.body.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    // 4. Healthcare Professionals (clean directory, zero HPIDs)
    fireEvent.click(nav.getByRole('button', { name: 'Healthcare Professionals' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Healthcare Professionals' })).toBeInTheDocument();
    });
    expect(screen.getByText('Dr. Kavita Iyer')).toBeInTheDocument();
    assertNoIdsOrTechDetailsLeak(document.body.textContent);

    // 5. Healthcare Facilities (clean directory + profile view, zero HFR/Tracking IDs)
    fireEvent.click(nav.getByRole('button', { name: 'Healthcare Facilities' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Healthcare Facilities' })).toBeInTheDocument();
    });
    expect(screen.getByText('Lotus Child Care Clinic')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View Profile' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Private Clinic');
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    assertNoIdsOrTechDetailsLeak(document.body.textContent);

    // 6. Settings (ordinary Account, Organisation & Preferences, Team Access only; zero Diagnostics/OpenAPI)
    fireEvent.click(nav.getByRole('button', { name: 'Settings' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Integration Diagnostics' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Exchange & Retention/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /OpenAPI/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Organisation & Preferences' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Team Access' })).toBeInTheDocument();
    assertNoIdsOrTechDetailsLeak(document.body.textContent);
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

  test('supports parent mobile sign-in without Aadhaar and independent child registration without leaking IDs', async () => {
    const api = createMockApi({
      requestAccountLoginOtp: vi.fn(async () => ({
        ok: true,
        status: 200,
        body: {
          challengeId: 'ch-1',
          mobileMasked: '******4321',
          expiresInSeconds: 300,
          message: 'Login verification code sent to ******4321.'
        }
      })),
      verifyAccountLoginOtp: vi.fn(async () => ({
        ok: true,
        status: 200,
        body: {
          accountSessionId: 'acc-1',
          guardian: {
            id: 'g-1',
            fullName: 'Meera Rao',
            mobileMasked: '******4321',
            mobileVerified: true,
            abhaLinked: false
          },
          children: []
        }
      })),
      getGuardianSummary: vi.fn(async () => ({
        ok: true,
        status: 200,
        body: {
          guardian: {
            id: 'g-1',
            fullName: 'Meera Rao',
            mobileMasked: '******4321',
            mobileVerified: true,
            abhaLinked: false
          },
          children: []
        }
      })),
      registerChildForGuardian: vi.fn(async () => ({
        ok: true,
        status: 201,
        body: {
          created: true,
          child: {
            id: 'c-new',
            fullName: 'Riya Rao',
            dateOfBirth: '2024-02-10',
            gender: 'F',
            relationship: 'mother',
            abhaStatus: 'not_linked',
            abhaVerified: false
          }
        }
      }))
    });

    render(<App api={api} />);
    await waitFor(() => expect(screen.getByLabelText('Primary navigation')).toBeInTheDocument());

    fireEvent.click(within(screen.getByLabelText('Primary navigation')).getByRole('button', { name: 'Patients & Identity' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Patients & Identity' })).toBeInTheDocument());

    fireEvent.click(within(screen.getByRole('tablist')).getByRole('button', { name: /Parent Sign In/i }));
    const mobileInput = screen.getByPlaceholderText('10-digit mobile number');
    fireEvent.change(mobileInput, { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Verification Code' }));

    await waitFor(() => expect(screen.getByPlaceholderText('Enter 6-digit OTP')).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText('Enter 6-digit OTP'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Verification Code' }));

    await waitFor(() => expect(screen.getByRole('heading', { name: /Parent Account & Dependent Child Patients/i })).toBeInTheDocument());
    expect(screen.getByText('Not Linked Yet')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Full legal name'), { target: { value: 'Riya Rao' } });
    const dobInput = document.querySelector('input[type="date"]');
    fireEvent.change(dobInput, { target: { value: '2024-02-10' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Child to Parent Account/i }));

    await waitFor(() => expect(screen.getByText('Riya Rao')).toBeInTheDocument());
    expect(screen.getByText('ABHA Not Linked')).toBeInTheDocument();
    assertNoIdsOrTechDetailsLeak(document.body.textContent);
  });
});
