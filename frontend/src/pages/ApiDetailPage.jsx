import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getApi, getVersionsForApi, getEndpointsForVersion,
  analyzeEndpointSchema, runNlpOnEndpoint, getEndpointSchema,
} from '../api/apis.js';
import PageHeader from '../components/layout/PageHeader.jsx';
import RegisterVersionForm from '../components/apis/RegisterVersionForm.jsx';
import RegisterEndpointForm from '../components/apis/RegisterEndpointForm.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import ErrorBanner from '../components/common/ErrorBanner.jsx';
import JsonBlock from '../components/common/JsonBlock.jsx';
import {
  ArrowLeftIcon,
  PlusIcon,
  CloseIcon,
  SparklesIcon,
  CheckIcon,
} from '../components/common/Icons.jsx';

/**
 * ApiDetailPage  /apis/:apiId
 * Shows API details, versions, endpoints, and extracted schema fields.
 */
export default function ApiDetailPage() {
  const { apiId }  = useParams();
  const navigate   = useNavigate();

  const [api,       setApi]       = useState(null);
  const [versions,  setVersions]  = useState([]);
  const [endpoints, setEndpoints] = useState({});   // versionId -> EndpointResponse[]
  const [schema,    setSchema]    = useState({});   // endpointId -> SchemaFieldResponse[]
  const [loading,   setLoading]   = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [actionError, setActionError] = useState(null);

  const [showVerForm,  setShowVerForm]  = useState(false);
  const [activeVer,    setActiveVer]    = useState(null);
  const [busyEp,       setBusyEp]       = useState({});
  const [doneEp,       setDoneEp]       = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [apiData, versionData] = await Promise.all([
        getApi(Number(apiId)),
        getVersionsForApi(Number(apiId)),
      ]);
      setApi(apiData);
      setVersions(versionData);

      const epMap = {};
      await Promise.all(versionData.map(async v => {
        try { epMap[v.id] = await getEndpointsForVersion(v.id); }
        catch { epMap[v.id] = []; }
      }));
      setEndpoints(epMap);

      // Load already-persisted schema fields for each endpoint
      const allEps = Object.values(epMap).flat();
      const schemaMap = {};
      await Promise.all(allEps.map(async ep => {
        try {
          const fields = await getEndpointSchema(ep.id);
          if (fields && fields.length > 0) schemaMap[ep.id] = fields;
        } catch { /* not analyzed yet */ }
      }));
      setSchema(schemaMap);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, [apiId]);

  useEffect(() => { load(); }, [load]);

  const handleNewVersion = (v) => {
    setVersions(prev => [...prev, v]);
    setEndpoints(prev => ({ ...prev, [v.id]: [] }));
    setShowVerForm(false);
  };

  const handleNewEndpoint = (ep) => {
    setEndpoints(prev => ({
      ...prev,
      [ep.apiVersionId]: [...(prev[ep.apiVersionId] || []), ep],
    }));
    setActiveVer(null);
  };

  const handleAnalyze = async (epId) => {
    setActionError(null);
    setBusyEp(prev => ({ ...prev, [epId]: 'analyze' }));
    try {
      await analyzeEndpointSchema(epId);
      await runNlpOnEndpoint(epId);
      const fields = await getEndpointSchema(epId);
      setSchema(prev => ({ ...prev, [epId]: fields }));
      setDoneEp(prev => ({ ...prev, [epId]: true }));
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusyEp(prev => ({ ...prev, [epId]: null }));
    }
  };

  if (loading)   return <div className="page"><p className="muted-text">Loading…</p></div>;
  if (loadError) return <div className="page"><ErrorBanner message={loadError} /></div>;
  if (!api)      return <div className="page"><p className="muted-text">API not found.</p></div>;

  return (
    <div className="page">
      <PageHeader
        title={api.name}
        subtitle={api.description || 'No description'}
        actions={
          <button className="btn btn-secondary" onClick={() => navigate('/apis')}>
            <ArrowLeftIcon size={14} /> Back
          </button>
        }
      />

      <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} />

      <div className="section-header">
        <h2 className="section-title">Versions ({versions.length})</h2>
        <button className="btn btn-primary" id="add-version-btn" onClick={() => setShowVerForm(f => !f)}>
          {showVerForm ? <><CloseIcon size={14} /> Cancel</> : <><PlusIcon size={14} /> Add Version</>}
        </button>
      </div>

      {showVerForm && (
        <div className="section">
          <RegisterVersionForm apiId={Number(apiId)} onSuccess={handleNewVersion} onCancel={() => setShowVerForm(false)} />
        </div>
      )}

      {versions.length === 0 ? (
        <EmptyState title="No versions yet" message="Add the first version above." />
      ) : (
        versions.map(ver => (
          <section key={ver.id} className="section version-section">
            <div className="version-header">
              <div>
                <span className="version-label">{ver.version}</span>
                {ver.baseUrl && <span className="version-url"> — {ver.baseUrl}</span>}
              </div>
              <button
                className="btn btn-secondary btn-sm"
                id={`add-endpoint-btn-${ver.id}`}
                onClick={() => setActiveVer(activeVer === ver.id ? null : ver.id)}
              >
                {activeVer === ver.id ? <><CloseIcon size={13} /> Cancel</> : <><PlusIcon size={13} /> Add Endpoint</>}
              </button>
            </div>

            {activeVer === ver.id && (
              <RegisterEndpointForm versionId={ver.id} onSuccess={handleNewEndpoint} onCancel={() => setActiveVer(null)} />
            )}

            {(endpoints[ver.id] || []).length === 0 ? (
              <p className="muted-text">No endpoints registered.</p>
            ) : (
              (endpoints[ver.id] || []).map(ep => (
                <div key={ep.id} className="endpoint-card">
                  <div className="endpoint-header">
                    <span className={`http-method method-${ep.httpMethod.toLowerCase()}`}>{ep.httpMethod}</span>
                    <code className="endpoint-path">{ep.path}</code>
                    {doneEp[ep.id] && (
                      <span className="inline-ok-badge"><CheckIcon size={12} /> Analyzed</span>
                    )}
                    <button
                      className="btn btn-secondary btn-sm"
                      id={`analyze-ep-${ep.id}`}
                      onClick={() => handleAnalyze(ep.id)}
                      disabled={busyEp[ep.id] === 'analyze'}
                    >
                      <SparklesIcon size={13} />
                      {busyEp[ep.id] ? 'Analyzing…' : 'Analyze Schema + NLP'}
                    </button>
                  </div>
                  {ep.description && <p className="muted-text">{ep.description}</p>}

                  {schema[ep.id] && schema[ep.id].length > 0 && (
                    <div className="schema-fields">
                      <span className="label">Extracted Fields ({schema[ep.id].length})</span>
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr><th>Field</th><th>Type</th><th>Schema</th><th>Required</th><th>Metadata</th></tr>
                          </thead>
                          <tbody>
                            {schema[ep.id].map(f => (
                              <tr key={f.id} className="data-tr">
                                <td><code>{f.fieldPath}</code></td>
                                <td><span className="type-chip">{f.fieldType}</span></td>
                                <td>{f.schemaType}</td>
                                <td>{f.required ? <CheckIcon size={14} /> : '—'}</td>
                                <td className="muted-text">{f.description || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {(ep.requestSchema || ep.responseSchema) && (
                    <div className="schema-grid">
                      {ep.requestSchema && <JsonBlock label="Request Schema" value={ep.requestSchema} />}
                      {ep.responseSchema && <JsonBlock label="Response Schema" value={ep.responseSchema} />}
                    </div>
                  )}
                </div>
              ))
            )}
          </section>
        ))
      )}
    </div>
  );
}
