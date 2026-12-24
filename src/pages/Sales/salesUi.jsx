import { useTranslation } from 'react-i18next';
import { STATUS_STYLE } from './salesLogic';

// Small pieces shared by the sales pages.


export const LeadStatus = ({ status }) => {
  const { t } = useTranslation();
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[status] ?? ''}`}>{t(`sales.status.${status}`)}</span>;
};

export const Card = ({ title, children, className = '' }) => (
  <section className={`rounded-xl border border-line bg-card p-5 ${className}`}>
    {title && <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-ink-soft">{title}</h2>}
    {children}
  </section>
);

export const Stat = ({ label, value, hint }) => (
  <div className="rounded-xl border border-line bg-card p-4">
    <div className="text-xs font-semibold uppercase tracking-wider text-ink-soft">{label}</div>
    <div className="mt-1 font-display text-2xl font-semibold text-ink">{value}</div>
    {hint && <div className="mt-0.5 text-xs text-ink-faint">{hint}</div>}
  </div>
);

// 4-5 green, 1-2 red.
const scoreColor = (score) => {
  if (score > 3) return 'text-moss';
  if (score < 3) return 'text-brick';
  return 'text-ink';
};

// The review of the call agent: three skills, the mistakes, what was good, the ideal call.
export const CallReview = ({ review }) => {
  const { t } = useTranslation();
  if (!review) return null;
  const skills = ['politeness', 'sales', 'product'];
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-3 gap-2">
        {skills.map((skill) => (
          <div key={skill} className="rounded-lg bg-sunken/60 p-2 text-center">
            <div className="text-xs text-ink-soft">{t(`sales.skill.${skill}`)}</div>
            <div className={`text-lg font-semibold ${scoreColor(review.scores[skill])}`}>{review.scores[skill]}/5</div>
          </div>
        ))}
      </div>
      {review.mistakes.length > 0 && (
        <div>
          <div className="mb-1 font-semibold text-brick">{t('sales.review.mistakes')}</div>
          <ul className="list-disc space-y-0.5 pl-5 text-ink">
            {review.mistakes.map((m, i) => (
              <li key={i}>
                {t(`sales.mistake.${m.code}`)}
                {m.words?.length ? <span className="text-ink-faint"> («{m.words.join('», «')}»)</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {review.good.length > 0 && (
        <div>
          <div className="mb-1 font-semibold text-moss">{t('sales.review.good')}</div>
          <ul className="list-disc space-y-0.5 pl-5 text-ink-soft">{review.good.map((g) => <li key={g}>{t(`sales.good.${g}`)}</li>)}</ul>
        </div>
      )}
      <div>
        <div className="mb-1 font-semibold text-ink">{t('sales.review.ideal')}</div>
        <ol className="list-decimal space-y-0.5 pl-5 text-ink-soft">{review.idealScript.map((step) => <li key={step}>{t(`sales.ideal.${step}`)}</li>)}</ol>
      </div>
    </div>
  );
};
