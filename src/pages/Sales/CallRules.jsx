import { useState } from 'react';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { formatMoney } from '../../lib/money';
import { Card } from './salesUi';

const LANGUAGES = ['uz', 'ru'];
const toLines = (list) => list.join('\n');
const fromLines = (value) => value.split('\n').map((w) => w.trim()).filter(Boolean);

// What everybody sees: the script of a call and the words that must not be said.
const RulesView = ({ rules }) => {
  const { t, i18n } = useTranslation();
  const money = (amount) => (amount ? formatMoney(amount, i18n.language, t) : t('sales.rules.noAmount'));
  return (
    <div className="grid gap-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {LANGUAGES.map((l) => (
          <Card key={l} title={`${t('sales.rules.script')} · ${t(`sales.lang.${l}`)}`}>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-ink">{rules.script[l].map((s) => <li key={s.step}>{s.text}</li>)}</ol>
          </Card>
        ))}
      </div>
      {rules.categories.map((c) => (
        <Card key={c.id} title={t(`sales.category.${c.id}`)}>
          <p className="mb-2 text-sm font-semibold text-ink">{c.action === 'fine' ? `${t('sales.rules.fine')}: ${money(c.amount)}` : t('sales.rules.warn')}</p>
          <p className="text-sm text-ink">{c.words.join(', ')}</p>
          {c.unless.length > 0 && <p className="mt-2 text-sm text-ink-soft">{t('sales.rules.unless')}: {c.unless.join(', ')}</p>}
          <p className="mt-2 text-sm text-ink-soft">{t('sales.review.sayInstead')}: {c.say[i18n.language === 'ru' ? 'ru' : 'uz']}</p>
        </Card>
      ))}
      <Card title={t('sales.category.late')}><p className="text-sm text-ink">{t('sales.rules.fine')}: {money(rules.late.amount)}</p></Card>
    </div>
  );
};

const Amount = ({ id, value, onChange }) => {
  const { t } = useTranslation();
  return (
    <div>
      <label htmlFor={id} className="field-label">{t('sales.rules.amount')}</label>
      <input id={id} type="number" min="1" step="1" className="field" placeholder={t('sales.rules.noAmount')} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
    </div>
  );
};

// The Head of Sales changes the rules. Every save is a new version for the auditor.
const RulesForm = ({ saved, onSaved }) => {
  const { t } = useTranslation();
  const [script, setScript] = useState(saved.script);
  const [late, setLate] = useState(saved.late.amount);
  const [categories, setCategories] = useState(saved.categories.map((c) => ({ ...c, words: toLines(c.words), unless: toLines(c.unless) })));
  const [saving, setSaving] = useState(false);
  const change = (id, part) => setCategories(categories.map((c) => (c.id === id ? { ...c, ...part } : c)));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const rules = { script, late: { amount: late }, categories: categories.map((c) => ({ ...c, words: fromLines(c.words), unless: fromLines(c.unless) })) };
      await api('/api/sales/rules', { method: 'PUT', body: { rules } });
      toast.success(t('sales.rules.saved'));
      onSaved();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="grid gap-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {LANGUAGES.map((l) => (
          <Card key={l} title={`${t('sales.rules.script')} · ${t(`sales.lang.${l}`)}`}>
            <div className="space-y-2">
              {script[l].map((s, i) => (
                <textarea key={s.step} className="field h-20 text-sm" maxLength="500" required aria-label={`${t('sales.rules.script')} ${i + 1}`} value={s.text}
                  onChange={(e) => setScript({ ...script, [l]: script[l].map((x) => (x.step === s.step ? { ...x, text: e.target.value } : x)) })} />
              ))}
            </div>
          </Card>
        ))}
      </div>
      {categories.map((c) => (
        <Card key={c.id} title={t(`sales.category.${c.id}`)}>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor={`a-${c.id}`} className="field-label">{t('sales.rules.action')}</label>
              <select id={`a-${c.id}`} className="field pr-8" value={c.action} onChange={(e) => change(c.id, { action: e.target.value })}>
                <option value="fine">{t('sales.rules.fine')}</option>
                <option value="warn">{t('sales.rules.warn')}</option>
              </select>
            </div>
            {c.action === 'fine' && <Amount id={`m-${c.id}`} value={c.amount} onChange={(amount) => change(c.id, { amount })} />}
            <div className="md:col-start-1">
              <label htmlFor={`w-${c.id}`} className="field-label">{t('sales.rules.words')}</label>
              <textarea id={`w-${c.id}`} className="field h-40 text-sm" value={c.words} onChange={(e) => change(c.id, { words: e.target.value })} />
            </div>
            <div>
              <label htmlFor={`u-${c.id}`} className="field-label">{t('sales.rules.unless')}</label>
              <textarea id={`u-${c.id}`} className="field h-40 text-sm" value={c.unless} onChange={(e) => change(c.id, { unless: e.target.value })} />
            </div>
            {LANGUAGES.map((l) => (
              <div key={l}>
                <label htmlFor={`s-${c.id}-${l}`} className="field-label">{t('sales.review.sayInstead')} · {t(`sales.lang.${l}`)}</label>
                <input id={`s-${c.id}-${l}`} className="field" maxLength="300" required value={c.say[l]} onChange={(e) => change(c.id, { say: { ...c.say, [l]: e.target.value } })} />
              </div>
            ))}
          </div>
        </Card>
      ))}
      <Card title={t('sales.category.late')}><div className="max-w-sm"><Amount id="m-late" value={late} onChange={setLate} /></div></Card>
      <p className="text-sm text-ink-soft">{t('sales.rules.formHint')}</p>
      <div><button className="btn-primary" disabled={saving}>{t('sales.rules.save')}</button></div>
    </form>
  );
};

const CallRules = () => {
  const { t, i18n } = useTranslation();
  const role = useSelector((state) => state.auth.user?.role);
  const { data, error, reload } = useFetch('/api/sales/rules');
  const approve = async () => {
    try {
      await api('/api/sales/rules/approve', { method: 'POST', body: { version: data.version } });
      toast.success(t('sales.rules.approvedNow'));
    } catch (e) {
      toast.error(errorText(t, e));
    }
    reload();
  };
  return (
    <>
      <PageHeader title={t('sales.rules.title')} action={role === 'Auditor' && data && !data.approvedAt && <button type="button" className="btn-primary" onClick={approve}>{t('sales.rules.approve')}</button>}>
        {t('sales.rules.hint')}
      </PageHeader>
      {error && <p className="text-sm text-brick">{errorText(t, error)}</p>}
      {!data && !error && <SkeletonText height="12rem" />}
      {data && (
        <>
          <p className={`mb-6 text-sm font-semibold ${data.approvedAt ? 'text-moss' : 'text-ochre'}`}>
            {data.approvedAt
              ? t('sales.rules.approved', { n: data.version, name: data.approvedBy ?? '—', date: formatDate(data.approvedAt, i18n.language) })
              : t('sales.rules.draft', { n: data.version })}
          </p>
          {role === 'HeadOfSales' ? <RulesForm key={data.version} saved={data.rules} onSaved={reload} /> : <RulesView rules={data.rules} />}
        </>
      )}
    </>
  );
};

export default CallRules;
