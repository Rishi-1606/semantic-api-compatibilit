/**
 * Shared formatting helpers for TransformationRule records across RulesPage, RuleRow, and TesterPage.
 */

export function parsePathList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function formatRuleMapping(rule) {
  if (!rule) return { sourceLabel: '—', targetLabel: '—', summary: '—' };

  let sourceLabel = rule.sourcePath || '—';
  let targetLabel = rule.targetPath || '—';

  if (rule.operation === 'COMBINE') {
    const paths = parsePathList(rule.sourcePaths);
    if (paths.length > 0) sourceLabel = paths.join(' + ');
  } else if (rule.operation === 'SPLIT') {
    const paths = parsePathList(rule.targetPaths);
    if (paths.length > 0) targetLabel = paths.join(' + ');
  }

  return {
    sourceLabel,
    targetLabel,
    summary: `${sourceLabel} \u2192 ${targetLabel}`,
  };
}

export function formatRuleParameters(rule) {
  if (!rule?.parameters || rule.parameters.trim() === '{}') return null;
  try {
    const p = JSON.parse(rule.parameters);
    if (rule.operation === 'ENUM_MAPPING' && p.mappings) {
      return Object.entries(p.mappings).map(([k, v]) => `${k} \u2192 ${v}`).join(', ');
    }
    if (rule.operation === 'TYPE_CONVERSION' && p.from && p.to) {
      return `${p.from} \u2192 ${p.to}`;
    }
    if ((rule.operation === 'COMBINE' || rule.operation === 'SPLIT') && p.separator !== undefined) {
      const sepDisplay = p.separator === ' ' ? 'space (" ")' : JSON.stringify(p.separator);
      return `separator: ${sepDisplay}`;
    }
    return rule.parameters;
  } catch {
    return rule.parameters;
  }
}

function setNestedSample(obj, dotPath, value) {
  if (!dotPath) return;
  const parts = dotPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') {
      cur[parts[i]] = {};
    }
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

export function buildSampleInputForRule(rule) {
  if (!rule) return '{}';
  const doc = {};
  let params = {};
  try {
    if (rule.parameters) params = JSON.parse(rule.parameters);
  } catch { /* ignore */ }

  if (rule.operation === 'COMBINE') {
    const paths = parsePathList(rule.sourcePaths);
    const sampleWords = ['Alice', 'Smith', 'Sample'];
    paths.forEach((p, idx) => {
      setNestedSample(doc, p, sampleWords[idx] || `value${idx + 1}`);
    });
  } else if (rule.operation === 'SPLIT') {
    const targets = parsePathList(rule.targetPaths);
    const sep = params.separator !== undefined ? params.separator : ' ';
    const tokens = targets.map((t, i) => (t.toLowerCase().includes('city') ? 'Mumbai' : i === 0 ? 'Alice' : `Part${i + 1}`));
    setNestedSample(doc, rule.sourcePath, tokens.join(sep));
  } else if (rule.operation === 'ENUM_MAPPING') {
    const keys = params.mappings ? Object.keys(params.mappings) : [];
    setNestedSample(doc, rule.sourcePath, keys[0] || 'male');
  } else if (rule.operation === 'TYPE_CONVERSION') {
    const fromType = (params.from || rule.sourceType || 'string').toLowerCase();
    const val = fromType === 'integer' ? 28 : fromType === 'number' ? 28.5 : fromType === 'boolean' ? true : '28';
    setNestedSample(doc, rule.sourcePath, val);
  } else {
    setNestedSample(doc, rule.sourcePath, 'sampleValue');
  }

  return JSON.stringify(doc, null, 2);
}
