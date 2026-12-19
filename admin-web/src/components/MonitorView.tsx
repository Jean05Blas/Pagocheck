import { useMemo, useState } from 'react';
import { Plus, RefreshCw, Store } from 'lucide-react';
import type {
  AdminTenantItem,
  HeartbeatState,
  OverviewSummary,
  SubscriptionStatus,
} from '../types';
import {
  ADMIN_SUBSCRIPTION_LABELS,
  formatDateLima,
  formatMoneyCents,
  formatProviderLabel,
  formatRelativeTime,
  getDaysRemaining,
  getHeartbeatLabel,
  getProviderPillClass,
} from '../utils/format';

interface MonitorViewProps {
  summary: OverviewSummary;
  tenants: AdminTenantItem[];
  loading: boolean;
  autoRefresh: boolean;
  onToggleAutoRefresh: () => void;
  onRefresh: () => void;
  onOpenCreateTenant: () => void;
  onSelectSubscription: (tenant: AdminTenantItem) => void;
}

export function MonitorView({
  summary,
  tenants,
  loading,
  autoRefresh,
  onToggleAutoRefresh,
  onRefresh,
  onOpenCreateTenant,
  onSelectSubscription,
}: MonitorViewProps) {
  const [search, setSearch] = useState('');
  const [hbFilter, setHbFilter] = useState<'all' | HeartbeatState>('all');
  const [subFilter, setSubFilter] = useState<'all' | SubscriptionStatus>('all');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      const hbInfo = getHeartbeatLabel(t.heartbeat);
      if (hbFilter !== 'all' && hbInfo.state !== hbFilter) return false;
      if (subFilter !== 'all' && t.subscription_status !== subFilter) return false;
      if (!q) return true;
      return (
        t.business_name.toLowerCase().includes(q) ||
        t.owner_phone.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
      );
    });
  }, [tenants, search, hbFilter, subFilter]);

  return (
    <section className="page-section">
      <div className="section-header">
        <div>
          <h1>Monitor de Locales</h1>
          <p className="pa-muted">
            Estado en vivo del celular principal del dueño, lectura de notificaciones y suscripciones.
          </p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className={`btn btn-secondary ${autoRefresh ? 'btn-active-outline' : ''}`}
            onClick={onToggleAutoRefresh}
            title="Actualizar automáticamente cada 15 segundos"
          >
            {autoRefresh ? '● Auto 15s ON' : '○ Auto 15s OFF'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={16} />
            {loading ? 'Actualizando...' : 'Refrescar'}
          </button>
          <button type="button" className="btn btn-primary" onClick={onOpenCreateTenant}>
            <Plus size={16} />
            Crear Negocio
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Locales registrados</span>
          <strong className="kpi-value pa-tnum">{summary.total_tenants}</strong>
        </div>
        <div className="kpi-card kpi-green">
          <span className="kpi-label">En línea (0–90s)</span>
          <strong className="kpi-value pa-tnum">{summary.online_count}</strong>
        </div>
        <div className="kpi-card kpi-amber">
          <span className="kpi-label">Verificando (90–180s)</span>
          <strong className="kpi-value pa-tnum">{summary.verifying_count}</strong>
        </div>
        <div className="kpi-card kpi-red">
          <span className="kpi-label">Sin señal / Listener caído</span>
          <strong className="kpi-value pa-tnum">{summary.offline_count}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Trials / Activos</span>
          <strong className="kpi-value pa-tnum">
            {summary.active_trials + (summary.active_paid_count ?? 0)}
          </strong>
        </div>
        <div className="kpi-card kpi-warn">
          <span className="kpi-label">Morosos / Suspendidos</span>
          <strong className="kpi-value pa-tnum">
            {summary.past_due_count + summary.suspended_count}
          </strong>
        </div>
      </div>

      <div className="toolbar">
        <input
          type="search"
          className="search-input"
          placeholder="Buscar negocio o teléfono..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select value={hbFilter} onChange={(e) => setHbFilter(e.target.value as 'all' | HeartbeatState)}>
          <option value="all">Conexión: Todas</option>
          <option value="online">🟢 En línea</option>
          <option value="verifying">🟡 Verificando</option>
          <option value="offline">🔴 Sin señal / Listener caído</option>
        </select>

        <select
          value={subFilter}
          onChange={(e) => setSubFilter(e.target.value as 'all' | SubscriptionStatus)}
        >
          <option value="all">Suscripción: Todas</option>
          <option value="onboarding">Onboarding</option>
          <option value="trial">Prueba (Trial)</option>
          <option value="active">Activa</option>
          <option value="past_due">Moroso (Gracia)</option>
          <option value="suspended">Suspendida</option>
        </select>

        <div className="view-toggle">
          <button
            type="button"
            className={`toggle-btn ${viewMode === 'table' ? 'active' : ''}`}
            onClick={() => setViewMode('table')}
          >
            Tabla
          </button>
          <button
            type="button"
            className={`toggle-btn ${viewMode === 'cards' ? 'active' : ''}`}
            onClick={() => setViewMode('cards')}
          >
            Tarjetas
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <Store size={26} />
          </div>
          <p className="fw-bold">No hay locales que coincidan con los filtros actuales</p>
          <button type="button" className="btn btn-primary" onClick={onOpenCreateTenant}>
            <Plus size={16} />
            Crear negocio
          </button>
        </div>
      ) : viewMode === 'table' ? (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Negocio</th>
                <th>Teléfono Dueño</th>
                <th>Conexión Dueño</th>
                <th>Suscripción</th>
                <th>Fecha Fin</th>
                <th>Último Pago Recibido</th>
                <th className="text-right">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => {
                const hb = getHeartbeatLabel(t.heartbeat);
                const endIso = t.period_end || t.trial_ends_at;
                const daysLeft = getDaysRemaining(endIso);
                return (
                  <tr key={t.id}>
                    <td>
                      <div className="cell-main">{t.business_name}</div>
                      <div className="cell-sub mono">{t.id.slice(0, 8)}…</div>
                    </td>
                    <td className="mono">{t.owner_phone}</td>
                    <td>
                      <div className="hb-cell">
                        <span className={`traffic-dot dot-${hb.state}`} />
                        <div>
                          <div className="cell-main">{hb.label}</div>
                          <div className="cell-sub">
                            {hb.detail}
                            {t.heartbeat?.battery_pct != null && ` · 🔋${t.heartbeat.battery_pct}%`}
                            {t.heartbeat?.network_type && ` · ${t.heartbeat.network_type}`}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`badge badge-sub-${t.subscription_status}`}>
                        {ADMIN_SUBSCRIPTION_LABELS[t.subscription_status]}
                      </span>
                    </td>
                    <td>
                      <div className="cell-main">{formatDateLima(endIso)}</div>
                      {daysLeft !== null && (
                        <div className={`cell-sub ${daysLeft <= 2 ? 'text-danger' : ''}`}>
                          {daysLeft >= 0
                            ? `${daysLeft} d restantes`
                            : `vencido hace ${Math.abs(daysLeft)} d`}
                        </div>
                      )}
                    </td>
                    <td>
                      {t.last_payment ? (
                        <div>
                          <div className="cell-main pa-tnum">
                            {formatMoneyCents(t.last_payment.amount_cents, t.last_payment.currency)}{' '}
                            <span className={`pill-provider ${getProviderPillClass(t.last_payment.provider)}`}>
                              {formatProviderLabel(t.last_payment.provider)}
                            </span>
                          </div>
                          <div className="cell-sub">
                            {t.last_payment.sender_name || 'Sin remitente'} ·{' '}
                            {formatRelativeTime(t.last_payment.occurred_at_ms)}
                          </div>
                        </div>
                      ) : (
                        <span className="pa-muted">Sin pagos aún</span>
                      )}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => onSelectSubscription(t)}
                      >
                        Suscripción
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="cards-grid">
          {filtered.map((t) => {
            const hb = getHeartbeatLabel(t.heartbeat);
            const endIso = t.period_end || t.trial_ends_at;
            const daysLeft = getDaysRemaining(endIso);
            return (
              <article key={t.id} className="tenant-card">
                <div className="tenant-card-top">
                  <div>
                    <h3>{t.business_name}</h3>
                    <p className="pa-muted mono">{t.owner_phone}</p>
                  </div>
                  <span className={`badge badge-sub-${t.subscription_status}`}>
                    {ADMIN_SUBSCRIPTION_LABELS[t.subscription_status]}
                  </span>
                </div>

                <div className="tenant-card-hb">
                  <span className={`traffic-dot dot-${hb.state}`} />
                  <strong>{hb.label}</strong>
                  <span className="pa-muted">· {hb.detail}</span>
                  {t.heartbeat?.battery_pct != null && (
                    <span className="pa-muted">· 🔋 {t.heartbeat.battery_pct}%</span>
                  )}
                </div>

                <div className="tenant-card-meta">
                  <div>
                    <span className="info-label">Fin suscripción</span>
                    <div>
                      {formatDateLima(endIso)}
                      {daysLeft !== null && ` (${daysLeft}d)`}
                    </div>
                  </div>
                  <div>
                    <span className="info-label">Último cobro</span>
                    {t.last_payment ? (
                      <div className="pa-tnum">
                        <strong>
                          {formatMoneyCents(t.last_payment.amount_cents, t.last_payment.currency)}
                        </strong>{' '}
                        ({formatProviderLabel(t.last_payment.provider)}) —{' '}
                        {formatRelativeTime(t.last_payment.occurred_at_ms)}
                      </div>
                    ) : (
                      <div className="pa-muted">Sin pagos aún</div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary btn-full"
                  onClick={() => onSelectSubscription(t)}
                >
                  Gestionar Plan / Cobro Manual
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
