import { BoxEmptyIcon } from './Icons.jsx';

/**
 * EmptyState
 * Consistent placeholder block when no data is present yet.
 */
export default function EmptyState({ icon, title, message }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">
        {icon || <BoxEmptyIcon size={34} />}
      </div>
      {title && <p className="empty-state-title">{title}</p>}
      {message && <p className="empty-state-msg">{message}</p>}
    </div>
  );
}
