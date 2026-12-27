import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Table, Typography } from 'antd';
import { ConfirmActionPrompt, resolveToneColors, useDeclarativeTranslate } from './DeclarativeFormNode';
import { DeclarativeNodeV2 } from './DeclarativeNodeV2';
import type { JSONValue, UINode, UITone } from './types';

interface Props {
  node: UINode;
  disabled: boolean;
  invoke: (command: string, args: JSONValue) => void;
}

function mapAlertType(tone?: UITone): 'info' | 'success' | 'warning' | 'error' {
  switch (tone) {
    case 'success':
      return 'success';
    case 'warning':
      return 'warning';
    case 'danger':
      return 'error';
    default:
      return 'info';
  }
}

export function DeclarativeNode({ node, disabled, invoke }: Props) {
  const tr = useDeclarativeTranslate();
  const [confirming, setConfirming] = useState(false);
  const resetKey = `${node.type}\u0000${node.command ?? ''}\u0000${node.confirm ?? ''}\u0000${String(disabled)}`;
  const prevResetKeyRef = useRef(resetKey);

  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      setConfirming(false);
    }
  }, [resetKey]);

  if (node.type === 'text') {
    return <Typography.Paragraph>{node.text ?? node.title}</Typography.Paragraph>;
  }
  if (node.type === 'alert') {
    return (
      <Alert
        type={mapAlertType(node.tone)}
        showIcon
        message={node.title ?? node.text}
        description={node.title ? node.text : undefined}
      />
    );
  }
  if (node.type === 'button') {
    const label = node.title ?? node.text ?? node.command;
    const needsConfirm = Boolean(node.confirm && node.confirm.trim() !== '');
    const isDanger = node.tone === 'danger';
    const isPrimary = node.tone === 'info' || node.tone === 'success';
    const toneStyle = node.tone === 'warning'
      ? { borderColor: resolveToneColors('warning').border, color: resolveToneColors('warning').fg }
      : undefined;

    const triggerInvoke = () => {
      setConfirming(false);
      if (!node.command || disabled) return;
      invoke(node.command, node.arguments ?? {});
    };

    return (
      <div className="plugin-ui-button-wrap" style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start' }}>
        <Button
          disabled={disabled}
          danger={isDanger || undefined}
          type={isPrimary ? 'primary' : undefined}
          style={toneStyle}
          onClick={() => {
            if (!node.command || disabled) return;
            if (needsConfirm) setConfirming(true);
            else triggerInvoke();
          }}
        >
          {label}
        </Button>
        {confirming && node.confirm && (
          <ConfirmActionPrompt
            message={node.confirm}
            disabled={disabled}
            tr={tr}
            onConfirm={triggerInvoke}
            onCancel={() => setConfirming(false)}
          />
        )}
      </div>
    );
  }
  if (node.type === 'table') {
    return (
      <Table
        size="small"
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        scroll={{ x: true }}
        rowKey={(_, index) => String(index)}
        dataSource={node.rows}
        columns={node.columns?.map((col) => ({
          title: col.title,
          key: col.key,
          render: (_: unknown, row: Record<string, JSONValue>) => {
            const value = row[col.key];
            return typeof value === 'string' ? value : JSON.stringify(value ?? null);
          },
        }))}
      />
    );
  }
  if (node.type === 'row' || node.type === 'column') {
    return (
      <div
        className={node.type === 'row' ? 'plugin-ui-row' : 'plugin-ui-column'}
        style={{
          display: 'flex',
          flexDirection: node.type === 'row' ? 'row' : 'column',
          gap: 10,
          flexWrap: node.type === 'row' ? 'wrap' : undefined,
        }}
      >
        {node.children?.map((child, index) => (
          <DeclarativeNode key={index} node={child} disabled={disabled} invoke={invoke} />
        ))}
      </div>
    );
  }
  return (
    <DeclarativeNodeV2
      node={node}
      disabled={disabled}
      invoke={invoke}
      tr={tr}
      renderChild={(child, index) => (
        <DeclarativeNode key={index} node={child} disabled={disabled} invoke={invoke} />
      )}
    />
  );
}
