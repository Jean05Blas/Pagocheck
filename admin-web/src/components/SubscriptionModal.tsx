import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type {
  AdminTenantItem,
  SubscriptionAction,
  UpdateSubscriptionPayload,
} from '../types';
import {
  ADMIN_SUBSCRIPTION_LABELS,
  formatDateLima,
  getDaysRemaining,
} from '../utils/format';

interface SubscriptionModalProps {
  tenant: AdminTenantItem | null;
  onClose: () => void;
  onSubmit: (tenantId: string, payload: UpdateSubscriptionPayload) => Promise<void>;
}

export function SubscriptionModal({ tenant, onClose, onSubmit }: SubscriptionModalProps) {
  const [action, setAction] = useState<SubscriptionAction>('extend');
  const [days, setDays] = useState<number>(30);
  const [paymentRef, setPaymentRef] = useState('');
  const [planCode, setPlanCode] = useState('pilot_bodega_19');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (tenant) {
      setAction(tenant.subscription_status === 'suspended' ? 'reactivate' : 'extend');
      setDays(30);
      setPaymentRef('');
      setPlanCode('pilot_bodega_19');
      setNotes('');
      setError(null);
    }
  }, [tenant]);

  const currentEndIso = tenant?.period_end || tenant?.trial_ends_at || null;
  const daysLeft = getDaysRemaining(currentEndIso);

  const projectedEndIso = useMemo(() => {
    if (action === 'suspend') return null;
    const baseMs = currentEndIso ? Math.max(Date.now(), new Date(currentEndIso).getTime()) : Date.now();
    return new Date(baseMs + Math.max(1, days) * 86_400_000).toISOString();
  }, [action, currentEndIso, days]);

  if (!tenant) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if ((action === 'extend' || action === 'activate') && (!days || days < 1)) {
      setError('Ingresa una cantidad de días válida (>= 1).');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(tenant.id, {
        action,
        ...(action !== 'suspend' ? { days: Number(days) } : {}),
        ...(paymentRef.trim() ? { payment_ref: paymentRef.trim() } : {}),
        ...(planCode ? { plan_code: planCode } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error actualizando suscripción');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sub-modal-title">
      <div className="modal-card modal-card-lg">
        <div className="modal-header">
          <div>
            <h2 id="sub-modal-title">Gestionar Suscripción — {tenant.business_name}</h2>
            <p className="pa-muted">
              Dueño: {tenant.owner_phone} · Estado actual:{' '}
              <span className={`badge badge-sub-${tenant.subscription_status}`}>
                {ADMIN_SUBSCRIPTION_LABELS[tenant.subscription_status]}
              </span>
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        <div className="info-strip">
          <div>
            <span className="info-label">Vencimiento actual</span>
            <strong>{formatDateLima(currentEndIso)}</strong>
          </div>
          <div>
            <span className="info-label">Días restantes</span>
            <strong className="pa-tnum">{daysLeft !== null ? `${daysLeft} días` : 'Sin fecha'}</strong>
          </div>
          <div>
            <span className="info-label">Nueva fecha estimada</span>
            <strong>{projectedEndIso ? formatDateLima(projectedEndIso) : 'Cuenta suspendida'}</strong>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="form-stack">
          {error && <div className="alert alert-error">{error}</div>}

          <div className="segmented-tabs" role="tablist">
            <button
              type="button"
              className={`seg-btn ${action === 'extend' ? 'active' : ''}`}
              onClick={() => setAction('extend')}
            >
              + Extender / Renovar
            </button>
            <button
              type="button"
              className={`seg-btn ${action === 'activate' ? 'active' : ''}`}
              onClick={() => setAction('activate')}
            >
              Activar Plan
            </button>
            <button
              type="button"
              className={`seg-btn ${action === 'reactivate' ? 'active' : ''}`}
              onClick={() => setAction('reactivate')}
            >
              Reactivar Moroso
            </button>
            <button
              type="button"
              className={`seg-btn seg-danger ${action === 'suspend' ? 'active' : ''}`}
              onClick={() => setAction('suspend')}
            >
              Pausar / Suspender
            </button>
          </div>

          {action !== 'suspend' && (
            <>
              <div className="field">
                <span>Días a acreditar</span>
                <div className="chip-row">
                  {[7, 15, 30, 90, 365].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`chip ${days === preset ? 'chip-active' : ''}`}
                      onClick={() => setDays(preset)}
                    >
                      +{preset} días
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={730}
                    className="input-inline-days"
                    value={days}
                    onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <label className="field">
                  <span>Referencia cobro manual (Yape / Plin)</span>
                  <input
                    type="text"
                    placeholder="Ej. YAPE-987654 o PLIN-IBK-0412"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                  />
                </label>

                <label className="field">
                  <span>Plan</span>
                  <select value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
                    <option value="pilot_bodega_19">Bodega (S/ 19 / mes)</option>
                    <option value="pilot_negocio_39">Negocio (S/ 39 / mes)</option>
                    <option value="pilot_cortesia">Cortesía Piloto</option>
                  </select>
                </label>
              </div>
            </>
          )}

          <label className="field">
            <span>Notas internas (auditoría)</span>
            <input
              type="text"
              placeholder={
                action === 'suspend'
                  ? 'Ej. Falta de pago tras periodo de gracia'
                  : 'Ej. Confirmado abono Yape en cuenta operador'
              }
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancelar
            </button>
            <button
              type="submit"
              className={`btn ${action === 'suspend' ? 'btn-danger' : 'btn-primary'}`}
              disabled={submitting}
            >
              {submitting
                ? 'Aplicando...'
                : action === 'suspend'
                  ? 'Suspender cuenta'
                  : `Confirmar (+${days} días)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
