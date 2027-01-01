import { useEffect, useRef, useState } from 'react';
import type { AccountGroupItem, AccountKeyItem } from './aiPluginProviderAccountApi';
import AIPluginProviderAccountGroupPicker from './AIPluginProviderAccountGroupPicker';

type CopyText = (key: string, params?: Record<string, string | number>) => string;

const resolveGroupId = (item: AccountKeyItem, groups: AccountGroupItem[]): string => {
  if (item.groupId) return item.groupId;
  const match = groups.find((group) => group.name === item.groupName);
  return match?.id ?? '';
};

export default function AIPluginProviderAccountKeyEdit({
  item, groups, busy, t, onSave, onCancel,
}: {
  item: AccountKeyItem;
  groups: AccountGroupItem[];
  busy: boolean;
  t: CopyText;
  onSave: (name: string, groupId?: number) => Promise<{ ok: boolean; message: string }>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [groupId, setGroupId] = useState(resolveGroupId(item, groups));
  const [message, setMessage] = useState('');
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submit = async () => {
    if (busy || submittingRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setMessage(t('plugin.ai_provider.account.keys_name'));
      return;
    }
    submittingRef.current = true;
    try {
      const parsed = groupId ? Number(groupId) : 0;
      const result = await onSave(trimmed, Number.isFinite(parsed) ? parsed : 0);
      if (mountedRef.current && !result.ok) {
        setMessage(result.message || t('plugin.ai_provider.account.action_failed'));
      }
    } finally {
      submittingRef.current = false;
    }
  };

  // No <form> here: the editor already renders one, and a nested submit would
  // reach the outer form and reload the window. Enter is handled on the field.
  return (
    <div className="gn-account-key-form is-row">
      <input
        className="gn-account-key-input"
        value={name}
        maxLength={64}
        disabled={busy}
        placeholder={t('plugin.ai_provider.account.keys_name_placeholder')}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          void submit();
        }}
        autoFocus
      />
      <AIPluginProviderAccountGroupPicker groups={groups} groupId={groupId} disabled={busy} t={t} onChange={setGroupId} />
      <button type="button" className="gn-account-key-submit" disabled={busy} onClick={() => void submit()}>
        {t('plugin.ai_provider.account.keys_save')}
      </button>
      <button type="button" className="gn-account-key-cancel" onClick={onCancel} disabled={busy}>
        {t('common.cancel')}
      </button>
      {message && <span className="gn-account-key-form-error" role="alert">{message}</span>}
    </div>
  );
}
