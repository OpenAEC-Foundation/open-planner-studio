import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { useTranslation } from 'react-i18next';
import { Select } from '@/components/common/Select';
import { HoverTooltip } from '@/components/canvas/HoverTooltip';
import { StatusBanner } from '@/components/panels/StatusBanner';
import { useAppStore } from '@/state/appStore';
import { placementOf } from '@/state/currentPlacement';
import {
  formatTaskDurationInput,
  parseTaskDurationInput,
  taskDurationInputContext,
  timeWithParsedDuration,
  type ParsedTaskDuration,
  type TaskUnitConversion,
} from '@/utils/taskDurationInput';
import { durationSuffixesFrom, effHoursPerDay, formatTaskDurationText } from '@/utils/taskDuration';
import { durationUnitChange, hasDerivedDuration, isFixedWorkTask } from '@/utils/durationUnitChange';
import { localizeDecimalPoint } from '@/utils/reportNumber';
import { useEffectiveDurationDisplay, usePhaseDurationUnit, useProfileCountsWorkdays } from '@/hooks/useDurationMeasure';
import { useDisclosure } from '@/hooks/useDisclosure';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import type { WorkCalendar } from '@/types/calendar';
import type { Task, TaskDurationUnit } from '@/types/task';

export function TaskDurationField({ task, calendar, onChange, onConvertUnit }: {
  task: Task;
  calendar: WorkCalendar;
  onChange: (patch: Partial<Task>) => void;
  onConvertUnit: (target: TaskDurationUnit, conversion: TaskUnitConversion) => void;
}) {
  const { t, i18n } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  const allowMixedDayHour = useAppStore((s) => s.ui.allowMixedDayHour);
  const defaultWorkRule = useAppStore((s) => s.project.defaultWorkRule);
  const countsWorkdays = useProfileCountsWorkdays();
  const display = useEffectiveDurationDisplay();
  const hoursPerDay = effHoursPerDay(calendar);
  const phaseUnit = usePhaseDurationUnit();
  const inputContext = taskDurationInputContext(task, { countsWorkdays, hoursPerDay, display });
  const phase = phaseUnit(task);
  const phaseShownUnit = display === 'auto' ? phase?.unit : undefined;
  const seed = localizeDecimalPoint(formatTaskDurationInput(task, {
    shownUnit: phaseShownUnit ?? inputContext.shownUnit, hoursPerDay: phase?.hoursPerDay ?? inputContext.hoursPerDay,
  }), i18n.language);
  const fixedWork = isFixedWorkTask(task, defaultWorkRule);
  const [value, setValue] = useState(seed);
  const [message, setMessage] = useState<string | null>(null);
  const [notExact, setNotExact] = useState<string | null>(null);
  const [infoVisible, { open, close }] = useDisclosure();
  const infoButtonRef = useRef<HTMLButtonElement>(null);
  const [infoAnchor, syncInfoAnchor] = useAnchoredPopover(infoButtonRef, infoVisible);
  const awaitFreshInfoHover = useRef(false);
  const infoId = useId();
  const [commitTick, setCommitTick] = useState(0);
  const derived = hasDerivedDuration(task);
  const showUnitControls = allowMixedDayHour;

  useEffect(() => {
    if (!showUnitControls) {
      awaitFreshInfoHover.current = true;
      close();
    }
  }, [showUnitControls, close]);

  useEffect(() => {
    setValue(seed);
    setMessage(null);
    setNotExact(null);
  }, [task.id, seed, calendar, commitTick]);

  const committed = () => {
    setMessage(null);
    setNotExact(null);
    setCommitTick((n) => n + 1);
  };

  const apply = (parsed: ParsedTaskDuration) => {
    onChange({ time: timeWithParsedDuration(task.time, parsed, calendar) });
    committed();
  };

  const commitInput = () => {
    if (derived) return;
    setNotExact(null);
    const parsed = parseTaskDurationInput(value, task.time.durationUnit, inputContext);
    if (!parsed) {
      setMessage(t('duration.invalid'));
      setValue(seed);
      return;
    }
    apply(parsed);
  };

  const requestUnit = (target: TaskDurationUnit) => {
    const placement = placementOf(useAppStore.getState())(task.id);
    const change = durationUnitChange(task, target, { calendar, countsWorkdays, defaultWorkRule, placement });
    if (change.kind === 'stale') {
      setNotExact(null);
      setMessage(t('duration.calculateFirst'));
      return;
    }
    if (change.kind === 'notExact') {
      setMessage(null);
      setNotExact(formatTaskDurationText(task, hoursPerDay, { display, phaseUnit, suffixes: durationSuffixesFrom(tCommon), locale: i18n.language }));
      return;
    }
    if (change.kind !== 'change') return;
    onConvertUnit(target, change.conversion);
    committed();
  };


  const showInfo = () => {
    syncInfoAnchor();
    open();
  };

  const showInfoOnHover = () => {
    if (awaitFreshInfoHover.current) return;
    showInfo();
  };

  const showInfoOnPointerMove = () => {
    if (!awaitFreshInfoHover.current) return;
    awaitFreshInfoHover.current = false;
    showInfo();
  };

  const hideInfoOnMouseLeave = () => {
    awaitFreshInfoHover.current = false;
    close();
  };

  return (
    <div className="flex flex-col gap-1.5" data-ops-task-duration>
      <div className="flex min-w-0 items-center gap-1.5">
        <input
          type="text"
          value={value}
          onFocus={event => {
            if (event.currentTarget.dataset.opsRefocus !== 'true') event.currentTarget.select();
          }}
          onChange={(event) => setValue(event.target.value)}
          onBlur={commitInput}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              (event.currentTarget as HTMLInputElement).blur();
            }
          }}
          disabled={derived}
          aria-label={t('duration.label')}
          className="input h-9 min-w-0 flex-1 !px-2.5 !py-0 !text-small !leading-4 disabled:opacity-50"
          data-ops-duration-value
        />
        {showUnitControls && (
          <>
            <div className="shrink-0">
              <Select
                aria-label={t('duration.unit')}
                className="ops-select__trigger--duration"
                fitWidestOption
                value={phaseShownUnit ?? task.time.durationUnit}
                onChange={(next) => requestUnit(next as TaskDurationUnit)}
                disabled={derived}
                options={[
                  { value: 'days', label: t('duration.days'), disabled: fixedWork },
                  { value: 'hours', label: t('duration.hours') },
                ]}
              />
            </div>
            <span className="inline-flex aspect-square shrink-0 self-stretch">
              <button
                ref={infoButtonRef}
                type="button"
                className="inline-flex h-full w-full items-center justify-center rounded-[5px] text-text-secondary hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                aria-label={t('duration.unitInfo')}
                aria-describedby={infoVisible ? infoId : undefined}
                onMouseEnter={showInfoOnHover}
                onMouseLeave={hideInfoOnMouseLeave}
                onPointerMove={showInfoOnPointerMove}
                onFocus={showInfo}
                onBlur={() => close()}
                data-ops-duration-info
              >
                <Icon id="help.context-hint" size={14} aria-hidden="true" />
              </button>
              {infoVisible && infoAnchor && (
                <HoverTooltip
                  left={infoAnchor.left}
                  top={infoAnchor.top}
                  placement="before-anchor"
                  anchorWidth={infoAnchor.width}
                  className="duration-unit-tooltip"
                  id={infoId}
                >
                  {t('duration.unitInfo')}
                </HoverTooltip>
              )}
            </span>
          </>
        )}
      </div>
      {notExact && (
        <StatusBanner tone="warning" inline bannerProps={{ 'data-ops-duration-not-exact': true }}>
          <span className="!text-small">{t('duration.conversionNotExact', { value: notExact })}</span>
        </StatusBanner>
      )}
      {message && (
        <div className="!text-small text-text-secondary" role="status" data-ops-duration-message>
          {message}
        </div>
      )}
    </div>
  );
}
