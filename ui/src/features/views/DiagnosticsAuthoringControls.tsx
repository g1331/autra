import { Plus } from 'lucide-react';
import { useLocale } from '../../i18n';
import { iconSize } from '../../shared/ui/icons';

export function DiagAddButton({
  label,
  testId,
  disabled,
  title,
  onClick,
}: {
  label: string;
  testId: string;
  disabled: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="primary-button diag-add-btn"
      data-testid={testId}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <Plus size={iconSize.inline} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

export function DiagRowActions({
  onLocate,
  onDelete,
  deleteDisabled,
  deleteTestId,
  deleteTitle,
}: {
  onLocate?: () => void;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  deleteTestId?: string;
  deleteTitle?: string;
}) {
  const { t } = useLocale();
  if (!onLocate && !onDelete) return <span className="secondary">—</span>;
  return (
    <div className="diag-row-actions">
      {onLocate ? (
        <button type="button" className="ghost-button comm-locate-btn" onClick={onLocate}>
          {t('action.locate')}
        </button>
      ) : null}
      {onDelete ? (
        <button
          type="button"
          className="ghost-button diag-delete-btn"
          data-testid={deleteTestId}
          disabled={deleteDisabled}
          title={deleteTitle}
          onClick={onDelete}
        >
          {t('editor.diag.crud.deleteBtn')}
        </button>
      ) : null}
    </div>
  );
}

export function DiagEmptyCta({
  colSpan,
  message,
  actionLabel,
  actionTestId,
  canCreate,
  disabledReason,
  onCreate,
}: {
  colSpan: number;
  message: string;
  actionLabel?: string;
  actionTestId?: string;
  canCreate: boolean;
  disabledReason?: string;
  onCreate?: () => void;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className="empty-table-cell">
        <div className="diag-empty-cta">
          <p>{message}</p>
          {actionLabel && actionTestId && onCreate ? (
            <DiagAddButton
              label={actionLabel}
              testId={actionTestId}
              disabled={!canCreate}
              title={disabledReason}
              onClick={onCreate}
            />
          ) : null}
        </div>
      </td>
    </tr>
  );
}
