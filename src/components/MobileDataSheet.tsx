import { createPortal } from "react-dom";

interface Props {
  open: boolean;
  onClose: () => void;
  statusText: string;
  isDirty: boolean;
  savedAt?: string;
  onSave: () => void;
  onReload: () => void;
  onImport: () => void;
  onExport: () => void;
  onClearAll: () => void;
}

export function MobileDataSheet({
  open,
  onClose,
  statusText,
  isDirty,
  savedAt,
  onSave,
  onReload,
  onImport,
  onExport,
  onClearAll
}: Props) {
  if (!open) return null;

  const savedTime = savedAt
    ? new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
    : "";

  const statusLabel = isDirty ? "Unsaved" : savedTime ? `Saved ${savedTime}` : statusText;

  return createPortal(
    <div
      className="modal-backdrop apple-modal-backdrop mobile-data-sheet-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="apple-card-dialog mobile-data-sheet" role="dialog" aria-modal="true" aria-labelledby="mobile-data-sheet-title">
        <div className="mobile-sheet-grab-handle" aria-hidden="true" />
        <header className="mobile-data-sheet-header">
          <h2 id="mobile-data-sheet-title">Data and app</h2>
          <button type="button" className="mobile-sheet-done-btn" onClick={onClose}>
            Done
          </button>
        </header>

        <div className="apple-list-group mobile-data-group">
          <div className="apple-list-row">
            <span className="apple-list-label">Local storage</span>
            <span className={`mobile-data-status${isDirty ? " is-dirty" : " is-saved"}`}>{statusLabel}</span>
          </div>
          <button
            type="button"
            className="apple-list-row mobile-data-row-btn"
            onClick={() => {
              onSave();
              onClose();
            }}
          >
            <span className="apple-list-label">Save now</span>
            <span className="mobile-data-chevron" aria-hidden="true">›</span>
          </button>
          <button
            type="button"
            className="apple-list-row mobile-data-row-btn"
            onClick={() => {
              onReload();
              onClose();
            }}
          >
            <span className="apple-list-label">Reload file</span>
            <span className="mobile-data-chevron" aria-hidden="true">›</span>
          </button>
          <button
            type="button"
            className="apple-list-row mobile-data-row-btn"
            onClick={() => {
              onClose();
              onImport();
            }}
          >
            <span className="apple-list-label">Import JSON</span>
            <span className="mobile-data-chevron" aria-hidden="true">›</span>
          </button>
          <button
            type="button"
            className="apple-list-row mobile-data-row-btn"
            onClick={() => {
              onExport();
              onClose();
            }}
          >
            <span className="apple-list-label">Export JSON</span>
            <span className="mobile-data-chevron" aria-hidden="true">›</span>
          </button>
        </div>

        <div className="apple-list-group mobile-data-group">
          <button
            type="button"
            className="apple-list-row mobile-data-row-btn"
            onClick={() => {
              onClose();
              onClearAll();
            }}
          >
            <span className="apple-list-label mobile-data-danger">Delete all data</span>
            <span className="mobile-data-chevron" aria-hidden="true">›</span>
          </button>
        </div>
      </section>
    </div>,
    document.body
  );
}
