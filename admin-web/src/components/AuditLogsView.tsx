import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AdminTenantItem, AuditLogItem } from '../types';
import { formatDateTimeLima } from '../utils/format';

interface AuditLogsViewProps {
  logs: AuditLogItem[];
  total?: number;
  tenants: AdminTenantItem[];
  loading: boolean;
  selectedTenantId: string;
  selectedAction: string;
  limit: number;
  offset: number;
  onChangeTenantId: (tenantId: string) => void;
  onChangeAction: (action: string) => void;
  onChangePage: (nextOffset: number) => void;
  onRefresh: () => void;
}

const ACTION_PRESETS = [
  { label: 'Todas', value: '' },
  { label: 'Suscripciones', value: 'subscription' },
  { label: 'Supresiones', value: 'suppressed' },
  { label: 'Revocaciones', value: 'revoked' },
  { label: 'Reglas Regex', value: 'regex' },
  { label: 'Creación Negocio', value: 'tenant_created' },
];

export function AuditLogsView({
  logs,
  total,
  tenants,
  loading,
  selectedTenantId,
  selectedAction,
  limit,
  offset,
  onChangeTenantId,
  onChangeAction,
  onChangePage,
  onRefresh,
}: AuditLogsViewProps) {
  const [localSearch, setLocalSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | number | null>(null);

  const tenantMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tenants) {
      map.set(t.id, t.business_name);
    }
    return map;
  }, [tenants]);

  const visibleLogs = useMemo(() => {
    const q = localSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((log) => {
      const biz = log.business_name || (log.tenant_id ? tenantMap.get(log.tenant_id) : '') || '';
      const meta = log.metadata ? JSON.stringify(log.metadata) : '';
      return (
        log.action.toLowerCase().includes(q) ||
        (log.actor_id ?? '').toLowerCase().includes(q) ||
        log.actor_type.toLowerCase().includes(q) ||
        biz.toLowerCase().includes(q) ||
        meta.toLowerCase().includes(q)
      );
    });
  }, [logs, localSearch, tenantMap]);

  return (
    <section className="page-section">
      <div className="section-header">
        <div>
          <h1>Logs de Auditoría</h1>
          <p className="pa-muted">
            Historial de cambios de plan, revocaciones, publicación de regex y eventos críticos del sistema.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={16} />
          {loading ? 'Consultando...' : 'Refrescar logs'}
        </button>
      </div>

      <div className="toolbar">
        <select value={selectedTenantId} onChange={(e) => onChangeTenantId(e.target.value)}>
          <option value="">Todos los negocios</option>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.business_name}
            </option>
          ))}
        </select>

        <input
          type="text"
          placeholder="Filtrar acción (ej. subscription, regex, revoked)"
          value={selectedAction}
          onChange={(e) => onChangeAction(e.target.value)}
        />

        <input
          type="search"
          className="search-input"
          placeholder="Buscar en actor o metadata..."
          value={localSearch}
          onChange={(e) => setLocalSearch(e.target.value)}
        />
      </div>

      <div className="chip-row">
        {ACTION_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={`chip ${selectedAction === preset.value ? 'chip-active' : ''}`}
            onClick={() => onChangeAction(preset.value)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Fecha (Lima)</th>
              <th>Negocio / Tenant</th>
              <th>Acción</th>
              <th>Actor</th>
              <th>IP</th>
              <th>Detalle / Metadata</th>
            </tr>
          </thead>
          <tbody>
            {visibleLogs.map((log) => {
              const bizName =
                log.business_name || (log.tenant_id ? tenantMap.get(log.tenant_id) : null);
              const isExpanded = expandedId === log.id;
              return (
                <tr key={log.id}>
                  <td className="mono">{formatDateTimeLima(log.created_at)}</td>
                  <td>
                    {bizName ? (
                      <>
                        <div className="cell-main">{bizName}</div>
                        <div className="cell-sub mono">{log.tenant_id?.slice(0, 8)}…</div>
                      </>
                    ) : (
                      <span className="pa-muted">{log.tenant_id || 'Global / Sistema'}</span>
                    )}
                  </td>
                  <td>
                    <span className="badge badge-neutral mono">{log.action}</span>
                  </td>
                  <td>
                    <div className="cell-main">{log.actor_type}</div>
                    {log.actor_id && <div className="cell-sub mono">{log.actor_id}</div>}
                  </td>
                  <td className="mono">{log.ip || '—'}</td>
                  <td>
                    {log.metadata && Object.keys(log.metadata).length > 0 ? (
                      <div>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => setExpandedId(isExpanded ? null : log.id)}
                        >
                          {isExpanded ? 'Ocultar JSON' : 'Ver metadata'}
                        </button>
                        {isExpanded && (
                          <pre className="meta-json">{JSON.stringify(log.metadata, null, 2)}</pre>
                        )}
                      </div>
                    ) : (
                      <span className="pa-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {visibleLogs.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center pa-muted">
                  No se encontraron registros de auditoría con los filtros seleccionados.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="pagination-bar">
        <span className="pa-muted">
          Mostrando {visibleLogs.length} registros (offset {offset}
          {typeof total === 'number' ? ` de ${total}` : ''})
        </span>
        <div className="row-actions">
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={offset <= 0 || loading}
            onClick={() => onChangePage(Math.max(0, offset - limit))}
          >
            ← Anterior
          </button>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={logs.length < limit || loading}
            onClick={() => onChangePage(offset + limit)}
          >
            Siguiente →
          </button>
        </div>
      </div>
    </section>
  );
}
