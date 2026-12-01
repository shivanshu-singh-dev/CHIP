import { Icon } from './Icon.jsx';

export function StatusBadge({ tone = 'neutral', label }) {
  const iconName =
    tone === 'success'
      ? 'check'
      : tone === 'warning'
        ? 'clock'
        : tone === 'danger'
          ? 'alert'
          : null;

  return (
    <span className={`status-pill tone-${tone}`}>
      {iconName ? <Icon name={iconName} size={13} /> : <span className="status-dot" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

export function PageHeader({ title, description, actions = null }) {
  return (
    <header className="page-header">
      <div className="page-header-copy">
        <h1>{title}</h1>
        {description ? <p className="page-subtitle">{description}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}

export function AlertBanner({ tone = 'info', title = null, children, onDismiss = null }) {
  const role = tone === 'danger' ? 'alert' : 'status';
  return (
    <div className={`banner banner-${tone}`} role={role}>
      <div className="banner-icon">
        <Icon name={tone === 'success' ? 'check' : 'alert'} size={18} />
      </div>
      <div className="banner-body">
        {title ? <div className="banner-title">{title}</div> : null}
        <div className="banner-text">{children}</div>
      </div>
      {onDismiss ? (
        <button type="button" className="icon-btn" onClick={onDismiss} aria-label="Dismiss message">
          <Icon name="close" size={16} />
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({ icon = 'records', title, description, action = null }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">
        <Icon name={icon} size={24} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action ? <div className="empty-state-action">{action}</div> : null}
    </div>
  );
}

export function Modal({ open, onClose, title, subtitle = null, children }) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-panel">
        <div className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p className="modal-subtitle">{subtitle}</p> : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
