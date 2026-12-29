import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Plus } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Modal from '../../components/Modal';
import { SkeletonText } from '../../components/Skeleton';
import { api, errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';
import BudgetTable from './BudgetTable';

const CATEGORIES = ['rent', 'salaries', 'advertising', 'utilities', 'materials', 'taxes', 'other'];
const ORDER = ['audit', 'decide', 'fill', 'pay', 'closed', 'rejected'];
const TONE = {
  audit: 'bg-brick-tint text-brick', decide: 'bg-ochre-tint text-ochre', fill: 'bg-ochre-tint text-ochre',
  pay: 'bg-sky-tint text-sky', closed: 'bg-moss-tint text-moss', rejected: 'bg-sunken text-ink-soft',
};
const blank = { category: 'materials', item: '', amount: '', reason: '', hasDocument: false };

// Purchase requests: the branch manager, the Financier or the Admin asks, the CEO decides, a person pays, the receipt is written down.
// The auditor only reads.
// The branch manager sees only their own requests and no budget: the server does not send the rest. Every button is checked again on the server.
const PurchaseRequests = () => {
  const { t, i18n } = useTranslation();
  const role = useSelector((state) => state.auth.user?.role);
  const isManager = role === 'BranchManager';
  const pays = role === 'Financier' || role === 'Admin';
  const asks = pays || isManager;
  const decides = role === 'Owner';
  const [dialog, setDialog] = useState(null); // { kind: 'edit' | 'approve' | 'reject' | 'pay' | 'limit', request, form }
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const list = useFetch('/api/purchases');
  const requests = [...(list.data?.requests ?? [])].sort((a, b) => ORDER.indexOf(a.step) - ORDER.indexOf(b.step));
  const money = (amount) => formatMoney(amount, i18n.language, t);

  const open = (kind, request = null) => setDialog({
    kind,
    request,
    form: kind === 'edit' && request
      ? { category: request.category, item: request.item, amount: request.amount, reason: request.reason ?? '', hasDocument: request.hasDocument }
      : { ...blank, note: '', receipt: '' },
  });
  const set = (field, value) => setDialog({ ...dialog, form: { ...dialog.form, [field]: value } });

  const save = async (event) => {
    event.preventDefault();
    const { kind, request, form } = dialog;
    const { category, item, reason, hasDocument } = form;
    const fields = { category, item, reason, hasDocument, amount: Number(form.amount) };
    const call = {
      edit: () => (request
        ? api(`/api/purchases/${request.id}`, { method: 'PATCH', body: { ...fields, version: request.version } })
        : api('/api/purchases', { method: 'POST', body: fields })),
      approve: () => api(`/api/purchases/${request.id}/decision`, { method: 'POST', body: { decision: 'approved', version: request.version } }),
      reject: () => api(`/api/purchases/${request.id}/decision`, { method: 'POST', body: { decision: 'rejected', note: form.note, version: request.version } }),
      limit: () => api('/api/purchases/free-limit', { method: 'PUT', body: { amount: Number(form.limit) } }),
      pay: () => api(`/api/purchases/${request.id}/payment`, { method: 'POST', body: { receipt: Number(form.receipt) } }),
    }[kind];
    setSaving(true);
    try {
      await call();
      toast.success(t(`purchaseRequests.done.${kind}`));
      setDialog(null);
      list.reload();
      setVersion((v) => v + 1);
    } catch (error) {
      toast.error(errorText(t, error));
      if (error.status === 409) list.reload(); // somebody was faster: show what is true now
    } finally {
      setSaving(false);
    }
  };

  const issueText = (issue) => t(`purchaseRequests.issues.${issue.kind}`, {
    amount: money(issue.amount ?? 0), date: issue.date ? formatDate(issue.date, i18n.language) : '',
  });
  const issues = (request) => request.issues.map((issue) => <li key={issue.kind}>{issueText(issue)}</li>);

  const small = '!px-3 !py-1.5 text-xs whitespace-nowrap';
  const actions = (request) => (
    <div className="flex justify-end gap-2">
      {decides && request.step === 'decide' && (
        <>
          <button className={`btn-primary ${small}`} onClick={() => open('approve', request)}>{t('purchaseRequests.approve')}</button>
          <button className={`btn-quiet ${small}`} onClick={() => open('reject', request)}>{t('purchaseRequests.reject')}</button>
        </>
      )}
      {decides && request.step === 'pay' && <button className={`btn-quiet ${small}`} onClick={() => open('reject', request)}>{t('purchaseRequests.withdraw')}</button>}
      {asks && request.status === 'new' && <button className={`btn-quiet ${small}`} onClick={() => open('edit', request)}>{t('common.edit')}</button>}
      {pays && request.step === 'pay' && <button className={`btn-primary ${small}`} onClick={() => open('pay', request)}>{t('purchaseRequests.pay')}</button>}
    </div>
  );

  const title = () => {
    if (dialog.kind === 'limit') return t('purchaseRequests.freeLimit');
    if (dialog.kind === 'edit') return t(dialog.request ? 'purchaseRequests.editTitle' : 'purchaseRequests.add');
    return `${t(`purchaseRequests.${dialog.kind}`)}: ${dialog.request.item}`;
  };

  return (
    <>
      <PageHeader
        title={t('purchaseRequests.title')}
        action={asks && <button className="btn-primary" onClick={() => open('edit')}><Plus size={17} /> {t('purchaseRequests.add')}</button>}
      >
        {t(isManager ? 'purchaseRequests.hintManager' : 'purchaseRequests.hint')}
      </PageHeader>

      {list.error && <p role="alert" className="mb-6 text-sm text-brick">{errorText(t, list.error)}</p>}
      {!list.error && (
        <div className="relative mb-4 overflow-x-auto rounded-xl border border-line bg-card">
          <table className="w-full min-w-[900px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-sunken/60 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                <th className="px-5 py-3">{t('purchaseRequests.item')}</th>
                <th className="px-5 py-3 text-right">{t('finance.amount')}</th>
                <th className="px-5 py-3">{t('purchaseRequests.check')}</th>
                <th className="px-5 py-3">{t('common.status')}</th>
                <th className="px-5 py-3"><span className="sr-only">{t('common.actions')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {list.loading && Array.from({ length: 5 }, (_, i) => (
                <tr key={i}>{Array.from({ length: 5 }, (_, j) => <td key={j} className="px-5 py-3.5"><SkeletonText width="80%" /></td>)}</tr>
              ))}
              {requests.map((request) => (
                <tr key={request.id} className="align-top hover:bg-sunken/40">
                  <td className="max-w-[280px] px-5 py-3.5">
                    <div className="break-words font-semibold text-ink">{request.item}</div>
                    <div className="text-xs text-ink-soft">
                      {[t(`expenses.categories.${request.category}`), formatDate(request.date, i18n.language), request.createdBy].filter(Boolean).join(' · ')}
                    </div>
                    {request.reason && <div className="mt-1 break-words text-xs text-ink-soft">{request.reason}</div>}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3.5 text-right font-semibold tabular-nums text-ink">{money(request.amount)}</td>
                  <td className="max-w-[260px] px-5 py-3.5 text-ink">
                    {request.issues.length > 0 && <ul className="space-y-1">{issues(request)}</ul>}
                    {!isManager && request.issues.length === 0 && request.step !== 'rejected' && <span className="text-ink-soft">{t('purchaseRequests.noIssues')}</span>}
                    {request.autoApproved && <p className="text-ink-soft">{t('purchaseRequests.autoApproved')}</p>}
                    {request.note && <p className="break-words text-ink-soft">{request.note}</p>}
                  </td>
                  <td className="px-5 py-3.5">
                    <span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${TONE[request.step]}`}>{t(`purchaseRequests.steps.${request.step}`)}</span>
                  </td>
                  <td className="px-5 py-3">{actions(request)}</td>
                </tr>
              ))}
              {!list.loading && requests.length === 0 && (
                <tr><td colSpan="5" className="px-5 py-14 text-center text-ink-soft">{t('purchaseRequests.empty')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {list.data && !isManager && (
        <p className="mb-10 flex flex-wrap items-center gap-3 text-sm text-ink-soft">
          {list.data.freeLimit > 0 ? t('purchaseRequests.freeLimitOn', { amount: money(list.data.freeLimit) }) : t('purchaseRequests.freeLimitOff')}
          {decides && <button className={`btn-quiet ${small}`} onClick={() => setDialog({ kind: 'limit', form: { limit: list.data.freeLimit } })}>{t('common.edit')}</button>}
        </p>
      )}

      {!isManager && <BudgetTable canEdit={decides} version={version} onSaved={list.reload} />}

      {dialog && (
        <Modal title={title()} onClose={() => setDialog(null)}>
          <form onSubmit={save} className="space-y-4">
            {dialog.kind === 'edit' && (
              <>
                <div>
                  <label htmlFor="buy-item" className="field-label">{t('purchaseRequests.item')}</label>
                  <input id="buy-item" className="field" maxLength={100} required value={dialog.form.item} onChange={(e) => set('item', e.target.value)} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="buy-cat" className="field-label">{t('expenses.category')}</label>
                    <select id="buy-cat" className="field" value={dialog.form.category} onChange={(e) => set('category', e.target.value)}>
                      {CATEGORIES.map((c) => <option key={c} value={c}>{t(`expenses.categories.${c}`)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="buy-amount" className="field-label">{t('finance.amount')}</label>
                    <input id="buy-amount" type="number" min="1" step="1" className="field" required value={dialog.form.amount} onChange={(e) => set('amount', e.target.value)} />
                  </div>
                </div>
                <div>
                  <label htmlFor="buy-reason" className="field-label">{t('purchaseRequests.reason')}</label>
                  <input id="buy-reason" className="field" maxLength={300} value={dialog.form.reason} onChange={(e) => set('reason', e.target.value)} />
                </div>
                <label className="flex items-center gap-3 text-sm text-ink">
                  <input type="checkbox" className="h-4 w-4 accent-mars" checked={dialog.form.hasDocument} onChange={(e) => set('hasDocument', e.target.checked)} />
                  {t('purchaseRequests.hasDocument')}
                </label>
              </>
            )}
            {dialog.kind === 'limit' && (
              <div>
                <label htmlFor="buy-limit" className="field-label">{t('finance.amount')}</label>
                <input id="buy-limit" type="number" min="0" step="1" className="field" required value={dialog.form.limit} onChange={(e) => set('limit', e.target.value)} />
                <p className="mt-2 text-xs text-ink-soft">{t('purchaseRequests.freeLimitHint')}</p>
              </div>
            )}
            {dialog.request && dialog.kind !== 'edit' && (
              <div className="space-y-2 text-sm text-ink-soft">
                <p><b className="text-ink">{money(dialog.request.amount)}</b> · {t(`expenses.categories.${dialog.request.category}`)}</p>
                {dialog.request.reason && <p className="break-words">{dialog.request.reason}</p>}
                {dialog.request.issues.length > 0 && <ul className="space-y-1 font-medium text-brick">{issues(dialog.request)}</ul>}
              </div>
            )}
            {dialog.kind === 'reject' && (
              <div>
                <label htmlFor="buy-note" className="field-label">{t('purchaseRequests.rejectReason')}</label>
                <input id="buy-note" className="field" maxLength={300} required value={dialog.form.note} onChange={(e) => set('note', e.target.value)} />
              </div>
            )}
            {dialog.kind === 'pay' && (
              <div>
                <label htmlFor="buy-receipt" className="field-label">{t('purchaseRequests.receipt')}</label>
                <input id="buy-receipt" type="number" min="1" step="1" className="field" required value={dialog.form.receipt} onChange={(e) => set('receipt', e.target.value)} />
                <p className="mt-2 text-xs text-ink-soft">{t('purchaseRequests.payHint')}</p>
              </div>
            )}
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-quiet" onClick={() => setDialog(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving}>
                {['approve', 'reject'].includes(dialog.kind) ? t(`purchaseRequests.${dialog.kind}`) : t('common.save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
};

export default PurchaseRequests;
