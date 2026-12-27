import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'antd';
import { DeclarativeFormNode, resolveToneColors, type TranslateFn } from './DeclarativeFormNode';
import type { JSONValue, UINode, UITone } from './types';

export interface DeclarativeV2Props {
  node: UINode;
  disabled: boolean;
  invoke: (command: string, args: JSONValue) => void;
  tr: TranslateFn;
  renderChild: (child: UINode, index: number) => React.ReactNode;
}

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  oldNo?: number;
  newNo?: number;
  text: string;
}

export function computeUnifiedLineDiff(beforeText: string, afterText: string): DiffLine[] {
  if (beforeText === afterText) {
    if (beforeText === '') return [];
    return beforeText.split('\n').map((line, idx) => ({ kind: 'same', oldNo: idx + 1, newNo: idx + 1, text: line }));
  }
  const a = beforeText === '' ? [] : beforeText.split('\n');
  const b = afterText === '' ? [] : afterText.split('\n');
  if (a.length * b.length > 40000) {
    return [
      ...a.map((text, i): DiffLine => ({ kind: 'del', oldNo: i + 1, text })),
      ...b.map((text, i): DiffLine => ({ kind: 'add', newNo: i + 1, text })),
    ];
  }
  const cols = b.length + 1;
  const dp = new Int32Array((a.length + 1) * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i * cols + j] = a[i] === b[j]
        ? dp[(i + 1) * cols + (j + 1)] + 1
        : Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ kind: 'same', oldNo: i + 1, newNo: j + 1, text: a[i] }); i += 1; j += 1; }
    else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) { out.push({ kind: 'del', oldNo: i + 1, text: a[i] }); i += 1; }
    else { out.push({ kind: 'add', newNo: j + 1, text: b[j] }); j += 1; }
  }
  while (i < a.length) { out.push({ kind: 'del', oldNo: i + 1, text: a[i] }); i += 1; }
  while (j < b.length) { out.push({ kind: 'add', newNo: j + 1, text: b[j] }); j += 1; }
  return out;
}

export function ToneBadgePill({ label, tone }: { label: string; tone?: UITone }) {
  const p = resolveToneColors(tone);
  return (
    <span className="plugin-ui-badge" style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 600, lineHeight: 1.4, color: p.fg, background: p.bg, border: `1px solid ${p.border}` }}>
      {label}
    </span>
  );
}

const surfaceCard: React.CSSProperties = { border: '1px solid var(--gn-br-1)', borderRadius: 10, background: 'var(--gn-bg-panel)', overflow: 'hidden' };
const surfaceHeader: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 12px', borderBottom: '1px solid var(--gn-br-1)', background: 'var(--gn-bg-panel-2)', gap: 8 };

