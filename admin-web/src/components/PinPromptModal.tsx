import { useState, type FormEvent } from 'react';
import { KeyRound, X } from 'lucide-react';

interface PinPromptModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (pin: string) => Promise<void>;
}

export function PinPromptModal({
  open,
  title,
  description,
  confirmLabel = 'Confirmar con PIN',
  danger = false,
  onClose,
  onConfirm,
}: PinPromptModalProps) {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{4}$/.test(pin)) {
      setError('Ingresa tu PIN de exactamente 4 dígitos.');
      return;
    }
    setSubmitting(true);
    try {
      await onConfirm(pin);
      setPin('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN incorrecto o acción rechazada.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-prompt-title"
    >
      <div className="modal-card">
        <div className="modal-header">
          <div className="pa-modal-title-row">
            <span className="pa-icon-badge pa-icon-indigo">
              <KeyRound size={20} />
            </span>
            <div>
              <h2 id="pin-prompt-title">{title}</h2>
              <p className="pa-muted">{description}</p>
            </div>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="form-stack">
          {error && <div className="alert alert-error">{error}</div>}

          <label className="field">
            <span>PIN de seguridad (4 dígitos)</span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              placeholder="••••"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              required
              autoFocus
            />
          </label>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancelar
            </button>
            <button
              type="submit"
              className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
              disabled={submitting}
            >
              {submitting ? 'Verificando...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
