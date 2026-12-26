import type { ReactNode } from 'react';
import { Icon } from './Icon';

export function Section({ title, count, children, meta }: {
  title: string; count: number; children: ReactNode; meta?: string;
}) {
  return <details open className="section">
    <summary><h2>{title}</h2><span className="count">{count}</span>
      <span className="meta">{meta}</span><Icon name="down" size={16} />
    </summary>
    {children}
  </details>;
}
