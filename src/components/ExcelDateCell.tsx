import React from 'react';
import { CalendarDateField } from './CalendarDateField';

interface ExcelDateCellProps {
  value: string;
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
}) => (
  <CalendarDateField
    value={value}
    ariaLabel={ariaLabel}
    mobileLarge={mobileLarge}
    showHint={false}
    inputRef={inputRef}
    onChange={onChange}
    onBlurCommit={onBlurCommit}
    onEnter={onEnterRow}
  />
);
