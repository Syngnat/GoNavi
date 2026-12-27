import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'antd';
import { useI18n } from '../i18n/provider';
import { isRecord } from './jsonBoundary';
import type { JSONValue, UIFormField, UINode, UITone } from './types';

export type TranslateFn = (key: string, fallback: string) => string;

export function useDeclarativeTranslate(): TranslateFn {
  let rawT: ((key: string, params?: Record<string, string>) => string) | null = null;
  try {
    rawT = useI18n().t;
  } catch {
    rawT = null;
  }
  return (key: string, fallback: string): string => {
    if (!rawT) return fallback;
    const translated = rawT(key, { defaultValue: fallback });
    return !translated || translated === key ? fallback : translated;
  };
}

export function resolveToneColors(tone?: UITone): { fg: string; bg: string; border: string } {
  switch (tone) {
    case 'success':
      return { fg: 'var(--gn-accent)', bg: 'var(--gn-accent-soft)', border: 'color-mix(in srgb, var(--gn-accent) 34%, var(--gn-br-2))' };
    case 'info':
      return { fg: 'var(--gn-info)', bg: 'var(--gn-info-soft)', border: 'color-mix(in srgb, var(--gn-info) 34%, var(--gn-br-2))' };
    case 'warning':
      return { fg: 'var(--gn-warn)', bg: 'var(--gn-warn-soft)', border: 'color-mix(in srgb, var(--gn-warn) 38%, var(--gn-br-2))' };
    case 'danger':
      return { fg: 'var(--gn-danger)', bg: 'rgba(220, 38, 38, 0.12)', border: 'rgba(220, 38, 38, 0.36)' };
    default:
      return { fg: 'var(--gn-fg-2)', bg: 'var(--gn-bg-panel-2)', border: 'var(--gn-br-2)' };
  }
}

export function ConfirmActionPrompt({
  message,
  disabled,
  tr,
  onConfirm,
  onCancel,
}: {
  message: string;
  disabled: boolean;
  tr: TranslateFn;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label={tr('plugin.ui.confirm_title', 'Confirm Action')}
      className="plugin-ui-confirm-prompt"
      style={{
        marginTop: 8,
        padding: '10px 12px',
        borderRadius: 8,
        border: '1px solid var(--gn-br-2)',
        background: 'var(--gn-bg-panel-2)',
        boxShadow: 'var(--gn-shadow-sm)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
      }}
    >
      <span style={{ fontSize: 12.5, color: 'var(--gn-fg-1)', lineHeight: 1.45 }}>{message}</span>
      <div style={{ display: 'inline-flex', gap: 8 }}>
        <Button size="small" onClick={onCancel}>
          {tr('plugin.ui.confirm_cancel', 'Cancel')}
        </Button>
        <Button size="small" type="primary" danger disabled={disabled} onClick={onConfirm}>
          {tr('plugin.ui.confirm_ok', 'Confirm')}
        </Button>
      </div>
    </div>
  );
}

type FieldStateMap = Record<string, string | boolean>;

function buildInitialFieldState(fields: readonly UIFormField[]): FieldStateMap {
  const initial: FieldStateMap = {};
  for (const field of fields) {
    if (field.kind === 'switch') {
      initial[field.name] = typeof field.defaultValue === 'boolean' ? field.defaultValue : false;
    } else if (field.kind === 'select') {
      initial[field.name] = field.defaultValue !== undefined ? String(field.defaultValue) : (field.options?.[0]?.value ?? '');
    } else {
      initial[field.name] = field.defaultValue !== undefined ? String(field.defaultValue) : '';
    }
  }
  return initial;
}

function serializeFormPayload(node: UINode, values: FieldStateMap): Record<string, JSONValue> {
  const base: Record<string, JSONValue> = isRecord(node.arguments)
    ? { ...(node.arguments as Record<string, JSONValue>) }
    : {};
  for (const field of node.fields ?? []) {
    const raw = values[field.name];
    if (field.kind === 'switch') {
      base[field.name] = Boolean(raw);
    } else if (field.kind === 'number') {
      const text = String(raw ?? '').trim();
      const parsed = text === '' ? Number.NaN : Number(text);
      base[field.name] = Number.isFinite(parsed) ? parsed : null;
    } else {
      base[field.name] = String(raw ?? '');
    }
  }
  return base;
}

