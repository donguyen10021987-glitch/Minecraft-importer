import React from 'react';
import { parseMcFormatting } from '../utils/mcText';

interface FormattedMcTextProps {
  text: string;
  className?: string;
}

export const FormattedMcText: React.FC<FormattedMcTextProps> = ({
  text,
  className,
}) => {
  const segments = parseMcFormatting(text);

  if (segments.length === 0) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={className}>
      {segments.map((seg, idx) => (
        <span
          key={idx}
          style={seg.color ? { color: seg.color } : undefined}
          className={`${seg.bold ? 'font-bold' : ''} ${seg.italic ? 'italic' : ''}`}
        >
          {seg.text}
        </span>
      ))}
    </span>
  );
};
