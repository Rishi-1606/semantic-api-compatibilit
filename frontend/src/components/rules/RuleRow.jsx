import { useState } from 'react';
import ConfidenceBar from '../common/ConfidenceBar.jsx';
import RuleStatusBadge from './RuleStatusBadge.jsx';
import Modal from '../common/Modal.jsx';
import { formatRuleMapping, formatRuleParameters } from '../../utils/ruleFormat.js';
import { CheckIcon, CloseIcon } from '../common/Icons.jsx';

/**
 * RuleRow
 * Single table row for a TransformationRule with parameters summary and approve/reject actions.
 */
export default function RuleRow({ rule, onApprove, onReject }) {
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen,  setRejectOpen]  = useState(false);
  const [busy, setBusy] = useState(false);

  const isApprovable = rule.ruleStatus === 'GENERATED';
  const isRejectable = rule.ruleStatus === 'GENERATED' || rule.ruleStatus === 'APPROVED';
  const isInvalid    = rule.ruleStatus === 'INVALID';

  const handleApprove = async (reason) => {
    setApproveOpen(false);
    setBusy(true);
    try { await onApprove(rule.id, reason); } finally { setBusy(false); }
  };

  const handleReject = async (reason) => {
    setRejectOpen(false);
    setBusy(true);
    try { await onReject(rule.id, reason); } finally { setBusy(false); }
  };

  const fmtDate = (iso) =>
    iso ? new Date(iso).toLocaleString() : '—';

  const { sourceLabel, targetLabel } = formatRuleMapping(rule);
  const paramsSummary = formatRuleParameters(rule);

  return (
    <>
      <tr className={`rule-row${isInvalid ? ' rule-row--invalid' : rule.ruleStatus === 'REJECTED' ? ' rule-row--rejected' : ''}`}>
        <td className="rule-td">
          <div className="rule-mapping-main">
            <code className="rule-path">{sourceLabel}</code>
            <span className="rule-arrow"> → </span>
            <code className="rule-path">{targetLabel}</code>
          </div>
          {paramsSummary && (
            <div className="rule-param-hint">{paramsSummary}</div>
          )}
          {rule.validationErrors && (
            <div className="rule-error-hint">{rule.validationErrors}</div>
          )}
          {rule.approvalNote && rule.ruleStatus === 'APPROVED' && (
            <div className="rule-note-hint">{rule.approvalNote}</div>
          )}
          {rule.rejectionReason && rule.ruleStatus === 'REJECTED' && (
            <div className="rule-error-hint">Reason: {rule.rejectionReason}</div>
          )}
        </td>
        <td className="rule-td">
          <span className="op-chip">{rule.operation}</span>
        </td>
        <td className="rule-td">
          <ConfidenceBar value={rule.confidence} />
        </td>
        <td className="rule-td">
          <RuleStatusBadge status={rule.ruleStatus} />
        </td>
        <td className="rule-td rule-dates">
          <small title="Created">Created: {fmtDate(rule.createdAt)}</small>
          {rule.approvedAt && <small title="Approved" className="date-ok">Approved: {fmtDate(rule.approvedAt)}</small>}
          {rule.rejectedAt && <small title="Rejected" className="date-bad">Rejected: {fmtDate(rule.rejectedAt)}</small>}
        </td>
        <td className="rule-td rule-actions">
          {isApprovable && (
            <button
              id={`approve-rule-${rule.id}`}
              className="btn btn-success btn-sm"
              onClick={() => setApproveOpen(true)}
              disabled={busy}
              title="Approve this rule"
              aria-label="Approve this rule"
            >
              <CheckIcon size={13} /> Approve
            </button>
          )}
          {isRejectable && (
            <button
              id={`reject-rule-${rule.id}`}
              className="btn btn-danger btn-sm"
              onClick={() => setRejectOpen(true)}
              disabled={busy}
              title="Reject this rule"
              aria-label="Reject this rule"
            >
              <CloseIcon size={13} /> Reject
            </button>
          )}
          {!isApprovable && !isRejectable && <span className="rule-no-action">—</span>}
        </td>
      </tr>

      {/* Approve modal */}
      <Modal
        isOpen={approveOpen}
        title="Approve Transformation Rule"
        confirmLabel="Approve"
        confirmVariant="success"
        showReason
        onConfirm={handleApprove}
        onCancel={() => setApproveOpen(false)}
      >
        <p>Approve rule: <strong>{sourceLabel} → {targetLabel}</strong>?</p>
        <p className="modal-op">Operation: {rule.operation}{paramsSummary ? ` (${paramsSummary})` : ''}</p>
      </Modal>

      {/* Reject modal */}
      <Modal
        isOpen={rejectOpen}
        title="Reject Transformation Rule"
        confirmLabel="Reject"
        confirmVariant="danger"
        showReason
        onConfirm={handleReject}
        onCancel={() => setRejectOpen(false)}
      >
        <p>Reject rule: <strong>{sourceLabel} → {targetLabel}</strong>?</p>
        <p className="modal-op">This rule will not be executable by the gateway.</p>
      </Modal>
    </>
  );
}
