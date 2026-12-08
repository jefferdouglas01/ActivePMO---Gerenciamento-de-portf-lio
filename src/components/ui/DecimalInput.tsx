import React, { useEffect, useState } from 'react';
import { formatBrazilianNumber, parseBrazilianNumber } from '../../lib/formatters';

interface DecimalInputProps {
  value: number;
  onChange: (nextValue: number) => void;
  decimals?: number;
  allowNegative?: boolean;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  className?: string;
  id?: string;
  name?: string;
  title?: string;
}

/**
 * Controlled numeric input supporting Brazilian decimal comma and dot thousands (e.g. 1.150.585,40 or 0,75).
 */
export function DecimalInput({
  value,
  onChange,
  decimals = 2,
  allowNegative = false,
  disabled = false,
  required = false,
  placeholder = '0,00',
  className = '',
  id,
  name,
  title,
}: DecimalInputProps) {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState(() => formatBrazilianNumber(value, decimals));

  useEffect(() => {
    if (!focused) {
      setText(formatBrazilianNumber(value, decimals));
    }
  }, [value, decimals, focused]);

  const handleFocus = () => {
    setFocused(true);
    if (value === 0) {
      setText('');
    } else {
      // Remove thousand dots while editing so user edits freely with decimal comma
      setText(value.toFixed(decimals).replace('.', ','));
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    // Allow digits, comma, dot, and optional leading minus
    const pattern = allowNegative ? /[^0-9.,-]/g : /[^0-9.,]/g;
    const sanitized = raw.replace(pattern, '');
    setText(sanitized);

    if (!sanitized || sanitized === '-' || sanitized === ',') {
      onChange(0);
      return;
    }
    const parsed = parseBrazilianNumber(sanitized);
    onChange(allowNegative ? parsed : Math.max(0, parsed));
  };

  const handleBlur = () => {
    setFocused(false);
    const parsed = parseBrazilianNumber(text);
    const normalized = allowNegative ? parsed : Math.max(0, parsed);
    onChange(normalized);
    setText(formatBrazilianNumber(normalized, decimals));
  };

  return (
    <input
      id={id}
      name={name}
      title={title}
      type="text"
      inputMode="decimal"
      disabled={disabled}
      required={required}
      value={text}
      placeholder={placeholder}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
}
