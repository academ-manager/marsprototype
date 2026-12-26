// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Applications from './Applications';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key, i18n: { language: 'en' } }),
}));
vi.mock('react-redux', () => ({ useSelector: (selector) => selector({ auth: { user: { role: 'Admin' } } }) }));
vi.mock('../../lib/useFetch', () => ({
  useFetch: () => ({
    loading: false,
    data: { applications: [
      { id: '1', fullName: 'Candidate One', contact: 'one', position: 'teacher', status: 'new', createdAt: '2026-01-01T10:00:00Z' },
      { id: '2', fullName: 'Candidate Two', contact: 'two', position: 'teacher', status: 'interview', createdAt: '2026-01-02T10:00:00Z' },
    ] },
    reload: vi.fn(),
  }),
}));

afterEach(cleanup);

describe('HR applications', () => {
  it('shows the HR summary and filters candidates by status', () => {
    render(<Applications hr />);
    expect(screen.getByRole('heading', { name: 'hr.title' })).toBeTruthy();
    expect(screen.getByText('Candidate One')).toBeTruthy();
    const summary = screen.getByRole('region', { name: 'hr.summary' });
    fireEvent.click(within(summary).getByRole('button', { name: /applications.statuses.interview/ }));
    expect(screen.queryByText('Candidate One')).toBeNull();
    expect(screen.getByText('Candidate Two')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('applications.status'), { target: { value: '' } });
    expect(screen.getByText('Candidate One')).toBeTruthy();
  });
});
