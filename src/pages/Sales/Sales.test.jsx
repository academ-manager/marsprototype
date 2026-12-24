// @vitest-environment jsdom
// The pages of the sales department, drawn on a fake server (no database needed):
// every role sees its own menu, and an operator cannot save "sold" without the branch and the visit time.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import i18n from '../../i18n/i18n';
import authReducer from '../../features/auth/authSlice';
import { clearFetchCache } from '../../lib/useFetch';
import SalesLayout from '../../layouts/Sales/SalesLayout';
import Leads from './Leads';
import Overview from './Overview';
import Calls from './Calls';

const LEAD = { id: 'l1', fullName: 'Test Client', phone: '+998900000001', source: 'marketing', course: 'Frontend', status: 'contact', operator: { id: 'op', name: 'Op' }, attempts: 1, updatedAt: '2026-12-24T10:00:00Z' };
const REPORT = {
  days: 1, total: 20, funnel: { new: 2, assigned: 4, not_reached: 3, contact: 4, sold: 5, not_sold: 1, winback: 1 },
  conversion: { reached: 50, sold: 25, soldOfReached: 50 }, operators: [{ id: 'op', name: 'Op', leads: 10, sold: 5, notSold: 1, notReached: 2, calls: 6, handedIn: 5, late: 1, score: 4.2 }],
  lostReasons: [{ reason: 'expensive', count: 1 }], mistakes: [{ code: 'priceWithoutTime', count: 2 }], calls: { total: 6, handedIn: 5 }, fines: { count: 1, sum: 50000 },
};
const ANSWERS = {
  '/api/sales/leads': { leads: [LEAD] },
  '/api/sales/settings': { settings: { fineAmount: 50000, retryLimit: 1, handInHours: 48, branches: ['Chilonzor', 'Yunusobod'] } },
  '/api/sales/team': { accounts: [] },
  '/api/sales/report?days=1': { report: REPORT },
  '/api/sales/calls': { calls: [] },
  '/api/sales/leads/l1/events': { events: [] },
  '/api/notifications': { notifications: [], unreadCount: 0 },
};

const sent = [];
const open = (role, page, path = '/sales') => {
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (options.method && options.method !== 'GET') sent.push({ url, body: JSON.parse(options.body ?? '{}') });
    const data = ANSWERS[String(url)] ?? {};
    return { ok: true, status: 200, json: async () => data };
  }));
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: { auth: { user: { id: 'op', role, fullName: 'Test', username: 'test' }, isAuthenticated: true, loading: false, error: null, sessionChecked: true } },
  });
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/sales" element={<SalesLayout />}><Route index element={page} /></Route></Routes>
      </MemoryRouter>
    </Provider>,
  );
};

describe('sales department pages', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); clearFetchCache(); sent.length = 0; });

  it('the Head of Sales has the team and the settings in the menu; an operator does not', async () => {
    await i18n.changeLanguage('ru');
    open('HeadOfSales', <Overview />);
    expect((await screen.findAllByRole('link', { name: 'Команда' })).length).toBeGreaterThan(0);
    expect(screen.getByText('Отправить отчёт CEO')).toBeTruthy();
    expect(await screen.findByText('Назвал цену без времени курса (полуправда)')).toBeTruthy();
    cleanup();
    open('CallOperator', <Leads />);
    expect(await screen.findByText('Мои лиды')).toBeTruthy();
    expect(screen.queryAllByRole('link', { name: 'Команда' })).toHaveLength(0);
  });

  it('an operator cannot save "sold" without the branch and the visit time', async () => {
    await i18n.changeLanguage('ru');
    open('CallOperator', <Leads />);
    fireEvent.click(await screen.findByText('Test Client'));
    const row = (await screen.findByText('Test Client')).closest('tr').nextElementSibling;
    fireEvent.click(within(row).getByRole('button', { name: 'Продано' }));
    const save = within(row).getByRole('button', { name: 'Сохранить' });
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Когда придёт *'), { target: { value: '2027-01-10T11:00' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].url).toBe('/api/sales/leads/l1/status');
    expect(sent[0].body).toMatchObject({ status: 'sold', branch: 'Chilonzor' });
  });

  it('the calls page lets anyone try the call agent', async () => {
    await i18n.changeLanguage('uz');
    open('HeadOfCall', <Calls />);
    expect(await screen.findByText('Matnni call-agentda tekshirish')).toBeTruthy();
  });
});
