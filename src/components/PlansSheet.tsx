import { useState } from 'react';
import { Check, X } from 'lucide-react';
import {
  CREDIT_COST_BUILD,
  CREDIT_COST_EDIT,
  CREDIT_PACKS,
  WORKSPACE_PLANS,
  formatCreditsLabel,
  type WorkspacePlanTier,
} from '../lib/planLimits.ts';
import { BottomSheet } from './BottomSheet.tsx';

export type { WorkspacePlanTier };
export { WORKSPACE_PLANS };

interface PlansSheetProps {
  open: boolean;
  currentPlan: WorkspacePlanTier;
  creditsUsedToday: number;
  onSelectPlan: (plan: WorkspacePlanTier) => void;
  onClose: () => void;
}

export function PlansSheet({
  open,
  currentPlan,
  creditsUsedToday,
  onSelectPlan,
  onClose,
}: PlansSheetProps) {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabel="Plans and credits"
      maxWidthClass="sm:max-w-[940px]"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-4 shrink-0">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-black dark:text-white">
            Plans &amp; credits
          </h2>
          <p className="text-xs sm:text-sm text-neutral-500 mt-1">
            {formatCreditsLabel(currentPlan, creditsUsedToday)} this month. Credits reset on the 1st.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close plans"
          className="w-9 h-9 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900 shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="overflow-y-auto p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950">
            <button
              type="button"
              onClick={() => setBillingCycle('monthly')}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-semibold cursor-pointer ${
                billingCycle === 'monthly'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('annual')}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-semibold cursor-pointer ${
                billingCycle === 'annual'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              Annual · save up to 23%
            </button>
          </div>
          <p className="text-xs text-neutral-500">
            Full build: <span className="font-semibold text-black dark:text-white">{CREDIT_COST_BUILD} credits</span>
            {' · '}
            Follow-up edit: <span className="font-semibold text-black dark:text-white">{CREDIT_COST_EDIT} credit</span>
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {WORKSPACE_PLANS.map((plan) => {
            const isCurrent = currentPlan === plan.id;
            const isFeatured = Boolean(plan.featured);
            const displayPrice = billingCycle === 'annual' ? plan.annualPrice : plan.price;
            const showAnnualNote = billingCycle === 'annual' && plan.price !== plan.annualPrice;
            return (
              <div
                key={plan.id}
                className={`rounded-[10px] p-5 flex flex-col border ${
                  isFeatured
                    ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                    : 'bg-white dark:bg-[#0A0A0A] text-black dark:text-white border-neutral-200 dark:border-neutral-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-lg font-bold">{plan.name}</h3>
                  {isCurrent ? (
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-[10px] border ${
                        isFeatured
                          ? 'border-white/40 dark:border-black/30'
                          : 'border-neutral-300 dark:border-neutral-700'
                      }`}
                    >
                      Current
                    </span>
                  ) : isFeatured ? (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[10px] border border-white/40 dark:border-black/30">
                      Popular
                    </span>
                  ) : null}
                </div>

                <div className="mt-4 flex items-baseline gap-1">
                  <span className="font-display text-4xl font-bold tracking-tight">
                    {displayPrice}
                  </span>
                  <span
                    className={`text-xs ${
                      isFeatured
                        ? 'text-neutral-300 dark:text-neutral-600'
                        : 'text-neutral-500'
                    }`}
                  >
                    {plan.period}
                  </span>
                </div>
                {showAnnualNote && (
                  <p
                    className={`text-[11px] mt-1 ${
                      isFeatured
                        ? 'text-neutral-300 dark:text-neutral-600'
                        : 'text-neutral-500'
                    }`}
                  >
                    Billed annually (was {plan.price}/month)
                  </p>
                )}

                <p
                  className={`mt-2.5 text-xs leading-relaxed ${
                    isFeatured
                      ? 'text-neutral-300 dark:text-neutral-600'
                      : 'text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  {plan.summary}
                </p>

                <ul className="mt-5 space-y-2.5 flex-1">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2 text-xs leading-snug">
                      <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  disabled={isCurrent}
                  onClick={() => onSelectPlan(plan.id)}
                  className={`mt-6 w-full h-10 rounded-[10px] text-xs font-semibold transition-opacity cursor-pointer disabled:opacity-60 disabled:cursor-default ${
                    isFeatured
                      ? 'bg-white text-black dark:bg-black dark:text-white'
                      : 'bg-black text-white dark:bg-white dark:text-black'
                  }`}
                >
                  {isCurrent ? `On ${plan.name}` : `Switch to ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>

        <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-black dark:text-white">
              Add-on credit packs
            </h3>
            <span className="text-xs text-neutral-500">One-time top-ups that never expire</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {CREDIT_PACKS.map((pack) => (
              <div
                key={pack.id}
                className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950 p-4 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-semibold text-black dark:text-white">
                    {pack.name} · {pack.credits.toLocaleString()} credits
                  </div>
                  <div className="text-[11px] text-neutral-500 mt-0.5">{pack.perCredit}</div>
                </div>
                <span className="font-display text-lg font-bold text-black dark:text-white tabular-nums">
                  {pack.price}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </BottomSheet>
  );
}
