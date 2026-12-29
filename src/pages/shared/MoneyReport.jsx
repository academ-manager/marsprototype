import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Copy } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { Skeleton } from '../../components/Skeleton';
import { errorText } from '../../lib/api';
import { useFetch } from '../../lib/useFetch';
import { todayIso } from '../../lib/format';
import { moneyReportText } from '../../lib/moneyReport';

// The daily or weekly money report as text. The Financier copies it, the CEO reads it. The site sends it to nobody.
const MoneyReport = () => {
  const { t, i18n } = useTranslation();
  const [period, setPeriod] = useState('day');
  const [date, setDate] = useState(todayIso());
  const { data, error, loading } = useFetch(`/api/money-summary/report?period=${period}&date=${date || todayIso()}`);
  const text = data && !error ? moneyReportText(data, t, i18n.language) : '';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('moneyReport.copied'));
    } catch {
      toast.error(t('moneyReport.copyFailed'));
    }
  };

  return (
    <>
      <PageHeader
        title={t('moneyReport.title')}
        action={<button className="btn-primary" onClick={copy} disabled={!text || loading}><Copy size={17} /> {t('moneyReport.copy')}</button>}
      >
        {t('moneyReport.hint')}
      </PageHeader>

      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="mr-period" className="field-label">{t('moneyReport.period')}</label>
          <select id="mr-period" className="field pr-8" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="day">{t('moneyReport.day')}</option>
            <option value="week">{t('moneyReport.week')}</option>
          </select>
        </div>
        <div>
          <label htmlFor="mr-date" className="field-label">{t('finance.date')}</label>
          <input id="mr-date" type="date" className="field" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-brick">{errorText(t, error)}</p>}
      {!error && (loading || !text) && <Skeleton height="28rem" className="!rounded-xl" />}
      {!error && !loading && text && (
        <article className="max-w-3xl whitespace-pre-wrap break-words rounded-xl border border-line bg-card p-6 text-sm leading-relaxed text-ink">{text}</article>
      )}
    </>
  );
};

export default MoneyReport;