function TabsView({ node, tr, renderChild }: Pick<DeclarativeV2Props, 'node' | 'tr' | 'renderChild'>) {
  const children = node.children ?? [];
  const [activeIndex, setActiveIndex] = useState(0);
  const prevNodeRef = useRef(node);
  useEffect(() => {
    if (prevNodeRef.current !== node) {
      prevNodeRef.current = node;
      setActiveIndex(0);
    }
  }, [node]);
  const current = activeIndex < children.length ? activeIndex : 0;
  return (
    <div className="plugin-ui-tabs" style={surfaceCard}>
      <div role="tablist" style={{ display: 'flex', gap: 4, padding: '6px 8px', borderBottom: '1px solid var(--gn-br-1)', background: 'var(--gn-bg-panel-2)', flexWrap: 'wrap' }}>
        {children.map((child, idx) => {
          const active = idx === current;
          return (
            <button key={idx} type="button" role="tab" aria-selected={active} onClick={() => setActiveIndex(idx)}
              style={{ padding: '5px 12px', borderRadius: 6, border: active ? '1px solid var(--gn-br-2)' : '1px solid transparent', background: active ? 'var(--gn-bg-panel)' : 'transparent', color: active ? 'var(--gn-fg-1)' : 'var(--gn-fg-3)', fontWeight: active ? 600 : 500, fontSize: 12.5, cursor: 'pointer' }}>
              {child.title || `${tr('plugin.ui.tab_untitled', 'Tab')} ${idx + 1}`}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" style={{ padding: 12 }}>{children[current] ? renderChild(children[current], current) : null}</div>
    </div>
  );
}

function CollapsibleView({ node, renderChild }: Pick<DeclarativeV2Props, 'node' | 'renderChild'>) {
  const [open, setOpen] = useState<boolean>(() => Boolean(node.defaultOpen));
  const prevNodeRef = useRef(node);
  useEffect(() => {
    if (prevNodeRef.current !== node) {
      prevNodeRef.current = node;
      setOpen(Boolean(node.defaultOpen));
    }
  }, [node]);
  return (
    <div className="plugin-ui-collapsible" style={surfaceCard}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((prev) => !prev)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', border: 'none', background: 'var(--gn-bg-panel-2)', color: 'var(--gn-fg-1)', cursor: 'pointer', textAlign: 'left' }}>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 600, fontSize: 13 }}>{open ? '▾ ' : '▸ '}{node.title ?? ''}</span>
          {node.text && <span style={{ fontSize: 12, color: 'var(--gn-fg-3)' }}>{node.text}</span>}
        </span>
        {node.badge && <ToneBadgePill label={node.badge} tone="info" />}
      </button>
      {open && <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>{node.children?.map((c, i) => renderChild(c, i))}</div>}
    </div>
  );
}

function CodeBlockView({ node, tr }: Pick<DeclarativeV2Props, 'node' | 'tr'>) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
  const codeText = node.text ?? '';
  const handleCopy = () => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    void clipboard?.writeText?.(codeText);
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="plugin-ui-code" style={surfaceCard}>
      <div style={surfaceHeader}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--gn-fg-2)' }}>{node.title ?? (node.language || 'text').toUpperCase()}</span>
        <Button size="small" onClick={handleCopy}>{copied ? tr('plugin.ui.copied', 'Copied') : tr('plugin.ui.copy_code', 'Copy')}</Button>
      </div>
      <pre style={{ margin: 0, padding: '10px 12px', overflowX: 'auto', fontFamily: 'var(--gn-font-mono)', fontSize: 12, lineHeight: 1.55, color: 'var(--gn-fg-1)' }}>
        <code data-language={node.language ?? 'text'}>{codeText}</code>
      </pre>
    </div>
  );
}

function DiffBlockView({ node, tr }: Pick<DeclarativeV2Props, 'node' | 'tr'>) {
  const diffLines = useMemo(() => computeUnifiedLineDiff(node.before ?? '', node.after ?? ''), [node.before, node.after]);
  const hasDelta = diffLines.some((line) => line.kind !== 'same');
  return (
    <div className="plugin-ui-diff" style={surfaceCard}>
      {(node.title || node.language) && (
        <div style={surfaceHeader}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--gn-fg-2)' }}>{node.title ?? 'DIFF'}</span>
          {node.language && <ToneBadgePill label={node.language} />}
        </div>
      )}
      {!hasDelta && diffLines.length === 0 ? (
        <div style={{ padding: 12, fontSize: 12, color: 'var(--gn-fg-4)' }}>{tr('plugin.ui.diff_no_changes', 'No differences')}</div>
      ) : (
        <div style={{ fontFamily: 'var(--gn-font-mono)', fontSize: 12, lineHeight: 1.5, overflowX: 'auto' }}>
          {diffLines.map((line, idx) => {
            const bg = line.kind === 'add' ? 'var(--gn-accent-soft)' : line.kind === 'del' ? 'rgba(220, 38, 38, 0.12)' : 'transparent';
            const fg = line.kind === 'add' ? 'var(--gn-accent)' : line.kind === 'del' ? 'var(--gn-danger)' : 'var(--gn-fg-2)';
            return (
              <div key={idx} data-diff-kind={line.kind} style={{ display: 'flex', gap: 8, padding: '1px 12px', background: bg, color: fg, whiteSpace: 'pre' }}>
                <span style={{ width: 28, textAlign: 'right', opacity: 0.6, userSelect: 'none' }}>{line.oldNo ?? ''}</span>
                <span style={{ width: 28, textAlign: 'right', opacity: 0.6, userSelect: 'none' }}>{line.newNo ?? ''}</span>
                <span style={{ userSelect: 'none', fontWeight: 700 }}>{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}</span>
                <span>{line.text}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DeclarativeNodeV2({ node, disabled, invoke, tr, renderChild }: DeclarativeV2Props) {
  if (node.type === 'form') return <DeclarativeFormNode node={node} disabled={disabled} invoke={invoke} tr={tr} />;
  if (node.type === 'tabs') return <TabsView node={node} tr={tr} renderChild={renderChild} />;
  if (node.type === 'collapsible') return <CollapsibleView node={node} renderChild={renderChild} />;
  if (node.type === 'code') return <CodeBlockView node={node} tr={tr} />;
  if (node.type === 'diff') return <DiffBlockView node={node} tr={tr} />;
  if (node.type === 'badge') return <ToneBadgePill label={node.title ?? node.text ?? ''} tone={node.tone} />;

  if (node.type === 'section') {
    return (
      <section className="plugin-ui-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(node.title || node.text) && (
          <header style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {node.title && <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--gn-fg-1)' }}>{node.title}</h4>}
            {node.text && <div style={{ fontSize: 12.5, color: 'var(--gn-fg-3)' }}>{node.text}</div>}
          </header>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{node.children?.map((c, i) => renderChild(c, i))}</div>
      </section>
    );
  }
  if (node.type === 'card') {
    const palette = resolveToneColors(node.tone);
    return (
      <div className="plugin-ui-card" style={{ padding: 14, borderRadius: 10, border: `1px solid ${node.tone ? palette.border : 'var(--gn-br-1)'}`, background: 'var(--gn-bg-panel)', boxShadow: 'var(--gn-shadow-card)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(node.title || node.badge || node.text) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              {node.title && <span style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--gn-fg-1)' }}>{node.title}</span>}
              {node.badge && <ToneBadgePill label={node.badge} tone={node.tone} />}
            </div>
            {node.text && <div style={{ fontSize: 12.5, color: 'var(--gn-fg-3)' }}>{node.text}</div>}
          </div>
        )}
        {node.children && node.children.length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{node.children.map((c, i) => renderChild(c, i))}</div>}
      </div>
    );
  }
  if (node.type === 'split') {
    const panes = node.children ?? [];
    return (
      <div className="plugin-ui-split" style={{ display: 'grid', gridTemplateColumns: panes.length > 1 ? 'minmax(200px, 1fr) minmax(240px, 1.4fr)' : '1fr', gap: 12 }}>
        {panes.map((pane, idx) => <div key={idx} className="plugin-ui-split-pane" style={{ minWidth: 0 }}>{renderChild(pane, idx)}</div>)}
      </div>
    );
  }
  if (node.type === 'stat') {
    const palette = resolveToneColors(node.tone);
    return (
      <div className="plugin-ui-stat" style={{ padding: '12px 14px', borderRadius: 10, border: `1px solid ${node.tone ? palette.border : 'var(--gn-br-1)'}`, background: 'var(--gn-bg-panel)', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {node.title && <span style={{ fontSize: 12, color: 'var(--gn-fg-3)', fontWeight: 500 }}>{node.title}</span>}
        <span style={{ fontSize: 22, fontWeight: 700, color: node.tone ? palette.fg : 'var(--gn-fg-1)', fontVariantNumeric: 'tabular-nums' }}>{node.value ?? '—'}</span>
        {node.text && <span style={{ fontSize: 11.5, color: 'var(--gn-fg-4)' }}>{node.text}</span>}
      </div>
    );
  }
  if (node.type === 'key-value') {
    return (
      <div className="plugin-ui-key-value" style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid var(--gn-br-1)', background: 'var(--gn-bg-panel)', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {node.title && <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--gn-fg-1)' }}>{node.title}</div>}
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(110px, auto) 1fr', gap: '6px 14px', fontSize: 12.5 }}>
          {(node.items ?? []).map((item, idx) => (
            <React.Fragment key={idx}>
              <dt style={{ color: 'var(--gn-fg-3)', fontWeight: 500 }}>{item.label}</dt>
              <dd style={{ margin: 0, color: 'var(--gn-fg-1)', fontFamily: item.mono ? 'var(--gn-font-mono)' : 'inherit', wordBreak: 'break-all' }}>{item.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>
    );
  }
  if (node.type === 'log') {
    const lines = node.lines ?? [];
    return (
      <div className="plugin-ui-log" style={{ border: '1px solid var(--gn-br-1)', borderRadius: 10, background: 'var(--gn-bg-panel-2)', overflow: 'hidden' }}>
        {node.title && <div style={{ padding: '6px 12px', borderBottom: '1px solid var(--gn-br-1)', fontSize: 12, fontWeight: 600, color: 'var(--gn-fg-2)' }}>{node.title}</div>}
        <pre style={{ margin: 0, padding: '10px 12px', maxHeight: 260, overflow: 'auto', fontFamily: 'var(--gn-font-mono)', fontSize: 12, lineHeight: 1.5, color: 'var(--gn-fg-2)' }}>
          {lines.length > 0 ? lines.join('\n') : tr('plugin.ui.log_empty', 'No log output')}
        </pre>
      </div>
    );
  }
  if (node.type === 'progress') {
    const raw = Number(node.percent ?? 0);
    const pct = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
    const palette = resolveToneColors(node.tone ?? 'info');
    return (
      <div className="plugin-ui-progress" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--gn-fg-2)' }}>
          <span style={{ fontWeight: 500 }}>{node.title ?? node.text ?? ''}</span>
          <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{Math.round(pct)}%</span>
        </div>
        <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, borderRadius: 999, background: 'var(--gn-bg-panel-2)', border: '1px solid var(--gn-br-1)', overflow: 'hidden' }}>
          <div style={{ width: `${pct}%`, height: '100%', background: palette.fg, borderRadius: 999, transition: 'width 180ms ease' }} />
        </div>
        {node.title && node.text && <span style={{ fontSize: 11.5, color: 'var(--gn-fg-4)' }}>{node.text}</span>}
      </div>
    );
  }
  return (
    <div className="plugin-ui-empty" style={{ padding: '22px 16px', borderRadius: 10, border: '1px dashed var(--gn-br-2)', background: 'var(--gn-bg-panel-2)', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--gn-fg-2)' }}>{node.title ?? tr('plugin.ui.empty_default', 'No data')}</span>
      {node.text && <span style={{ fontSize: 12, color: 'var(--gn-fg-4)' }}>{node.text}</span>}
    </div>
  );
}