const controlStyle: React.CSSProperties = {
  width: '100%',
  padding: '6px 10px',
  fontSize: 13,
  borderRadius: 6,
  border: '1px solid var(--gn-br-2)',
  background: 'var(--gn-bg-input)',
  color: 'var(--gn-fg-1)',
  outline: 'none',
};

const EMPTY_FORM_FIELDS: readonly UIFormField[] = [];

export function DeclarativeFormNode({
  node,
  disabled,
  invoke,
  tr,
}: {
  node: UINode;
  disabled: boolean;
  invoke: (command: string, args: JSONValue) => void;
  tr: TranslateFn;
}) {
  const fields = node.fields ?? EMPTY_FORM_FIELDS;
  const formSignature = useMemo(
    () => JSON.stringify([node.title ?? '', node.command ?? '', fields]),
    [node.title, node.command, fields],
  );
  const [values, setValues] = useState<FieldStateMap>(() => buildInitialFieldState(fields));
  const [confirming, setConfirming] = useState(false);
  const prevSigRef = useRef(formSignature);
  const prevDisabledRef = useRef(disabled);

  useEffect(() => {
    if (prevSigRef.current !== formSignature) {
      prevSigRef.current = formSignature;
      prevDisabledRef.current = disabled;
      setValues(buildInitialFieldState(fields));
      setConfirming(false);
    } else if (prevDisabledRef.current !== disabled) {
      prevDisabledRef.current = disabled;
      setValues(buildInitialFieldState(fields));
      setConfirming(false);
    }
  }, [disabled, fields, formSignature]);

  const runSubmit = () => {
    setConfirming(false);
    if (!node.command || disabled) return;
    invoke(node.command, serializeFormPayload(node, values));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!node.command || disabled) return;
    if (node.confirm && node.confirm.trim() !== '') {
      setConfirming(true);
      return;
    }
    runSubmit();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="plugin-ui-form"
      style={{
        padding: 14,
        borderRadius: 10,
        border: '1px solid var(--gn-br-1)',
        background: 'var(--gn-bg-panel)',
        boxShadow: 'var(--gn-shadow-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {(node.title || node.text) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {node.title && <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--gn-fg-1)' }}>{node.title}</div>}
          {node.text && <div style={{ fontSize: 12.5, color: 'var(--gn-fg-3)' }}>{node.text}</div>}
        </div>
      )}
      {fields.map((field) => (
        <label key={field.name} style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, color: 'var(--gn-fg-2)' }}>
          <span style={{ fontWeight: 500 }}>{field.label}</span>
          {field.kind === 'select' ? (
            <select
              aria-label={field.label}
              disabled={disabled}
              value={String(values[field.name] ?? '')}
              onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
              style={controlStyle}
            >
              {(field.options ?? []).map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          ) : field.kind === 'switch' ? (
            <input
              type="checkbox"
              role="switch"
              aria-label={field.label}
              disabled={disabled}
              checked={Boolean(values[field.name])}
              onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.checked }))}
              style={{ width: 16, height: 16, accentColor: 'var(--gn-accent)' }}
            />
          ) : (
            <input
              type={field.kind === 'number' ? 'number' : 'text'}
              aria-label={field.label}
              disabled={disabled}
              placeholder={field.placeholder}
              value={String(values[field.name] ?? '')}
              onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
              style={controlStyle}
            />
          )}
        </label>
      ))}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button htmlType="submit" type="primary" disabled={disabled}>
          {node.badge || node.title || tr('plugin.ui.form_submit', 'Submit')}
        </Button>
      </div>
      {confirming && node.confirm && (
        <ConfirmActionPrompt
          message={node.confirm}
          disabled={disabled}
          tr={tr}
          onConfirm={runSubmit}
          onCancel={() => setConfirming(false)}
        />
      )}
    </form>
  );
}
