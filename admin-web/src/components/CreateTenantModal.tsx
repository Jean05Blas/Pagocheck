import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { CreateTenantPayload } from '../types';

interface CreateTenantModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (payload: CreateTenantPayload) => Promise<void>;
}

export function CreateTenantModal({ open, onClose, onCreate }: CreateTenantModalProps) {
  const [businessName, setBusinessName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [pin, setPin] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = businessName.trim();
    const trimmedPhone = ownerPhone.trim().replace(/\s+/g, '');
    const trimmedPin = pin.trim();
    const trimmedDoc = docNumber.trim();

    if (trimmedName.length < 2) {
      setError('Ingresa el nombre del negocio (mínimo 2 caracteres).');
      return;
    }
    if (!/^\+?\d{9,15}$/.test(trimmedPhone)) {
      setError('Ingresa un celular válido (ej. 987654321).');
      return;
    }
    if (!/^\d{4}$/.test(trimmedPin)) {
      setError('El PIN del dueño debe tener exactamente 4 dígitos.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        business_name: trimmedName,
        owner_phone: trimmedPhone,
        pin: trimmedPin,
        ...(trimmedDoc ? { doc_number: trimmedDoc } : {}),
      });
      setBusinessName('');
      setOwnerPhone('');
      setPin('');
      setDocNumber('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el negocio.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-tenant-title"
    >
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="create-tenant-title">Crear Negocio</h2>
            <p className="pa-muted">
              Crea el negocio con sucursal y caja principal en estado inicial.
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="form-stack">
          {error && <div className="alert alert-error">{error}</div>}

          <label className="field">
            <span>Nombre del negocio *</span>
            <input
              type="text"
              placeholder="Ej. Bodega Doña Rosa"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              required
              autoFocus
            />
          </label>

          <div className="form-grid-2">
            <label className="field">
              <span>Celular del dueño *</span>
              <input
                type="tel"
                placeholder="987 654 321"
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                required
              />
            </label>

            <label className="field">
              <span>PIN de seguridad (4 dígitos) *</span>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="1234"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                required
              />
            </label>
          </div>

          <label className="field">
            <span>RUC o DNI (opcional)</span>
            <input
              type="text"
              placeholder="10456789012"
              value={docNumber}
              onChange={(e) => setDocNumber(e.target.value)}
            />
          </label>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creando...' : 'Crear negocio'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
