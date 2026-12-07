import React, { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { formatDmyDate, parseDmyToYyyyMmDd } from '../lib/businessDay';

interface ExcelDateCellProps {
  value: string; // YYYY-MM-DD
  ariaLabel?: string;
  mobileLarge?: boolean;
  inputRef?: (el: HTMLInputElement | null) => void;
  onChange: (nextYyyyMmDd: string) => void;
  onBlurCommit?: (nextYyyyMmDd: string) => void;
  onEnterRow?: () => void;
}

export const ExcelDateCell: React.FC<ExcelDateCellProps> = ({
  value,
  ariaLabel,
  mobileLarge = false,
  inputRef,
  onChange,
  onBlurCommit,
  onEnterRow,
}) => {
  const [text, setText] = useState(() => formatDmyDate(value));
  const nativePickerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setText(formatDmyDate(value));
  }, [value]);

  const commitText = (): string => {
    const parsed = parseDmyToYyyyMmDd(text);
    if (parsed) {
      if (parsed !== value) {
        onChange(parsed);
      }
      setText(formatDmyDate(parsed));
      return parsed;
    }
    setText(formatDmyDate(value));
    return value;
  };

  const openPicker = () => {
    const el = nativePickerRef.current;
    if (!el) return;
    const withShowPicker = el as HTMLInputElement & { showPicker?: () => void };
    if (typeof withShowPicker.showPicker === 'function') {
      try {
        withShowPicker.showPicker();
        return;
      } catch {
        // fallback below
      }
    }
    el.focus();
    el.click();
  };

  return (
    <div className="relative flex items-center w-full h-full">
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        value={text}
        placeholder="DD/MM/YYYY"
        aria-label={ariaLabel}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const val = e.target.value;
          setText(val);
          const parsed = parseDmyToYyyyMmDd(val);
          if (parsed) {
            onChange(parsed);
          }
        }}
        onBlur={() => {
          const finalVal = commitText();
          if (onBlurCommit) {
            onBlurCommit(finalVal);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const finalVal = commitText();
            if (onBlurCommit && finalVal !== value) {
              onBlurCommit(finalVal);
            }
            if (onEnterRow) {
              onEnterRow();
            }
          }
        }}
        className={`w-full h-full font-mono-num bg-transparent text-slate-950 placeholder:text-slate-500 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-emerald-700 ${
          mobileLarge
            ? 'pl-3 pr-11 py-2 text-base font-semibold'
            : 'pl-2 pr-7 py-1 text-[13px]'
        }`}
      />
      <button
        type="button"
        tabIndex={-1}
        onMouseDown={(e) => {
          e.preventDefault();
          openPicker();
        }}
        onClick={() => openPicker()}
        aria-label="Open calendar picker"
        title="Pick travel date"
        className={`absolute text-slate-600 hover:text-slate-950 rounded cursor-pointer flex items-center justify-center ${
          mobileLarge ? 'right-0 w-11 h-11' : 'right-1 p-1'
        }`}
      >
        <Calendar className={mobileLarge ? 'w-5 h-5' : 'w-3.5 h-3.5'} />
      </button>
      <input
        ref={nativePickerRef}
        type="date"
        tabIndex={-1}
        value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''}
        onChange={(e) => {
          const picked = e.target.value;
          if (/^\d{4}-\d{2}-\d{2}$/.test(picked)) {
            setText(formatDmyDate(picked));
            onChange(picked);
            if (onBlurCommit) {
              onBlurCommit(picked);
            }
          }
        }}
        className="sr-only pointer-events-none"
        aria-hidden="true"
      />
    </div>
  );
};
