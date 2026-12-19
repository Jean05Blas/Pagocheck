import { useMemo, useState, type FormEvent } from 'react';
import { Play, RefreshCw, UploadCloud } from 'lucide-react';
import type {
  CreateRegexRulePayload,
  PaymentProvider,
  RegexGroupsMap,
  RegexRuleItem,
  TestRegexPayload,
  TestRegexResponse,
} from '../types';
import {
  formatMoneyCents,
  formatProviderLabel,
  getProviderPillClass,
  PROVIDER_OPTIONS,
} from '../utils/format';

interface RegexViewProps {
  version: number;
  rules: RegexRuleItem[];
  loading: boolean;
  onRefresh: () => void;
  onCreateRule: (payload: CreateRegexRulePayload) => Promise<void>;
  onTestRegex: (payload: TestRegexPayload) => Promise<TestRegexResponse>;
}

const SAMPLE_NOTIFICATIONS: Array<{
  label: string;
  provider: PaymentProvider;
  title: string;
  text: string;
}> = [
  {
    label: 'Yape + Cód. Seguridad',
    provider: 'yape',
    title: 'Yape!',
    text: 'Juan Pérez te envió un pago por S/ 25.50. El cód. de seguridad es: 482',
  },
  {
    label: 'Plin Interbank',
    provider: 'plin_ibk',
    title: 'Interbank',
    text: 'Recibiste un Plin de María Torres por S/ 14.00',
  },
  {
    label: 'Plin BBVA',
    provider: 'plin_bbva',
    title: 'BBVA Perú',
    text: 'Carlos Mendoza te envió un Plin por S/ 89.90',
  },
  {
    label: 'Plin BCP',
    provider: 'plin_bcp',
    title: 'Banca Móvil BCP',
    text: 'Ana Quispe te envió un Plin por S/ 32.00',
  },
  {
    label: 'Yape Resumen Agrupado',
    provider: 'yape',
    title: 'Yape',
    text: 'Tienes 3 Yapes nuevos por revisar',
  },
];

