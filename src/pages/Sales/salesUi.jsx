import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SkeletonText } from '../../components/Skeleton';
import { useFetch } from '../../lib/useFetch';
import { errorText } from '../../lib/api';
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

const mmss = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// The message of the call agent: a strict controller, facts only, no praise. The scores, was the last advice
// followed, up to two pieces of advice with a ready phrase, the forbidden words with the second and what to say.
export const CallReview = ({ review }) => {
  const { t, i18n } = useTranslation();
  if (!review) return null;
  const phraseIn = (texts) => texts[i18n.language === 'ru' ? 'ru' : 'uz'];
  const names = (codes) => codes.map((code) => t(`sales.mistake.${code}`)).join('; ');
  const { followUp, advice = [], forbidden = [] } = review;
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-3 gap-2">
        {['politeness', 'sales', 'product'].map((skill) => (
          <div key={skill} className="rounded-lg bg-sunken/60 p-2 text-center">
            <div className="text-xs text-ink-soft">{t(`sales.skill.${skill}`)}</div>
            <div className={`text-lg font-semibold ${scoreColor(review.scores[skill])}`}>{review.scores[skill]}/5</div>
          </div>
        ))}
      </div>
      {!review.reliable && <p className="text-ochre">{t('sales.review.unclear')}</p>}
      {!review.speakersKnown && <p className="text-ochre">{t('sales.review.oneTrack')}</p>}
      {review.mistakes.length === 0 && forbidden.length === 0 && <p className="text-ink">{t('sales.review.noMistakes')}</p>}
      {review.mistakes.length > 0 && (
        <div>
          <div className="mb-1 font-semibold text-brick">{t('sales.review.mistakes')}</div>
          <ul className="list-disc space-y-0.5 pl-5 text-ink">{review.mistakes.map((m) => <li key={m.code}>{t(`sales.mistake.${m.code}`)}</li>)}</ul>
        </div>
      )}
      {forbidden.map((f) => (
        <div key={f.category}>
          <div className="font-semibold text-brick">{t(`sales.category.${f.category}`)}: {f.items.map((x) => `${mmss(x.at)} «${x.word}»`).join(', ')}</div>
          <div className="text-ink">{t('sales.review.sayInstead')}: {phraseIn(f.say)}</div>
        </div>
      ))}
      {advice.length > 0 && (
        <div>
          <div className="mb-1 font-semibold text-ink">{t('sales.review.advice')}</div>
          <ol className="list-decimal space-y-0.5 pl-5 text-ink">{advice.map((a) => <li key={a.code}>«{phraseIn(a.phrase)}»</li>)}</ol>
        </div>
      )}
      {followUp?.done.length > 0 && <p className="text-ink-soft">{t('sales.review.done')}: {names(followUp.done)}</p>}
      {followUp?.again.length > 0 && <p className="text-brick">{t('sales.review.again')}: {names(followUp.again)}</p>}
    </div>
  );
};

const RecordText = ({ callId }) => {
  const { t } = useTranslation();
  const { data, loading, error } = useFetch(`/api/sales/calls/${callId}/record`);
  if (loading) return <SkeletonText height="4rem" />;
  if (error) return <p className="text-sm text-brick">{errorText(t, error)}</p>;
  return (
    <div className="mt-2 space-y-2">
      {/* The text of the call is right below the player. */}
      {data.audioUrl && <audio controls preload="none" src={data.audioUrl} className="w-full" aria-label={t('sales.record.listen')} />}
      <ol className="max-h-80 space-y-1 overflow-y-auto rounded-lg bg-sunken/60 p-3 text-sm">
        {data.segments.map((s, i) => (
          <li key={i}>
            <span className="text-ink-faint">{mmss(s.start)}</span>{' '}
            <span className="font-semibold text-ink-soft">{t(`sales.speaker.${s.speaker}`)}:</span>{' '}
            <span className="text-ink">{s.text}</span>
          </li>
        ))}
        {data.segments.length === 0 && <li className="text-ink-soft">{t('sales.record.noText')}</li>}
      </ol>
    </div>
  );
};

// The recording and the text of a call: asked from the server only when somebody opens it.
export const CallRecord = ({ callId }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? 'sales.record.hide' : 'sales.record.show')}</button>
      {open && <RecordText callId={callId} />}
    </div>
  );
};
