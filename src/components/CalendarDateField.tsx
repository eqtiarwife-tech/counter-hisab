import React, { useEffect, useRef, useState } from 'react';
import { adjustCalendarDate, formatDmyDate, parseDmyToYyyyMmDd } from '../lib/businessDay';

interface CalendarDateFieldProps {
  value: string;
  ariaLabel?: string;
  mobileLarge?: boolean;
  inputRef?: (element: HTMLInputElement | null) => void;
  inputClassName?: string;
  showHint?: boolean;
  ariaInvalid?: boolean;
  onChange: (nextYyyyMmDd: string) => void;
  onBlurCommit?: (nextYyyyMmDd: string) => void;
  onEnter?: () => void;
}

export const CalendarDateField: React.FC<CalendarDateFieldProps> = ({
  value,
  ariaLabel,
  mobileLarge = false,
  inputRef,
  inputClassName = '',
  showHint = false,
  ariaInvalid,
  onChange,
  onBlurCommit,
  onEnter,
}) => {
  const [text, setText] = useState(() => formatDmyDate(value));
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const valueRef = useRef(value);

  useEffect(() => {
    valueRef.current = value;
    setText(formatDmyDate(value));
  }, [value]);

  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const direction = event.deltaY < 0 ? 1 : -1;
      const unit = event.ctrlKey ? 'year' : event.shiftKey ? 'month' : 'day';
      const current = valueRef.current;
      const next = adjustCalendarDate(current, direction, unit);
      if (next === current) return;
      valueRef.current = next;
      setText(formatDmyDate(next));
      onChange(next);
    };
    field.addEventListener('wheel', onWheel, { passive: false });
    return () => field.removeEventListener('wheel', onWheel);
  }, [onChange, value]);

  const commitText = (): string => {
    const parsed = parseDmyToYyyyMmDd(text);
    const current = valueRef.current;
    const next = parsed ?? current;
    if (parsed && parsed !== current) {
      valueRef.current = parsed;
      onChange(parsed);
    }
    setText(formatDmyDate(next));
    onBlurCommit?.(next);
    return next;
  };

  return (
    <div className="flex w-full flex-col">
      <input
        ref={(element) => {
          fieldRef.current = element;
          inputRef?.(element);
        }}
        type="text"
        inputMode="numeric"
        value={text}
        placeholder="DD/MM/YYYY"
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        title="Scroll to change date"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const nextText = event.target.value;
          setText(nextText);
          const parsed = parseDmyToYyyyMmDd(nextText);
          if (parsed) {
            valueRef.current = parsed;
            onChange(parsed);
          }
        }}
        onBlur={() => commitText()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commitText();
            onEnter?.();
          }
        }}
        className={`${mobileLarge
          ? 'w-full min-h-[38px] px-3 py-1 text-base font-semibold'
          : 'w-full min-h-[30px] px-2 py-1 text-[13px]'
        } box-border min-w-0 font-mono-num bg-transparent text-slate-950 placeholder:text-slate-500 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-emerald-700 ${inputClassName}`}
      />
      {showHint && (
        <span className="px-1 text-[9px] leading-[11px] text-slate-500 whitespace-nowrap">
          Scroll to change date
        </span>
      )}
    </div>
  );
};
