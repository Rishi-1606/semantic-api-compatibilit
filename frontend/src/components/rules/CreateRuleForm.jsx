import { useState } from 'react';
import { createCustomRule } from '../../api/rules.js';
import ErrorBanner from '../common/ErrorBanner.jsx';

const OPERATIONS = ['COMBINE', 'SPLIT', 'RENAME', 'MOVE', 'FLATTEN', 'TYPE_CONVERSION', 'ENUM_MAPPING'];

/**
 * CreateRuleForm
 * Inline form on RulesPage to add a custom transformation rule (including COMBINE and SPLIT).
 */
export default function CreateRuleForm({ reportId, endpointPairs, onSuccess, onCancel }) {
  const [pairIdx,   setPairIdx]   = useState('0');
  const [operation, setOperation] = useState('COMBINE');
  const [srcInput,  setSrcInput]  = useState('');
  const [tgtInput,  setTgtInput]  = useState('');
  const [separator, setSeparator] = useState(' ');
  const [srcType,   setSrcType]   = useState('string');
  const [tgtType,   setTgtType]   = useState('integer');
  const [enumMap,   setEnumMap]   = useState('male=M, female=F');
  const [busy,      setBusy]      = useState(false);
  const [error,     setError]     = useState(null);

  const parseCsv = (val) => val.split(',').map(s => s.trim()).filter(Boolean);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    const pair = endpointPairs?.[Number(pairIdx)];
    if (!pair) {
      setError('Select an endpoint pair from this report.');
      return;
    }

    const payload = {
      reportId: Number(reportId),
      sourceEndpointId: pair.sourceEndpointId,
      targetEndpointId: pair.targetEndpointId,
      operation,
    };

    if (operation === 'COMBINE') {
      const paths = parseCsv(srcInput);
      if (paths.length < 2) { setError('Enter at least 2 comma-separated source paths (e.g. firstName, lastName).'); return; }
      if (!tgtInput.trim()) { setError('Target path is required.'); return; }
      payload.sourcePaths = paths;
      payload.targetPath = tgtInput.trim();
      payload.separator = separator;
    } else if (operation === 'SPLIT') {
      const targets = parseCsv(tgtInput);
      if (!srcInput.trim()) { setError('Source path is required.'); return; }
      if (targets.length < 2) { setError('Enter at least 2 comma-separated target paths (e.g. street, city).'); return; }
      payload.sourcePath = srcInput.trim();
      payload.targetPaths = targets;
      payload.separator = separator;
    } else if (operation === 'TYPE_CONVERSION') {
      if (!srcInput.trim() || !tgtInput.trim()) { setError('Source and target paths are required.'); return; }
      payload.sourcePath = srcInput.trim();
      payload.targetPath = tgtInput.trim();
      payload.sourceType = srcType;
      payload.targetType = tgtType;
    } else if (operation === 'ENUM_MAPPING') {
      if (!srcInput.trim() || !tgtInput.trim()) { setError('Source and target paths are required.'); return; }
      const mappings = {};
      enumMap.split(',').forEach(entry => {
        const [k, v] = entry.split('=').map(s => s.trim());
        if (k && v) mappings[k] = v;
      });
      if (Object.keys(mappings).length === 0) { setError('Provide enum mappings like male=M, female=F.'); return; }
      payload.sourcePath = srcInput.trim();
      payload.targetPath = tgtInput.trim();
      payload.enumMappings = mappings;
    } else {
      if (!srcInput.trim() || !tgtInput.trim()) { setError('Source and target paths are required.'); return; }
      payload.sourcePath = srcInput.trim();
      payload.targetPath = tgtInput.trim();
    }

    setBusy(true);
    try {
      const created = await createCustomRule(payload);
      setSrcInput('');
      setTgtInput('');
      onSuccess(created);
    } catch (err) {
      setError(err.message || 'Failed to create custom rule');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="inline-form" onSubmit={handleSubmit} noValidate>
      <h3 className="form-title">Create Custom Rule</h3>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div className="form-row">
        <div className="form-field form-field--grow">
          <label htmlFor="cr-pair" className="label">Endpoint Pair *</label>
          <select id="cr-pair" className="form-select" value={pairIdx} onChange={e => setPairIdx(e.target.value)}>
            {(endpointPairs || []).map((ep, idx) => (
              <option key={`${ep.sourceEndpointId}-${ep.targetEndpointId}`} value={idx}>
                {ep.sourceEndpointPath} → {ep.targetEndpointPath}
              </option>
            ))}
          </select>
        </div>

        <div className="form-field form-field--sm">
          <label htmlFor="cr-op" className="label">Operation *</label>
          <select id="cr-op" className="form-select" value={operation} onChange={e => setOperation(e.target.value)}>
            {OPERATIONS.map(op => <option key={op} value={op}>{op}</option>)}
          </select>
        </div>
      </div>

      <div className="form-row">
        <div className="form-field form-field--grow">
          <label htmlFor="cr-src" className="label">
            {operation === 'COMBINE' ? 'Source Paths (comma-separated) *' : 'Source Path *'}
          </label>
          <input
            id="cr-src"
            className="form-input"
            type="text"
            value={srcInput}
            onChange={e => setSrcInput(e.target.value)}
            placeholder={operation === 'COMBINE' ? 'firstName, lastName' : operation === 'SPLIT' ? 'fullAddress' : 'name'}
          />
        </div>

        <div className="form-field form-field--grow">
          <label htmlFor="cr-tgt" className="label">
            {operation === 'SPLIT' ? 'Target Paths (comma-separated) *' : 'Target Path *'}
          </label>
          <input
            id="cr-tgt"
            className="form-input"
            type="text"
            value={tgtInput}
            onChange={e => setTgtInput(e.target.value)}
            placeholder={operation === 'SPLIT' ? 'street, city' : operation === 'COMBINE' ? 'displayName' : 'fullName'}
          />
        </div>

        {(operation === 'COMBINE' || operation === 'SPLIT') && (
          <div className="form-field form-field--sm">
            <label htmlFor="cr-sep" className="label">Separator</label>
            <input
              id="cr-sep"
              className="form-input"
              type="text"
              value={separator}
              onChange={e => setSeparator(e.target.value)}
              placeholder=" "
            />
          </div>
        )}
      </div>

      {operation === 'TYPE_CONVERSION' && (
        <div className="form-row">
          <div className="form-field form-field--grow">
            <label htmlFor="cr-srctype" className="label">From Type</label>
            <input id="cr-srctype" className="form-input" value={srcType} onChange={e => setSrcType(e.target.value)} />
          </div>
          <div className="form-field form-field--grow">
            <label htmlFor="cr-tgttype" className="label">To Type</label>
            <input id="cr-tgttype" className="form-input" value={tgtType} onChange={e => setTgtType(e.target.value)} />
          </div>
        </div>
      )}

      {operation === 'ENUM_MAPPING' && (
        <div className="form-field">
          <label htmlFor="cr-enum" className="label">Enum Mappings (k=v, comma-separated)</label>
          <input id="cr-enum" className="form-input" value={enumMap} onChange={e => setEnumMap(e.target.value)} />
        </div>
      )}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Creating…' : '+ Add Custom Rule'}
        </button>
        {onCancel && <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
