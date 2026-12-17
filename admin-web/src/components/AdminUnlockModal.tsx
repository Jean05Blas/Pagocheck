import { useState, type FormEvent } from 'react';

interface AdminUnlockModalProps {
  open: boolean;
  onClose: () => void;
  onUnlock: (adminKey: string) => Promise<void>;
}

export function AdminUnlockModal({ open, onClose, onUnlock }: AdminUnlockModalProps) {
  const [adminKey, setAdminKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!adminKey.trim()) {
      setError('Ingresa tu Admin Key.');
      return;
    }
    setSubmitting(true);
    try {
      await onUnlock(adminKey.trim());
      setAdminKey('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin Key inválida.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="admin-unlock-title">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="admin-unlock-title">Desbloquear Modo Admin / Operador</h2>
            <p className="muted">
              Habilita Monitor Global, Suscripciones, Editor Regex y Auditoría dentro de tu portal.
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="form-stack">
          {error && <div className="alert alert-error">{error}</div>}

          <label className="field">
            <span>Admin Key</span>
            <input
              type="password"
              className="mono"
              placeholder="Clave maestra del operador"
              value={adminKey}
              onChange={(e) => setAdminKey(e.target.value)}
              required
              autoFocus
            />
          </label>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Validando...' : 'Desbloquear Admin'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
