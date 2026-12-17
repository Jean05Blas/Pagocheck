import { useMemo, useState } from 'react';
import type { AdminTenantItem, SubscriptionStatus } from '../types';
import { formatDateLima, getDaysRemaining, SUBSCRIPTION_LABELS } from '../utils/format';

interface SubscriptionsViewProps {
  tenants: AdminTenantItem[];
  onManageTenant: (tenant: AdminTenantItem) => void;
  onQuickExtend30: (tenant: AdminTenantItem) => Promise<void>;
  onQuickToggleSuspend: (tenant: AdminTenantItem) => Promise<void>;
}

const PRIORITY_ORDER: Record<SubscriptionStatus, number> = {
  past_due: 0,
  suspended: 1,
  trial: 2,
  onboarding: 3,
  active: 4,
};

export function SubscriptionsView({
  tenants,
  onManageTenant,
  onQuickExtend30,
  onQuickToggleSuspend,
}: SubscriptionsViewProps) {
  const [filter, setFilter] = useState<'all' | SubscriptionStatus>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const sorted = useMemo(() => {
    return [...tenants]
      .filter((t) => (filter === 'all' ? true : t.subscription_status === filter))
      .sort((a, b) => {
        const pDiff = PRIORITY_ORDER[a.subscription_status] - PRIORITY_ORDER[b.subscription_status];
        if (pDiff !== 0) return pDiff;
        const aEnd = a.period_end || a.trial_ends_at || '';
        const bEnd = b.period_end || b.trial_ends_at || '';
        return aEnd.localeCompare(bEnd);
      });
  }, [tenants, filter]);

  const handleQuick30 = async (t: AdminTenantItem) => {
    setBusyId(t.id);
    try {
      await onQuickExtend30(t);
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickToggle = async (t: AdminTenantItem) => {
    setBusyId(t.id);
    try {
      await onQuickToggleSuspend(t);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="page-section">
      <div className="section-header">
        <div>
          <h1>Gestión de Suscripciones (Cobro Manual Yape/Plin)</h1>
          <p className="muted">
            Activa o extiende +30 días tras confirmar un abono Yape/Plin manual, o pausa/reactiva cuentas morosas.
          </p>
        </div>
      </div>

      <div className="chip-row">
        {(
          [
            ['all', 'Todos'],
            ['past_due', 'Morosos (Gracia)'],
            ['suspended', 'Suspendidos'],
            ['trial', 'En Trial'],
            ['active', 'Activos'],
            ['onboarding', 'Onboarding'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            className={`chip ${filter === val ? 'chip-active' : ''}`}
            onClick={() => setFilter(val)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Negocio</th>
              <th>Dueño</th>
              <th>Estado</th>
              <th>Trial / Periodo Fin</th>
              <th>Días Restantes</th>
              <th className="text-right">Acciones Rápidas</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((t) => {
              const endIso = t.period_end || t.trial_ends_at;
              const daysLeft = getDaysRemaining(endIso);
              const isSuspended = t.subscription_status === 'suspended';
              const isBusy = busyId === t.id;
              return (
                <tr key={t.id}>
                  <td>
                    <div className="cell-main">{t.business_name}</div>
                    <div className="cell-sub mono">{t.id}</div>
                  </td>
                  <td className="mono">{t.owner_phone}</td>
                  <td>
                    <span className={`badge badge-sub-${t.subscription_status}`}>
                      {SUBSCRIPTION_LABELS[t.subscription_status]}
                    </span>
                  </td>
                  <td>{formatDateLima(endIso)}</td>
                  <td>
                    {daysLeft === null ? (
                      <span className="muted">Inicia con primer pago</span>
                    ) : (
                      <span className={daysLeft <= 2 ? 'text-danger fw-bold' : ''}>
                        {daysLeft >= 0 ? `${daysLeft} días` : `Vencido (${Math.abs(daysLeft)}d)`}
                      </span>
                    )}
                  </td>
                  <td className="text-right">
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={isBusy}
                        onClick={() => handleQuick30(t)}
                        title="Acreditar +30 días con referencia rápida"
                      >
                        +30 días
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        disabled={isBusy}
                        onClick={() => onManageTenant(t)}
                      >
                        Cobro / Detalle
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${isSuspended ? 'btn-secondary' : 'btn-danger-outline'}`}
                        disabled={isBusy}
                        onClick={() => handleQuickToggle(t)}
                      >
                        {isSuspended ? 'Reactivar' : 'Suspender'}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center muted">
                  No hay negocios en este estado.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