export function RegexView({
  version,
  rules,
  loading,
  onRefresh,
  onCreateRule,
  onTestRegex,
}: RegexViewProps) {
  const [providerFilter, setProviderFilter] = useState<'all' | string>('all');

  const [provider, setProvider] = useState<PaymentProvider>('yape');
  const [packageName, setPackageName] = useState('com.bcp.innovacxion.yapeapp');
  const [pattern, setPattern] = useState(
    '(?i)^(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+un\\s+pago\\s+por\\s+S/\\s*(?P<amount>[0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?).*?c[oó]d\\.?\\s*(?:de\\s*)?seguridad\\s*(?:es)?[:\\s]+(?P<security_code>[0-9]{3})',
  );
  const [senderGroup, setSenderGroup] = useState('sender');
  const [amountGroup, setAmountGroup] = useState('amount');
  const [secCodeGroup, setSecCodeGroup] = useState('security_code');
  const [priority, setPriority] = useState(100);
  const [isActive, setIsActive] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  const [testTitle, setTestTitle] = useState('Yape!');
  const [testText, setTestText] = useState(SAMPLE_NOTIFICATIONS[0].text);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestRegexResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const filteredRules = useMemo(() => {
    return rules.filter((r) => (providerFilter === 'all' ? true : r.provider === providerFilter));
  }, [rules, providerFilter]);

  const buildGroupsMap = (): RegexGroupsMap => {
    const parseGroup = (val: string): number | string | undefined => {
      const t = val.trim();
      if (!t) return undefined;
      return /^\d+$/.test(t) ? Number(t) : t;
    };
    const map: RegexGroupsMap = {};
    const a = parseGroup(amountGroup);
    const s = parseGroup(senderGroup);
    const c = parseGroup(secCodeGroup);
    if (a !== undefined) map.amount = a;
    if (s !== undefined) map.sender = s;
    if (c !== undefined) map.security_code = c;
    return map;
  };

  const handleProviderChange = (nextProvider: PaymentProvider) => {
    setProvider(nextProvider);
    const found = PROVIDER_OPTIONS.find((p) => p.value === nextProvider);
    if (found) setPackageName(found.defaultPackage);
  };

  const loadRuleIntoEditor = (rule: RegexRuleItem) => {
    setProvider((rule.provider as PaymentProvider) || 'yape');
    setPackageName(rule.package_name);
    setPattern(rule.pattern);
    setAmountGroup(rule.groups_map?.amount != null ? String(rule.groups_map.amount) : '');
    setSenderGroup(rule.groups_map?.sender != null ? String(rule.groups_map.sender) : '');
    setSecCodeGroup(
      rule.groups_map?.security_code != null ? String(rule.groups_map.security_code) : '',
    );
    setPriority(rule.priority);
    setIsActive(rule.is_active);
    setTestResult(null);
    setTestError(null);
  };

  const handleRunTest = async () => {
    setTestError(null);
    setTestResult(null);
    if (!pattern.trim() || !testText.trim()) {
      setTestError('Debes ingresar un patrón Regex y un texto de notificación para probar.');
      return;
    }
    setTesting(true);
    try {
      const res = await onTestRegex({
        pattern: pattern.trim(),
        groups_map: buildGroupsMap(),
        provider,
        text: testText,
        ...(testTitle.trim() ? { title: testTitle.trim() } : {}),
      });
      setTestResult(res);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Error al probar regex en backend');
    } finally {
      setTesting(false);
    }
  };

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    setPublishFeedback(null);
    if (!pattern.trim() || !packageName.trim()) {
      setPublishFeedback({ type: 'err', msg: 'Completa el package_name y el patrón regex.' });
      return;
    }
    setPublishing(true);
    try {
      await onCreateRule({
        provider,
        package_name: packageName.trim(),
        pattern: pattern.trim(),
        groups_map: buildGroupsMap(),
        priority: Number(priority) || 50,
        is_active: isActive,
      });
      setPublishFeedback({
        type: 'ok',
        msg: 'Nueva regla publicada correctamente. Los dispositivos sincronizarán la versión actualizada.',
      });
    } catch (err) {
      setPublishFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'No se pudo publicar la regla.',
      });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <section className="page-section">
      <div className="section-header">
        <div>
          <h1>Editor y Probador de Regex Remotas</h1>
          <p className="pa-muted">
            Versión actual de reglas: <strong>v{version}</strong> · Evalúa expresiones RE2 antes de publicarlas.
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={16} />
          {loading ? 'Cargando...' : 'Actualizar reglas'}
        </button>
      </div>

      <div className="regex-workspace">
        <div className="regex-column">
          <div className="panel-card">
            <h2>1. Probador en Vivo</h2>
            <p className="pa-muted">
              Pega una notificación real de Yape o Plin para verificar monto, pagador y código antes de publicar.
            </p>

            <div className="chip-row">
              {SAMPLE_NOTIFICATIONS.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  className="chip"
                  onClick={() => {
                    handleProviderChange(sample.provider);
                    setTestTitle(sample.title);
                    setTestText(sample.text);
                    setTestResult(null);
                  }}
                >
                  {sample.label}
                </button>
              ))}
            </div>

            <div className="form-stack">
              <label className="field">
                <span>Título notificación (opcional)</span>
                <input
                  type="text"
                  value={testTitle}
                  onChange={(e) => setTestTitle(e.target.value)}
                  placeholder="Confirmación de Pago"
                />
              </label>

              <label className="field">
                <span>Texto de notificación de ejemplo *</span>
                <textarea
                  rows={3}
                  value={testText}
                  onChange={(e) => setTestText(e.target.value)}
                  placeholder="Juan Pérez te envió un pago por S/ 25.50..."
                />
              </label>

              <button
                type="button"
                className="btn btn-primary"
                onClick={handleRunTest}
                disabled={testing}
              >
                <Play size={16} />
                {testing ? 'Evaluando en servidor...' : 'Probar Regex en Vivo'}
              </button>

              {testError && <div className="alert alert-error">{testError}</div>}

              {testResult && (
                <div className={`test-result-box ${testResult.matched ? 'match-ok' : 'match-fail'}`}>
                  <div className="test-result-header">
                    <strong>
                      {testResult.matched ? '✅ Coincidencia válida (MATCH)' : '❌ Sin coincidencia'}
                    </strong>
                    {testResult.is_grouped_summary && (
                      <span className="badge badge-sub-past_due">Resumen agrupado</span>
                    )}
                  </div>

                  {testResult.error && <p className="text-danger">{testResult.error}</p>}

                  {testResult.matched && (
                    <div className="extracted-grid">
                      <div>
                        <span className="info-label">Monto</span>
                        <strong className="extracted-value pa-tnum">
                          {formatMoneyCents(testResult.amount_cents)}
                        </strong>
                      </div>
                      <div>
                        <span className="info-label">Pagador</span>
                        <strong className="extracted-value">
                          {testResult.sender_name || '—'}
                        </strong>
                      </div>
                      <div>
                        <span className="info-label">Código seg. (solo visual)</span>
                        <strong className="extracted-value mono">
                          {testResult.security_code || 'No incluido'}
                        </strong>
                      </div>
                    </div>
                  )}

                  {testResult.groups && Object.keys(testResult.groups).length > 0 && (
                    <details className="raw-groups">
                      <summary>Ver grupos capturados</summary>
                      <pre>{JSON.stringify(testResult.groups, null, 2)}</pre>
                    </details>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="panel-card">
            <h2>2. Publicar Nueva Versión de Regla</h2>
            <form onSubmit={handlePublish} className="form-stack">
              {publishFeedback && (
                <div
                  className={`alert ${
                    publishFeedback.type === 'ok' ? 'alert-success' : 'alert-error'
                  }`}
                >
                  {publishFeedback.msg}
                </div>
              )}

              <div className="form-grid-2">
                <label className="field">
                  <span>Proveedor</span>
                  <select
                    value={provider}
                    onChange={(e) => handleProviderChange(e.target.value as PaymentProvider)}
                  >
                    {PROVIDER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label} ({opt.value})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Android package_name</span>
                  <input
                    type="text"
                    className="mono"
                    value={packageName}
                    onChange={(e) => setPackageName(e.target.value)}
                    required
                  />
                </label>
              </div>

              <label className="field">
                <span>Patrón Regex (compatible RE2)</span>
                <textarea
                  rows={3}
                  className="mono"
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  required
                />
              </label>

              <div className="form-grid-4">
                <label className="field">
                  <span>Grupo Monto</span>
                  <input
                    type="text"
                    value={amountGroup}
                    onChange={(e) => setAmountGroup(e.target.value)}
                    placeholder="amount o 2"
                  />
                </label>
                <label className="field">
                  <span>Grupo Pagador</span>
                  <input
                    type="text"
                    value={senderGroup}
                    onChange={(e) => setSenderGroup(e.target.value)}
                    placeholder="sender o 1"
                  />
                </label>
                <label className="field">
                  <span>Grupo Código</span>
                  <input
                    type="text"
                    value={secCodeGroup}
                    onChange={(e) => setSecCodeGroup(e.target.value)}
                    placeholder="security_code o 3"
                  />
                </label>
                <label className="field">
                  <span>Prioridad</span>
                  <input
                    type="number"
                    value={priority}
                    onChange={(e) => setPriority(Number(e.target.value) || 0)}
                  />
                </label>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>Publicar como regla activa inmediatamente</span>
              </label>

              <button type="submit" className="btn btn-primary" disabled={publishing}>
                <UploadCloud size={16} />
                {publishing ? 'Publicando...' : 'Publicar Regla Remota'}
              </button>
            </form>
          </div>
        </div>

        <div className="panel-card">
          <div className="panel-card-header">
            <h2>Reglas por Proveedor ({filteredRules.length})</h2>
            <select value={providerFilter} onChange={(e) => setProviderFilter(e.target.value)}>
              <option value="all">Todos los bancos / apps</option>
              {PROVIDER_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="rules-list">
            {filteredRules.map((rule) => (
              <article key={rule.id} className="rule-item">
                <div className="rule-item-head">
                  <div className="rule-badges">
                    <span className={`pill-provider ${getProviderPillClass(rule.provider)}`}>
                      {formatProviderLabel(rule.provider)}
                    </span>
                    <span className="badge badge-neutral">v{rule.version}</span>
                    <span className="badge badge-neutral">Prio {rule.priority}</span>
                    <span
                      className={`badge ${
                        rule.is_active ? 'badge-sub-active' : 'badge-sub-suspended'
                      }`}
                    >
                      {rule.is_active ? 'Activa' : 'Inactiva'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => loadRuleIntoEditor(rule)}
                  >
                    Cargar en editor
                  </button>
                </div>

                <div className="cell-sub mono">{rule.package_name}</div>
                <pre className="regex-code">{rule.pattern}</pre>
                <div className="cell-sub">
                  groups_map: <code className="mono">{JSON.stringify(rule.groups_map)}</code>
                </div>
              </article>
            ))}

            {filteredRules.length === 0 && (
              <div className="empty-state">No hay reglas para este proveedor.</div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
