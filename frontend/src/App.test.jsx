import { describe, expect, test, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from './App.jsx';

afterEach(() => {
  cleanup();
});

describe('CHIP Phase 1 Foundation Console', () => {
  test('renders connected backend, PostgreSQL status, and M1 guardrails', async () => {
    const mockFetcher = async () => ({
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
    });

    render(<App fetcher={mockFetcher} />);

    await waitFor(() => {
      expect(screen.getByText('Healthy')).toBeInTheDocument();
    });
    expect(screen.getByText('Connected (chip)')).toBeInTheDocument();
    expect(screen.getByText('guardian_fallback')).toBeInTheDocument();
    expect(screen.getByText('Disabled (Pending NHA Approval)')).toBeInTheDocument();
    expect(screen.getByText('Pending WombTo18')).toBeInTheDocument();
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
