'use client';

import { useLanguage } from '@/context/LanguageContext';
import type { Order } from '@/types/order';

/** "Refund of ₹560 started — reaches your account in 5–7 working days" on an order. */
export default function RefundNotice({ order }: { order: Order }) {
  const { t } = useLanguage();
  const refunds = order.refunds || [];
  if (!refunds.length) return null;

  const live = refunds.filter(r => r.status !== 'failed');
  const pending = live.filter(r => r.status === 'pending').reduce((s, r) => s + r.amount, 0);
  const done = live.filter(r => r.status === 'processed').reduce((s, r) => s + r.amount, 0);
  const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

  if (!live.length) {
    return <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">{t('refund.failed')}</p>;
  }
  return (
    <div className="mb-3 space-y-1" role="status">
      {pending > 0 && (
        <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">💸 {t('refund.started', { amount: fmt(pending) })}</p>
      )}
      {done > 0 && (
        <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">✅ {t('refund.done', { amount: fmt(done) })}</p>
      )}
    </div>
  );
}
