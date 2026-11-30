import { useState, useEffect } from 'react';
import { listApis, getVersionsForApi } from '../api/apis.js';
import { getRulesForReport } from '../api/rules.js';
import { getReportsForVersion } from '../api/compatibility.js';
import { testTransformation } from '../api/tester.js';
import PageHeader from '../components/layout/PageHeader.jsx';
import JsonBlock from '../components/common/JsonBlock.jsx';
import ErrorBanner from '../components/common/ErrorBanner.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import RuleStatusBadge from '../components/rules/RuleStatusBadge.jsx';
import {
  formatRuleMapping,
  formatRuleParameters,
  buildSampleInputForRule,
} from '../utils/ruleFormat.js';
import {
  PlayIcon,
  CheckCircleIcon,
  AlertTriangleIcon,
  FlaskIcon,
} from '../components/common/Icons.jsx';

/**
 * TesterPage  /tester
 * Developer tool to preview how a single approved transformation rule transforms sample JSON.
 */
export default function TesterPage() {
  const [allRules,   setAllRules]   = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [inputJson,  setInputJson]  = useState('{\n  "name": "Rishi",\n  "mobile": "9876543210"\n}');
  const [result,     setResult]     = useState(null);
  const [busy,       setBusy]       = useState(false);
  const [error,      setError]      = useState(null);
  const [loading,    setLoading]    = useState(true);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const apis = await listApis();
        const versionsArrays = await Promise.all(apis.map(a => getVersionsForApi(a.id).catch(() => [])));
        const reportMap = {};
        await Promise.all(versionsArrays.flat().map(async v => {
          try {
            const vReports = await getReportsForVersion(v.id);
            vReports.forEach(r => { reportMap[r.id] = r; });
          } catch { /* no reports */ }
        }));
        const rules = [];
        await Promise.all(Object.keys(reportMap).map(async rid => {
          try {
            const ruleList = await getRulesForReport(Number(rid));
            rules.push(...ruleList);
          } catch { /* no rules */ }
        }));

        const approvedOnly = rules.filter(r => r.ruleStatus === 'APPROVED');
        const bestByKey = new Map();
        approvedOnly.forEach(r => {
          const srcKey = r.sourcePaths || r.sourcePath;
          const tgtKey = r.targetPaths || r.targetPath;
          const key = `${srcKey}|${tgtKey}|${r.operation}`;
          const existing = bestByKey.get(key);
          if (!existing || r.confidence > existing.confidence) {
            bestByKey.set(key, r);
          }
        });
        setAllRules([...bestByKey.values()]);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleTest = async (e) => {
    e.preventDefault();
    if (!selectedId) { setError('Select a rule first.'); return; }
    setError(null);
    setBusy(true);
    setResult(null);
    try {
      const res = await testTransformation(Number(selectedId), inputJson);
      setResult(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleFormatInput = () => {
    try {
      const parsed = JSON.parse(inputJson);
      setInputJson(JSON.stringify(parsed, null, 2));
      setError(null);
    } catch (err) {
      setError(`Invalid JSON: ${err.message}`);
    }
  };

  const selectedRule = allRules.find(r => String(r.id) === String(selectedId));
  const selectedParams = selectedRule ? formatRuleParameters(selectedRule) : null;

  return (
    <div className="page">
      <PageHeader
        title="Transformation Tester"
        subtitle="Preview how an approved rule transforms sample JSON (no external API call)"
      />

      <div className="section">
        <p className="muted-text">
          Applies a single approved rule in-process and shows the transformed output.
          For end-to-end runtime proxying across all approved rules, send requests to the{' '}
          <a href="http://localhost:3001" target="_blank" rel="noreferrer" className="link">
            Node.js Gateway (port 3001)
          </a>.
        </p>
      </div>

      <form className="tester-layout" onSubmit={handleTest} noValidate>
        {/* -- Left panel -- */}
        <div className="tester-panel">
          <div className="form-field">
            <label htmlFor="rule-selector" className="label">Select Approved Rule ({allRules.length})</label>
            <select
              id="rule-selector"
              className="form-select"
              value={selectedId}
              onChange={e => { setSelectedId(e.target.value); setResult(null); }}
              disabled={loading}
            >
              <option value="">— {loading ? 'Loading rules…' : 'Select a rule'} —</option>
              {allRules.map(r => (
                <option key={r.id} value={r.id}>
                  #{r.id} · {formatRuleMapping(r).summary} · {r.operation} [{r.ruleStatus}]
                </option>
              ))}
            </select>
          </div>

          {selectedRule && (
            <div className="rule-preview-info">
              <div className="rule-preview-top">
                <span className="op-chip">{selectedRule.operation}</span>
                <code className="rule-path">{formatRuleMapping(selectedRule).summary}</code>
                <RuleStatusBadge status={selectedRule.ruleStatus} />
                <span className="rule-preview-conf">{Math.round(selectedRule.confidence * 100)}%</span>
              </div>
              {selectedParams && (
                <div className="rule-param-hint">Parameters: {selectedParams}</div>
              )}
            </div>
          )}

          <div className="form-field">
            <div className="json-block-header">
              <label htmlFor="input-json" className="label">Input JSON</label>
              <button type="button" className="copy-btn" onClick={handleFormatInput}>
                Format JSON
              </button>
            </div>
            <textarea
              id="input-json"
              className="form-textarea form-textarea--mono form-textarea--lg"
              rows={12}
              value={inputJson}
              onChange={e => { setInputJson(e.target.value); setResult(null); }}
              placeholder='{"name": "Rishi", "mobile": "9876543210"}'
              spellCheck={false}
            />
          </div>

          <ErrorBanner message={error} onDismiss={() => setError(null)} />

          <div className="form-actions">
            <button
              type="submit"
              id="run-test-btn"
              className="btn btn-primary"
              disabled={busy || !selectedId}
            >
              <PlayIcon size={14} />
              {busy ? 'Running…' : 'Run Test'}
            </button>
            {selectedRule && (
              <button
                type="button"
                id="load-sample-btn"
                className="btn btn-secondary"
                onClick={() => { setInputJson(buildSampleInputForRule(selectedRule)); setResult(null); }}
              >
                Load Sample Input
              </button>
            )}
          </div>
        </div>

        {/* -- Right panel -- */}
        <div className="tester-panel">
          {!result ? (
            <EmptyState
              icon={<FlaskIcon size={34} />}
              title="Output will appear here"
              message="Select an approved rule, provide input JSON, and click Run Test."
            />
          ) : (
            <>
              <div className={`tester-result-header ${result.success ? 'result-success' : 'result-failure'}`}>
                {result.success
                  ? <><CheckCircleIcon size={16} /> Transformation Succeeded</>
                  : <><AlertTriangleIcon size={16} /> Transformation Note</>}
              </div>
              {result.errorMessage && (
                <div className="tester-error-msg">{result.errorMessage}</div>
              )}
              <JsonBlock label="Input" value={result.inputJson} />
              {result.outputJson && (
                <JsonBlock label="Output" value={result.outputJson} />
              )}
            </>
          )}
        </div>
      </form>
    </div>
  );
}
