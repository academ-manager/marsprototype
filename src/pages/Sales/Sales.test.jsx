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
import CallRules from './CallRules';
import CallCases from '../Owner/CallCases';
import DEFAULT_RULES from '../../../server/data/callRules.json';

const LEAD = { id: 'l1', fullName: 'Test Client', phone: '+998900000001', source: 'marketing', course: 'Frontend', status: 'contact', operator: { id: 'op', name: 'Op' }, attempts: 1, updatedAt: '2026-12-24T10:00:00Z' };
const REPORT = {
  days: 1, total: 20, funnel: { new: 2, assigned: 4, not_reached: 3, contact: 4, sold: 5, not_sold: 1, winback: 1 },
  conversion: { reached: 50, sold: 25, soldOfReached: 50 }, operators: [{ id: 'op', name: 'Op', leads: 10, sold: 5, notSold: 1, notReached: 2, calls: 6, handedIn: 5, late: 1, score: 4.2 }],
  lostReasons: [{ reason: 'expensive', count: 1 }], mistakes: [{ code: 'priceWithoutTime', count: 2 }], calls: { total: 6, handedIn: 5 }, fines: { count: 1, sum: 50000 },
};
const ANSWERS = {
  '/api/sales/leads': { leads: [LEAD] },
  '/api/sales/settings': { settings: { operatorChannel: 'left', retryLimit: 1, handInHours: 48, branches: ['Chilonzor', 'Yunusobod'] } },
  '/api/sales/team': { accounts: [] },
  '/api/sales/report?days=1': { report: REPORT },
  '/api/sales/calls': { calls: [{
    id: 'c1', leadId: 'l1', leadName: 'Test Client', operator: { id: 'op', name: 'Op' }, calledAt: '2026-12-24T10:00:00Z', dueAt: '2026-12-26T10:00:00Z', handedInAt: '2026-12-24T11:00:00Z',
    audioStatus: 'done', reply: null, lateReported: false,
    review: {
      scores: { politeness: 5, sales: 3, product: 2 }, average: 3.3, mistakes: [{ skill: 'sales', code: 'noNeed' }, { skill: 'product', code: 'falsePromise' }], reliable: true, speakersKnown: true,
      advice: [{ code: 'noNeed', phrase: { uz: 'Necha yoshda?', ru: 'Сколько лет?' } }], followUp: { done: ['noGreeting'], again: [] },
      forbidden: [{ category: 'falsePromise', action: 'fine', say: { uz: 'Natija mehnatga bog\'liq', ru: 'Зависит от занятий' }, items: [{ word: 'kafolat', at: 68 }] }],
    },
  }] },
  '/api/sales/rules': { version: 3, rules: DEFAULT_RULES, approvedAt: null, approvedBy: null },
  '/api/sales/violations?state=open': { rules: { version: 3, approved: true }, violations: [{
    id: 'v1', callId: 'c1', operatorName: 'Op', category: 'falsePromise', word: 'kafolat', quote: 'biz kafolat beramiz', at: 68, speaker: 'unknown', confirmedTwice: false,
    status: 'disputed', dispute: 'men demadim', comment: null, decidedAt: null, calledAt: '2026-12-24T10:00:00Z', handedInAt: '2026-12-24T11:00:00Z', hasRecording: true, amount: 70000,
  }] },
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

  it('the review is dry: the word, the second, what to say; the operator can disagree with a reason', async () => {
    await i18n.changeLanguage('ru');
    open('CallOperator', <Calls />);
    expect(await screen.findByText(/1:08 «kafolat»/)).toBeTruthy();
    expect(screen.getByText(/Зависит от занятий/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Не согласен' }));
    const send = screen.getByRole('button', { name: 'Отправить аудитору' });
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Почему не согласны'), { target: { value: 'я так не говорил' } });
    fireEvent.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: '/api/sales/calls/c1/reply', body: { agree: false, comment: 'я так не говорил' } });
  });

  it('the auditor sees the doubts and decides; the CEO only reads', async () => {
    await i18n.changeLanguage('ru');
    open('Auditor', <CallCases />);
    expect(await screen.findByText(/Кто сказал, неизвестно/)).toBeTruthy();
    expect(screen.getByText(/men demadim/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Отклонить' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ confirm: false });
    cleanup();
    open('Owner', <CallCases />);
    expect(await screen.findByText(/men demadim/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Отклонить' })).toBeNull();
  });

  it('the Head of Sales edits the words, the auditor approves, an operator only reads', async () => {
    await i18n.changeLanguage('ru');
    open('HeadOfSales', <CallRules />);
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить и отправить аудитору' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.rules).toEqual(DEFAULT_RULES);
    cleanup();
    open('Auditor', <CallRules />);
    fireEvent.click(await screen.findByRole('button', { name: 'Утвердить список' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toEqual({ version: 3 });
    cleanup();
    open('CallOperator', <CallRules />);
    expect(await screen.findByText(/черновик, аудитор не утвердил/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Сохранить|Утвердить/ })).toBeNull();
  });
});
