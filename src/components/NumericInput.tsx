import React, { useEffect, useState } from 'react';

interface NumericInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
}

export function NumericInput({
  value,
  onValueChange,
  min,
  max,
  placeholder = '0',
  onFocus,
  onBlur,
  ...rest
}: NumericInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(value === 0 ? '' : String(value));

  useEffect(() => {
    if (!focused) {
      setDraft(value === 0 ? '' : String(value));
    }
  }, [value, focused]);

  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      placeholder={placeholder}
      value={focused ? draft : value === 0 ? '' : String(value)}
      onFocus={(e) => {
        setFocused(true);
        setDraft(value === 0 ? '' : String(value));
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        const parsed = draft.trim() === '' ? 0 : Number(draft);
        let next = Number.isFinite(parsed) ? parsed : 0;
        if (min !== undefined) next = Math.max(min, next);
        if (max !== undefined) next = Math.min(max, next);
        onValueChange(next);
        setDraft(next === 0 ? '' : String(next));
        onBlur?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw === '' || raw === '-') {
          onValueChange(min !== undefined && min > 0 ? min : 0);
          return;
        }
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          let next = parsed;
          if (min !== undefined) next = Math.max(min, next);
          if (max !== undefined) next = Math.min(max, next);
          onValueChange(next);
        }
      }}
    />
  );
}
