import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatMoney } from '../../lib/money';
import { Card, Stat } from './salesUi';

const FUNNEL = ['new', 'assigned', 'not_reached', 'contact', 'sold', 'not_sold', 'winback'];
const PERIODS = [1, 7, 30];

// The numbers of the department: the funnel from Marketing to the Admin, the operators, the call agent.
// The Head of Call sends it as the brief to the Head of Sales; the Head of Sales sends it to the CEO.
// The CEO reads the same page in the CEO panel.
const Overview = () => {
  const { t, i18n } = useTranslation();
  const role = useSelector((state) => state.auth.user?.role);
  const [days, setDays] = useState(1);
  const [sending, setSending] = useState(false);
  const report = useFetch(`/api/sales/report?days=${days}`);
  const r = report.data?.report;
  const canSend = role === 'HeadOfSales' || role === 'HeadOfCall';

  const send = async () => {
    setSending(true);
    try {
      await api('/api/sales/report/send', { method: 'POST', body: { days } });
      toast.success(t(role === 'HeadOfCall' ? 'sales.overview.briefSent' : 'sales.overview.reportSent'));
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSending(false);
    }
  };

  const max = r ? Math.max(1, ...FUNNEL.map((s) => r.funnel[s])) : 1;

  return (
    <>
      <PageHeader
        title={t('sales.overview.title')}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            {PERIODS.map((p) => (
              <button key={p} className={p === days ? 'btn-primary !py-1.5' : 'btn-quiet !py-1.5'} onClick={() => setDays(p)}>{t(`sales.period.d${p}`)}</button>
            ))}
            {canSend && (
              <button className="btn-primary !py-1.5" disabled={sending || !r} onClick={send}>
                {t(role === 'HeadOfCall' ? 'sales.overview.sendBrief' : 'sales.overview.sendReport')}
              </button>
            )}
          </div>
        )}
      >
        {t('sales.overview.hint')}
      </PageHeader>

      {report.loading && !r && <SkeletonText height="10rem" />}
      {r && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={t('sales.overview.leads')} value={r.total} hint={t('sales.overview.fromMarketing')} />
            <Stat label={t('sales.overview.reached')} value={`${r.conversion.reached}%`} />
            <Stat label={t('sales.overview.sold')} value={r.funnel.sold} hint={`${r.conversion.sold}% · ${t('sales.overview.ofReached', { value: r.conversion.soldOfReached })}`} />
            <Stat label={t('sales.overview.fines')} value={r.fines.count} hint={formatMoney(r.fines.sum, i18n.language, t)} />
          </div>

          <Card title={t('sales.overview.funnel')}>
            <div className="space-y-2">
              {FUNNEL.map((s) => (
                <div key={s} className="flex items-center gap-3 text-sm">
                  <div className="w-36 shrink-0 text-ink-soft">{t(`sales.status.${s}`)}</div>
                  <div className="h-5 flex-1 rounded bg-sunken">
                    <div className="h-5 rounded bg-mars/80" style={{ width: `${(r.funnel[s] / max) * 100}%` }} />
                  </div>
                  <div className="w-10 text-right font-semibold text-ink">{r.funnel[s]}</div>
                </div>
              ))}
            </div>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title={t('sales.overview.operators')}>
              {r.operators.length === 0 ? <p className="text-sm text-ink-soft">{t('sales.overview.noData')}</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs uppercase tracking-wider text-ink-soft">
                      <tr>
                        <th className="py-2">{t('sales.overview.operator')}</th>
                        <th className="py-2">{t('sales.overview.leads')}</th>
                        <th className="py-2">{t('sales.status.sold')}</th>
                        <th className="py-2">{t('sales.overview.handedIn')}</th>
                        <th className="py-2">{t('sales.overview.score')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {r.operators.map((o) => (
                        <tr key={o.id}>
                          <td className="py-2 font-medium text-ink">{o.name}</td>
                          <td className="py-2">{o.leads}</td>
                          <td className="py-2">{o.sold}</td>
                          <td className={`py-2 ${o.late ? 'text-brick' : ''}`}>{o.handedIn}/{o.calls}{o.late ? ` · ${t('sales.overview.late', { n: o.late })}` : ''}</td>
                          <td className="py-2">{o.score ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card title={t('sales.overview.problems')}>
              <div className="space-y-4 text-sm">
                <div>
                  <div className="mb-1 font-semibold text-ink">{t('sales.overview.lostReasons')}</div>
                  {r.lostReasons.length === 0 ? <p className="text-ink-soft">{t('sales.overview.noData')}</p> : (
                    <ul className="space-y-0.5">{r.lostReasons.map((x) => <li key={x.reason} className="flex justify-between gap-3"><span className="text-ink-soft">{x.reason}</span><b>{x.count}</b></li>)}</ul>
                  )}
                </div>
                <div>
                  <div className="mb-1 font-semibold text-ink">{t('sales.overview.callMistakes')}</div>
                  {r.mistakes.length === 0 ? <p className="text-ink-soft">{t('sales.overview.noData')}</p> : (
                    <ul className="space-y-0.5">{r.mistakes.map((x) => <li key={x.code} className="flex justify-between gap-3"><span className="text-ink-soft">{t(`sales.mistake.${x.code}`)}</span><b>{x.count}</b></li>)}</ul>
                  )}
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
};

export default Overview;
