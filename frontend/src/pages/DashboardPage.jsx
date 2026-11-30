import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { checkBackendHealth, checkGatewayHealth, BACKEND_URL, GATEWAY_URL } from '../api/health.js';
import { listApis, getVersionsForApi } from '../api/apis.js';
import { getReportsForVersion } from '../api/compatibility.js';
import { getRulesForReport } from '../api/rules.js';
import StatusBadge from '../components/common/StatusBadge.jsx';
import PageHeader from '../components/layout/PageHeader.jsx';
import ErrorBanner from '../components/common/ErrorBanner.jsx';
import {
  RefreshIcon,
  CheckCircleIcon,
  AlertTriangleIcon,
  XCircleIcon,
  ApiLayersIcon,
  ArrowRightIcon,
} from '../components/common/Icons.jsx';

/**
 * DashboardPage  /
 * Overview of service health + registered APIs + summary stats.
 */
export default function DashboardPage() {
  const navigate = useNavigate();

  // Service health state
  const [backendResult,  setBackendResult]  = useState(null);
  const [gatewayResult,  setGatewayResult]  = useState(null);
  const [healthLoading,  setHealthLoading]  = useState(false);
  const [lastChecked,    setLastChecked]    = useState(null);

  // API & pipeline stats state
  const [apis,        setApis]        = useState([]);
  const [versionsMap, setVersionsMap] = useState({});  // apiId -> ApiVersionResponse[]
  const [reportCount, setReportCount] = useState(0);
  const [ruleStats,   setRuleStats]   = useState({ total: 0, approved: 0 });
  const [apiError,    setApiError]    = useState(null);

  // -- Health checks ------------------------------------------

  const runHealthChecks = useCallback(async () => {
    setHealthLoading(true);
    const [backend, gateway] = await Promise.all([
      checkBackendHealth(),
      checkGatewayHealth(),
    ]);
    setBackendResult(backend);
    setGatewayResult(gateway);
    setLastChecked(new Date().toLocaleTimeString());
    setHealthLoading(false);
  }, []);

  useEffect(() => { runHealthChecks(); }, [runHealthChecks]);

  // -- API, Reports & Rules stats ------------------------------

  useEffect(() => {
    (async () => {
      try {
        const data = await listApis();
        setApis(data);
        const vmap = {};
        await Promise.all(data.map(async api => {
          try {
            vmap[api.id] = await getVersionsForApi(api.id);
          } catch { vmap[api.id] = []; }
        }));
        setVersionsMap(vmap);

        // Fetch unique reports and rules counts across versions
        const allVers = Object.values(vmap).flat();
        const reportMap = {};
        await Promise.all(allVers.map(async v => {
          try {
            const reps = await getReportsForVersion(v.id);
            reps.forEach(r => { reportMap[r.id] = r; });
          } catch { /* no reports */ }
        }));
        const reportIds = Object.keys(reportMap);
        setReportCount(reportIds.length);

        const ruleMap = {};
        await Promise.all(reportIds.map(async rid => {
          try {
            const rules = await getRulesForReport(Number(rid));
            rules.forEach(rule => { ruleMap[rule.id] = rule; });
          } catch { /* no rules */ }
        }));
        const allRules = Object.values(ruleMap);
        setRuleStats({
          total: allRules.length,
          approved: allRules.filter(r => r.ruleStatus === 'APPROVED').length,
        });
      } catch (err) {
        setApiError(err.message);
      }
    })();
  }, []);

  const allUp  = backendResult?.ok && gatewayResult?.ok;
  const anyDown = (backendResult && !backendResult.ok) || (gatewayResult && !gatewayResult.ok);

  const totalVersions = Object.values(versionsMap).reduce((s, v) => s + v.length, 0);

  return (
    <div className="page">
      <PageHeader
        title="Dashboard"
        subtitle="System overview, live service health, and transformation pipeline"
        actions={
          <button id="dashboard-refresh-btn" className="btn btn-secondary" onClick={runHealthChecks} disabled={healthLoading}>
            <RefreshIcon size={15} spinning={healthLoading} />
            {healthLoading ? 'Checking…' : 'Refresh Health'}
          </button>
        }
      />

      {/* -- Status banner -- */}
      {!healthLoading && (backendResult || gatewayResult) && (
        <div className={`status-banner ${allUp ? 'banner-up' : anyDown ? 'banner-down' : 'banner-partial'}`}>
          <span className="banner-inline">
            {allUp ? <CheckCircleIcon size={16} /> : anyDown ? <AlertTriangleIcon size={16} /> : <RefreshIcon size={16} spinning />}
            <span>
              {allUp ? 'All core services operational' : anyDown ? 'One or more services unavailable' : 'Checking service status…'}
            </span>
          </span>
          {lastChecked && <span className="last-checked">Last checked: {lastChecked}</span>}
        </div>
      )}

      {/* -- Summary stats -- */}
      <div className="stats-row">
        <div className="stat-card stat-card--clickable" onClick={() => navigate('/apis')} role="button" tabIndex={0}>
          <span className="stat-num">{apis.length}</span>
          <span className="stat-label">Registered APIs</span>
        </div>
        <div className="stat-card stat-card--clickable" onClick={() => navigate('/apis')} role="button" tabIndex={0}>
          <span className="stat-num">{totalVersions}</span>
          <span className="stat-label">API Versions</span>
        </div>
        <div className="stat-card stat-card--clickable" onClick={() => navigate('/analysis')} role="button" tabIndex={0}>
          <span className="stat-num">{reportCount}</span>
          <span className="stat-label">Compatibility Reports</span>
        </div>
        <div className="stat-card stat-card--clickable" onClick={() => navigate('/rules')} role="button" tabIndex={0}>
          <span className="stat-num">{ruleStats.approved}<span className="stat-denom">/{ruleStats.total}</span></span>
          <span className="stat-label">Approved Rules</span>
        </div>
      </div>

      {/* -- Quick workflow pipeline -- */}
      <section className="section">
        <div className="pipeline-strip">
          <div className="pipeline-step" onClick={() => navigate('/apis')} role="button" tabIndex={0}>
            <span className="pipeline-num">1</span>
            <span>Register &amp; Analyze Schemas</span>
          </div>
          <ArrowRightIcon size={14} />
          <div className="pipeline-step" onClick={() => navigate('/analysis')} role="button" tabIndex={0}>
            <span className="pipeline-num">2</span>
            <span>Ollama Semantic Matching</span>
          </div>
          <ArrowRightIcon size={14} />
          <div className="pipeline-step" onClick={() => navigate('/rules')} role="button" tabIndex={0}>
            <span className="pipeline-num">3</span>
            <span>Approve Rules</span>
          </div>
          <ArrowRightIcon size={14} />
          <div className="pipeline-step" onClick={() => navigate('/tester')} role="button" tabIndex={0}>
            <span className="pipeline-num">4</span>
            <span>Test &amp; Proxy via :3001</span>
          </div>
        </div>
      </section>

      {/* -- Service health cards -- */}
      <section className="section">
        <h2 className="section-title">Service Health</h2>
        <div className="cards-grid">
          <ServiceCard name="Spring Boot Backend" url={BACKEND_URL}
            healthUrl={`${BACKEND_URL}/api/health`} result={backendResult} loading={healthLoading} />
          <ServiceCard name="Node.js Gateway" url={GATEWAY_URL}
            healthUrl={`${GATEWAY_URL}/health`} result={gatewayResult} loading={healthLoading} />
          <div className="service-card card-up">
            <div className="card-header">
              <span className="service-icon service-icon--up"><CheckCircleIcon size={18} /></span>
              <h2 className="service-name">React Dashboard</h2>
              <span className="badge badge-up">UP</span>
            </div>
            <div className="card-body">
              <div className="info-row"><span className="label">URL</span><span className="value">http://localhost:5173</span></div>
              <div className="info-row"><span className="label">Proxy</span><span className="value">POST {GATEWAY_URL}/proxy/:api/:version</span></div>
            </div>
          </div>
        </div>
      </section>

      {/* -- Registered APIs -- */}
      <section className="section">
        <div className="section-header">
          <h2 className="section-title">Registered APIs</h2>
          <button className="btn btn-primary" onClick={() => navigate('/apis')}>Manage APIs</button>
        </div>
        <ErrorBanner message={apiError} />
        {apis.length === 0 && !apiError ? (
          <p className="muted-text">
            No APIs registered yet.{' '}
            <button className="link-btn" onClick={() => navigate('/apis')}>
              Register one <ArrowRightIcon size={12} />
            </button>
          </p>
        ) : (
          <div className="cards-grid">
            {apis.map(api => (
              <div key={api.id} className="api-card" onClick={() => navigate(`/apis/${api.id}`)} role="button" tabIndex={0}>
                <div className="api-card-header">
                  <span className="api-card-icon"><ApiLayersIcon size={18} /></span>
                  <h3 className="api-card-name">{api.name}</h3>
                  <span className="api-card-badge">{api.versionCount} version{api.versionCount !== 1 ? 's' : ''}</span>
                </div>
                {api.description && <p className="api-card-desc">{api.description}</p>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ServiceCard({ name, url, healthUrl, result, loading }) {
  return (
    <div className={`service-card ${result?.ok ? 'card-up' : loading ? 'card-loading' : 'card-down'}`}>
      <div className="card-header">
        <span className={`service-icon ${result?.ok ? 'service-icon--up' : loading ? '' : 'service-icon--down'}`}>
          {result?.ok ? <CheckCircleIcon size={18} /> : loading ? <RefreshIcon size={18} spinning /> : <XCircleIcon size={18} />}
        </span>
        <h2 className="service-name">{name}</h2>
        <StatusBadge ok={result?.ok} loading={loading} />
      </div>
      <div className="card-body">
        <div className="info-row">
          <span className="label">URL</span>
          <a href={url} target="_blank" rel="noreferrer" className="value link">{url}</a>
        </div>
        <div className="info-row">
          <span className="label">Health</span>
          <a href={healthUrl} target="_blank" rel="noreferrer" className="value link">{healthUrl}</a>
        </div>
        {result?.data && (
          <div className="response-block">
            <span className="label">Response</span>
            <pre className="json-pre">{JSON.stringify(result.data, null, 2)}</pre>
          </div>
        )}
        {result?.error && (
          <div className="error-block">
            <span className="label">Error</span>
            <span className="error-msg">{result.error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
