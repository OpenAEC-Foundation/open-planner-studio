import { useCallback, useId, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Dialog, DialogHeader } from '@/components/common/Dialog';

export interface PendingQuestionButton {
  label: ReactNode;
  onClick: () => void;
  variant: 'primary' | 'secondary';
  glow?: boolean;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  dataOps?: string;
  dataOpsValue?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
}

interface PendingQuestionDialogProps {
  title: ReactNode;
  onCancel: () => void;
  onConfirm?: () => void;
  children: ReactNode;
  bodyClassName: string;
  buttons: PendingQuestionButton[];
  initialFocusRef?: RefObject<HTMLButtonElement | null>;
  overlayClassName?: string;
  stopBackdropPropagation?: boolean;
  panelSizeClassName: string;
  panelProps?: Record<string, unknown>;
  footerClassName?: string;
  footerAside?: ReactNode;
  buttonsWrapperClassName?: string;
  blockFileShortcuts?: boolean;
}

export function PendingQuestionDialog({
  title, onCancel, onConfirm, children, bodyClassName, buttons, initialFocusRef,
  overlayClassName = 'bg-black/60 z-[90]', stopBackdropPropagation = false,
  panelSizeClassName, panelProps,
  footerClassName = 'flex justify-end gap-2 px-4 py-3 border-t border-border',
  footerAside, buttonsWrapperClassName, blockFileShortcuts = false,
}: PendingQuestionDialogProps) {
  const titleId = useId();
  const focusInitial = useCallback(() => initialFocusRef?.current ?? null, [initialFocusRef]);
  const stopFileShortcuts = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && ['s', 'o'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const renderedButtons = buttons.map((button, index) => (
    <button
      key={index}
      type="button"
      ref={button.buttonRef}
      className={`btn btn--sm btn--${button.variant}${button.glow ? ' shadow-[var(--shadow-glow)]' : ''}${button.className ? ` ${button.className}` : ''}`}
      onClick={button.onClick}
      disabled={button.disabled}
      title={button.title}
      {...(button.dataOps ? { [button.dataOps]: button.dataOpsValue ?? true } : {})}
    >
      {button.label}
    </button>
  ));
  return (
    <Dialog
      onCancel={onCancel}
      onConfirm={onConfirm}
      focusedButtonOwnsEnter
      initialFocus={initialFocusRef ? focusInitial : undefined}
      overlayClassName={overlayClassName}
      stopBackdropPropagation={stopBackdropPropagation}
      panelClassName={`bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] ${panelSizeClassName} flex flex-col overflow-hidden`}
      panelProps={{ ...panelProps, 'aria-labelledby': titleId, ...(blockFileShortcuts ? { onKeyDown: stopFileShortcuts } : {}) }}
    >
      <DialogHeader titleId={titleId} title={title} onClose={onCancel} />
      <div className={bodyClassName}>{children}</div>
      <div className={footerClassName}>
        {footerAside}
        {buttonsWrapperClassName ? <div className={buttonsWrapperClassName}>{renderedButtons}</div> : renderedButtons}
      </div>
    </Dialog>
  );
}
