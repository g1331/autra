import { Plus } from 'lucide-react';
import { useLocale } from '../../i18n';
import { Button, iconSize } from '../../shared/ui';

export function DiagAddButton({
  label,
  testId,
  disabled,
  disabledReason,
  variant = 'primary',
  onClick,
}: {
  label: string;
  testId: string;
  disabled: boolean;
  disabledReason?: string;
  variant?: 'primary' | 'secondary';
  onClick: () => void;
}) {
  return (
    <Button
      variant={variant}
      size="sm"
      className="diag-add-btn"
      icon={<Plus size={iconSize.inline} aria-hidden="true" />}
      data-testid={testId}
      disabled={disabled}
      disabledReason={disabled ? disabledReason : undefined}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

export function DiagRowActions({
  onLocate,
  onDelete,
  deleteDisabled,
  deleteTestId,
  deleteDisabledReason,
}: {
  onLocate?: () => void;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  deleteTestId?: string;
  deleteDisabledReason?: string;
}) {
  const { t } = useLocale();
  if (!onLocate && !onDelete) return <span className="secondary">—</span>;
  return (
    <div className="diag-row-actions">
      {onLocate ? (
        <Button variant="ghost" size="sm" className="comm-locate-btn" onClick={onLocate}>
          {t('action.locate')}
        </Button>
      ) : null}
      {onDelete ? (
        <Button
          variant="ghost"
          size="sm"
          className="diag-delete-btn"
          data-testid={deleteTestId}
          disabled={deleteDisabled}
          disabledReason={deleteDisabled ? deleteDisabledReason : undefined}
          onClick={onDelete}
        >
          {t('editor.diag.crud.deleteBtn')}
        </Button>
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
  actionVariant = 'secondary',
  onCreate,
}: {
  colSpan: number;
  message: string;
  actionLabel?: string;
  actionTestId?: string;
  canCreate: boolean;
  disabledReason?: string;
  actionVariant?: 'primary' | 'secondary';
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
              variant={actionVariant}
              disabled={!canCreate}
              disabledReason={disabledReason}
              onClick={onCreate}
            />
          ) : null}
        </div>
      </td>
    </tr>
  );
}
