import type { CSSProperties, ReactNode } from 'react';

interface AIPluginProviderSectionProps {
  title: string;
  hint?: string;
  icon?: ReactNode;
  badge?: ReactNode;
  staggerIndex?: number;
  children: ReactNode;
}

export function AIPluginProviderSection({
  title,
  hint,
  icon,
  badge,
  staggerIndex = 0,
  children,
}: AIPluginProviderSectionProps) {
  return (
    <section
      className="gn-section"
      style={{ '--gn-stagger-index': staggerIndex } as CSSProperties}
    >
      <header className="gn-section-head">
        <div className="gn-section-head-main">
          {icon && <span className="gn-section-icon" aria-hidden="true">{icon}</span>}
          <div className="gn-section-copy">
            <h3 className="gn-section-title">{title}</h3>
            {hint && <p className="gn-section-hint">{hint}</p>}
          </div>
        </div>
        {badge && <div className="gn-section-badge">{badge}</div>}
      </header>
      <div className="gn-section-body">{children}</div>
    </section>
  );
}
