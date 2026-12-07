import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus } from 'lucide-react';

interface ExcelComboboxCellProps {
  value: string;
  options: string[];
  placeholder?: string;
  addLabel?: string;
  onChange: (nextVal: string) => void;
  onAddNewOption?: (newVal: string) => void | Promise<void>;
  onNavigateNext?: () => void;
  onEnterRow?: () => void;
  inputRef?: (el: HTMLInputElement | null) => void;
  ariaLabel?: string;
}

export const ExcelComboboxCell: React.FC<ExcelComboboxCellProps> = ({
  value,
  options,
  placeholder = '',
  addLabel = 'Add new',
  onChange,
  onAddNewOption,
  onNavigateNext,
  onEnterRow,
  inputRef,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [queryText, setQueryText] = useState(value);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [addingCustom, setAddingCustom] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 180,
  });

  const localInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setQueryText(value);
  }, [value]);

  const updatePosition = () => {
    const el = localInputRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setCoords({
      top: rect.bottom + 2,
      left: Math.min(rect.left, window.innerWidth - Math.max(rect.width, 190) - 8),
      width: Math.max(rect.width, 190),
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handleScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        localInputRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      setAddingCustom(false);
      setQueryText(value);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open, value]);

  const trimmedQuery = queryText.trim().toLowerCase();
  const filtered =
    !trimmedQuery || queryText === value
      ? options
      : options.filter((opt) => opt.toLowerCase().includes(trimmedQuery));

  const exactMatch = options.some(
    (opt) => opt.trim().toLowerCase() === trimmedQuery,
  );
  const showQuickAdd = Boolean(
    onAddNewOption && trimmedQuery.length > 0 && !exactMatch,
  );

  const selectOption = async (opt: string, moveNext = false) => {
    onChange(opt);
    setQueryText(opt);
    setOpen(false);
    setAddingCustom(false);
    if (moveNext && onNavigateNext) {
      requestAnimationFrame(() => onNavigateNext());
    }
  };

  const handleAddAndSelect = async (newRaw: string, moveNext = false) => {
    const cleaned = newRaw.trim();
    if (!cleaned) return;
    if (onAddNewOption) {
      await onAddNewOption(cleaned);
    }
    await selectOption(cleaned, moveNext);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightIdx(0);
      } else {
        const total = filtered.length + (showQuickAdd ? 1 : 0);
        if (total > 0) setHighlightIdx((prev) => (prev + 1) % total);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open) {
        const total = filtered.length + (showQuickAdd ? 1 : 0);
        if (total > 0) setHighlightIdx((prev) => (prev - 1 + total) % total);
      }
      return;
    }

    if (e.key === 'Escape') {
      setOpen(false);
      setAddingCustom(false);
      setQueryText(value);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (open) {
        if (filtered.length > 0 && highlightIdx < filtered.length) {
          selectOption(filtered[highlightIdx], false);
          if (onEnterRow) onEnterRow();
          return;
        }
        if (showQuickAdd) {
          handleAddAndSelect(queryText, false);
          if (onEnterRow) onEnterRow();
          return;
        }
      }
      if (queryText.trim() && queryText.trim() !== value) {
        if (exactMatch) {
          const found = options.find((o) => o.toLowerCase() === trimmedQuery);
          if (found) selectOption(found, false);
        } else if (onAddNewOption) {
          handleAddAndSelect(queryText, false);
        }
      }
      setOpen(false);
      if (onEnterRow) onEnterRow();
      return;
    }

    if (e.key === 'Tab') {
      if (open && queryText.trim() && queryText.trim() !== value) {
        if (filtered.length > 0 && highlightIdx < filtered.length) {
          onChange(filtered[highlightIdx]);
          setQueryText(filtered[highlightIdx]);
        } else if (showQuickAdd && onAddNewOption) {
          void handleAddAndSelect(queryText, false);
        }
      }
      setOpen(false);
      setAddingCustom(false);
    }
  };

  return (
    <div className="relative w-full h-full">
      <input
        ref={(el) => {
          localInputRef.current = el;
          if (inputRef) inputRef(el);
        }}
        type="text"
        value={queryText}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onFocus={(e) => {
          updatePosition();
          setOpen(true);
          setHighlightIdx(0);
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setQueryText(e.target.value);
          setOpen(true);
          setHighlightIdx(0);
        }}
        onKeyDown={handleKeyDown}
        className="w-full h-full px-2.5 py-2 text-[14px] bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-emerald-700 truncate"
      />

      {open &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              zIndex: 9999,
            }}
            className="bg-white border border-slate-300 shadow-lg rounded-sm max-h-64 overflow-y-auto text-[14px]"
          >
            {filtered.length === 0 && !showQuickAdd && (
              <div className="px-3 py-2 text-xs text-slate-500">No matches</div>
            )}

            {filtered.map((opt, idx) => (
              <button
                key={opt}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  void selectOption(opt, true);
                }}
                onMouseEnter={() => setHighlightIdx(idx)}
                className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer ${
                  idx === highlightIdx
                    ? 'bg-emerald-600 text-white'
                    : opt === value
                      ? 'bg-emerald-50 text-emerald-900 font-medium'
                      : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                <span className="truncate">{opt}</span>
              </button>
            ))}

            {showQuickAdd && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  void handleAddAndSelect(queryText, true);
                }}
                className={`w-full text-left px-3 py-2 border-t border-slate-200 flex items-center gap-1.5 font-medium cursor-pointer ${
                  highlightIdx === filtered.length
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-50 text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {addLabel}: &ldquo;{queryText.trim()}&rdquo;
                </span>
              </button>
            )}

            {onAddNewOption && !showQuickAdd && (
              <div className="border-t border-slate-200 bg-slate-50">
                {!addingCustom ? (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setAddingCustom(true);
                      setCustomInput('');
                      setTimeout(() => customInputRef.current?.focus(), 20);
                    }}
                    className="w-full text-left px-3 py-2 text-emerald-700 hover:bg-emerald-50 font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>{addLabel}</span>
                  </button>
                ) : (
                  <div
                    className="p-2 flex items-center gap-1.5"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <input
                      ref={customInputRef}
                      type="text"
                      value={customInput}
                      onChange={(e) => setCustomInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddAndSelect(customInput, true);
                        } else if (e.key === 'Escape') {
                          setAddingCustom(false);
                        }
                      }}
                      placeholder="Type & press Enter"
                      className="flex-1 min-w-0 px-2 py-1 text-xs border border-slate-300 rounded-sm bg-white outline-none focus:border-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddAndSelect(customInput, true)}
                      className="px-2 py-1 text-xs font-medium bg-emerald-700 text-white rounded-sm hover:bg-emerald-800 cursor-pointer shrink-0"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
};
