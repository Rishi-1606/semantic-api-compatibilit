import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { listApis, getVersionsForApi } from '../api/apis.js';
import { getReportsForVersion, getReport } from '../api/compatibility.js';
import { getRulesForReport, approveRule, rejectRule, autoApproveForReport } from '../api/rules.js';
import PageHeader from '../components/layout/PageHeader.jsx';
import RuleRow from '../components/rules/RuleRow.jsx';
import CreateRuleForm from '../components/rules/CreateRuleForm.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import ErrorBanner from '../components/common/ErrorBanner.jsx';
import { PlusIcon, CloseIcon, CheckIcon, SearchIcon } from '../components/common/Icons.jsx';

/**
 * RulesPage  /rules
 * Browse, filter, create, approve, and reject transformation rules for a report.
 */
export default function RulesPage() {
  const [searchParams] = useSearchParams();

  const [allReports,     setAllReports]     = useState([]);
  const [selectedId,     setSelectedId]     = useState(searchParams.get('reportId') || '');
  const [rules,          setRules]          = useState([]);
  const [statusFilter,   setStatusFilter]   = useState('ALL');
  const [opFilter,       setOpFilter]       = useState('ALL');
  const [searchText,     setSearchText]     = useState('');
  const [loading,        setLoading]        = useState(false);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [error,          setError]          = useState(null);
  const [autoBusy,       setAutoBusy]       = useState(false);
  const [autoResult,     setAutoResult]     = useState(null);
  const [showCreate,     setShowCreate]     = useState(false);
  const [endpointPairs,  setEndpointPairs]  = useState([]);

  // -- Load all reports for the selector ------------------------

  useEffect(() => {
    (async () => {
      setReportsLoading(true);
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
        const sorted = Object.values(reportMap).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        setAllReports(sorted);
        if (!searchParams.get('reportId') && sorted.length > 0) {
          setSelectedId(String(sorted[0].id));
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setReportsLoading(false);
      }
    })();
  }, [searchParams]);

  // -- Load rules for selected report ---------------------------

  const derivePairsFromRules = (ruleList) => {
    const map = new Map();
    (ruleList || []).forEach(r => {
      const k = `${r.sourceEndpointId}:${r.targetEndpointId}`;
      if (!map.has(k) && r.sourceEndpointId && r.targetEndpointId) {
        map.set(k, {
          sourceEndpointId: r.sourceEndpointId,
          targetEndpointId: r.targetEndpointId,
          sourceEndpointPath: r.sourceEndpointPath || `#${r.sourceEndpointId}`,
          targetEndpointPath: r.targetEndpointPath || `#${r.targetEndpointId}`,
        });
      }
    });
    return [...map.values()];
  };

  const loadRules = useCallback(async (id) => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setAutoResult(null);
    try {
      const [data, reportDetail] = await Promise.all([
        getRulesForReport(Number(id)),
        Promise.resolve(getReport(Number(id))).catch(() => null),
      ]);
      setRules(data);
      const eps = reportDetail?.endpointResults?.length
        ? reportDetail.endpointResults
        : derivePairsFromRules(data);
      setEndpointPairs(eps);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadRules(selectedId); }, [selectedId, loadRules]);

  // -- Approve / Reject -----------------------------------------

  const handleApprove = async (ruleId, reason) => {
    try {
      const updated = await approveRule(ruleId, reason);
      setRules(prev => prev.map(r => r.id === ruleId ? updated : r));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleReject = async (ruleId, reason) => {
    try {
      const updated = await rejectRule(ruleId, reason);
      setRules(prev => prev.map(r => r.id === ruleId ? updated : r));
    } catch (err) {
      setError(err.message);
    }
  };

  // -- Auto-approve all -----------------------------------------

  const handleAutoApprove = async () => {
    setAutoBusy(true);
    setError(null);
    try {
      const result = await autoApproveForReport(Number(selectedId));
      setAutoResult(result);
      const data = await getRulesForReport(Number(selectedId));
      setRules(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setAutoBusy(false);
    }
  };

  // -- Stats & filtering ----------------------------------------

  const counts = rules.reduce((acc, r) => {
    acc[r.ruleStatus] = (acc[r.ruleStatus] || 0) + 1;
    return acc;
  }, {});

  const operations = [...new Set(rules.map(r => r.operation).filter(Boolean))];

  const filteredRules = rules.filter(r => {
    if (statusFilter !== 'ALL' && r.ruleStatus !== statusFilter) return false;
    if (opFilter !== 'ALL' && r.operation !== opFilter) return false;
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase();
      return (r.sourcePath || '').toLowerCase().includes(q)
        || (r.targetPath || '').toLowerCase().includes(q)
        || (r.sourcePaths || '').toLowerCase().includes(q)
        || (r.targetPaths || '').toLowerCase().includes(q)
        || (r.operation || '').toLowerCase().includes(q);
    }
    return true;
  });

  const formatLabel = (status) => status.charAt(0) + status.slice(1).toLowerCase();

  return (
    <div className="page">
      <PageHeader
        title="Transformation Rules"
        subtitle="Review, create, approve, and reject deterministic transformation rules"
      />

      {/* -- Report selector -- */}
      <div className="section">
        <label htmlFor="report-selector" className="label">Select Compatibility Report</label>
        <select
          id="report-selector"
          className="form-select"
          value={selectedId}
          onChange={e => {
            setSelectedId(e.target.value);
            setRules([]);
            setAutoResult(null);
            setStatusFilter('ALL');
            setOpFilter('ALL');
          }}
          disabled={reportsLoading}
        >
          <option value="">— {reportsLoading ? 'Loading reports…' : 'Select a report'} —</option>
          {allReports.map(r => (
            <option key={r.id} value={r.id}>
              #{r.id} · {r.sourceVersionName} → {r.targetVersionName} ·{' '}
              {r.compatibilityStatus?.replace(/_/g, ' ')} · {new Date(r.createdAt).toLocaleDateString()}
            </option>
          ))}
        </select>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {selectedId && (
        <>
          {/* -- Stats + filters + actions -- */}
          <div className="rules-toolbar">
            <div className="filter-pills">
              <button
                type="button"
                className={`filter-pill${statusFilter === 'ALL' ? ' filter-pill--active' : ''}`}
                onClick={() => setStatusFilter('ALL')}
              >
                All ({rules.length})
              </button>
              {Object.entries(counts).map(([status, n]) => (
                <button
                  type="button"
                  key={status}
                  className={`filter-pill rules-stat--${status.toLowerCase()}${statusFilter === status ? ' filter-pill--active' : ''}`}
                  onClick={() => setStatusFilter(prev => prev === status ? 'ALL' : status)}
                >
                  {formatLabel(status)} ({n})
                </button>
              ))}
            </div>

            <div className="form-actions">
              {endpointPairs.length > 0 && (
                <button
                  id="create-custom-rule-toggle"
                  className="btn btn-secondary"
                  onClick={() => setShowCreate(s => !s)}
                >
                  {showCreate ? <><CloseIcon size={14} /> Cancel</> : <><PlusIcon size={14} /> Custom Rule</>}
                </button>
              )}
              <button
                id="auto-approve-btn"
                className="btn btn-primary"
                onClick={handleAutoApprove}
                disabled={autoBusy || !selectedId || rules.length === 0}
              >
                <CheckIcon size={14} />
                {autoBusy ? 'Approving…' : 'Auto-Approve Eligible'}
              </button>
            </div>
          </div>

          {rules.length > 0 && (
            <div className="filter-bar rules-search-bar">
              <div className="search-wrap">
                <SearchIcon size={13} />
                <input
                  type="text"
                  className="search-input"
                  placeholder="Search source/target paths or operations…"
                  value={searchText}
                  onChange={e => setSearchText(e.target.value)}
                />
              </div>
              <select
                className="form-select form-select--sm"
                value={opFilter}
                onChange={e => setOpFilter(e.target.value)}
                aria-label="Filter by operation"
              >
                <option value="ALL">All operations</option>
                {operations.map(op => <option key={op} value={op}>{op}</option>)}
              </select>
            </div>
          )}

          {showCreate && (
            <div className="section">
              <CreateRuleForm
                key={selectedId}
                reportId={selectedId}
                endpointPairs={endpointPairs}
                onSuccess={(created) => {
                  setRules(prev => [created, ...prev]);
                  setShowCreate(false);
                }}
                onCancel={() => setShowCreate(false)}
              />
            </div>
          )}

          {autoResult && (
            <div className="gen-summary">
              Auto-approved {autoResult.autoApproved} rule(s) ·{' '}
              {autoResult.requiresHumanReview} need human review ·{' '}
              {autoResult.skippedLowConfidence} low-confidence skipped
            </div>
          )}

          {/* -- Rules table -- */}
          {loading ? (
            <p className="muted-text">Loading rules…</p>
          ) : rules.length === 0 ? (
            <EmptyState
              title="No rules for this report"
              message="Generate rules from the Analysis → Report page first."
            />
          ) : filteredRules.length === 0 ? (
            <EmptyState
              title="No matching rules"
              message="Adjust the status, operation, or search filter above."
            />
          ) : (
            <div className="section">
              <div className="table-wrap">
                <table className="data-table" id="rules-table">
                  <thead>
                    <tr>
                      <th>Mapping &amp; Parameters</th>
                      <th>Operation</th>
                      <th>Confidence</th>
                      <th>Status</th>
                      <th>Timestamps</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRules.map(rule => (
                      <RuleRow
                        key={rule.id}
                        rule={rule}
                        onApprove={handleApprove}
                        onReject={handleReject}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
