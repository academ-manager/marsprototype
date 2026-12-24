import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import PageHeader from '../../components/PageHeader';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { api, errorText } from '../../lib/api';
import { Card } from './salesUi';

// The rules of the department, set by the Head of Sales:
// how many repeat calls, how long to hand in a call, which side of a recording is the operator, the branches.
// The words and the amounts of the fines are on their own page (CallRules.jsx): the auditor approves them.
// The form starts from the saved settings; it is mounted again after every save (key).
const SettingsForm = ({ saved, onSaved }) => {
  const { t } = useTranslation();
  const [form, setForm] = useState({ operatorChannel: saved.operatorChannel, retryLimit: saved.retryLimit, handInHours: String(saved.handInHours), branches: saved.branches.join('\n') });
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api('/api/sales/settings', {
        method: 'PUT',
        body: {
          operatorChannel: form.operatorChannel, retryLimit: Number(form.retryLimit), handInHours: Number(form.handInHours),
          branches: form.branches.split('\n').map((b) => b.trim()).filter(Boolean),
        },
      });
      toast.success(t('settings.saved'));
      onSaved();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setSaving(false);
    }
  };

  return (
      <form onSubmit={save} className="grid max-w-3xl gap-6">
        <Card title={t('sales.settings.calls')}>
          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <label htmlFor="s-channel" className="field-label">{t('sales.settings.channel')}</label>
              <select id="s-channel" className="field pr-8" value={form.operatorChannel} onChange={set('operatorChannel')}>
                <option value="left">{t('sales.settings.left')}</option>
                <option value="right">{t('sales.settings.right')}</option>
              </select>
              <p className="mt-1 text-xs text-ink-faint">{t('sales.settings.channelHint')}</p>
            </div>
            <div>
              <label htmlFor="s-hours" className="field-label">{t('sales.settings.handInHours')}</label>
              <input id="s-hours" type="number" min="1" max="168" className="field" value={form.handInHours} onChange={set('handInHours')} required />
            </div>
            <div>
              <label htmlFor="s-retry" className="field-label">{t('sales.settings.retryLimit')}</label>
              <select id="s-retry" className="field pr-8" value={form.retryLimit} onChange={set('retryLimit')}>
                <option value="1">1</option>
                <option value="2">2</option>
              </select>
            </div>
          </div>
        </Card>
        <Card title={t('sales.settings.branches')}>
          <textarea className="field h-28 text-sm" aria-label={t('sales.settings.branches')} placeholder={t('sales.settings.branchesPlaceholder')} value={form.branches} onChange={set('branches')} />
        </Card>
        <div><button className="btn-primary" disabled={saving}>{t('sales.action.save')}</button></div>
      </form>
  );
};

const Settings = () => {
  const { t } = useTranslation();
  const settings = useFetch('/api/sales/settings');
  const saved = settings.data?.settings;
  return (
    <>
      <PageHeader title={t('sales.settings.title')}>{t('sales.settings.hint')}</PageHeader>
      {saved ? <SettingsForm key={JSON.stringify(saved)} saved={saved} onSaved={settings.reload} /> : <SkeletonText height="10rem" />}
    </>
  );
};

export default Settings;
