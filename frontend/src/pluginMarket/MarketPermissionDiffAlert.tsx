import { Tag, Typography } from 'antd';
import { useI18n } from '../i18n/provider';
import { pluginPermissionText } from '../plugins/permissionLabel';

export const SENSITIVE_MARKET_PERMISSIONS = new Set<string>([
  'host.connections.credentials',
  'ui.html-panel',
  'host.schema.write',
  'host.ai.providers.write',
  'host.appearance.write',
  'system.open-external',
  'host.files',
]);

export interface MarketPermissionDiff {
  added: string[];
  sensitiveAdded: string[];
  unchanged: string[];
  removed: string[];
}

export function computeMarketPermissionDiff(
  installedPermissions: readonly string[],
  nextPermissions: readonly string[],
): MarketPermissionDiff {
  const prevSet = new Set(installedPermissions);
  const nextUnique = Array.from(new Set(nextPermissions));
  const nextSet = new Set(nextUnique);
  const added = nextUnique.filter((perm) => !prevSet.has(perm));
  const sensitiveAdded = added.filter((perm) => SENSITIVE_MARKET_PERMISSIONS.has(perm));
  const unchanged = nextUnique.filter((perm) => prevSet.has(perm));
  const removed = Array.from(prevSet).filter((perm) => !nextSet.has(perm));
  return { added, sensitiveAdded, unchanged, removed };
}

interface Props {
  installedPermissions: readonly string[];
  nextPermissions: readonly string[];
  nextPermissionNotes?: Record<string, string>;
}

export function MarketPermissionDiffAlert({
  installedPermissions,
  nextPermissions,
  nextPermissionNotes,
}: Props) {
  const { t } = useI18n();
  const diff = computeMarketPermissionDiff(installedPermissions, nextPermissions);
  const hasAdded = diff.added.length > 0;
  const hasSensitive = diff.sensitiveAdded.length > 0;

  return (
    <section
      className="market-permission-diff"
      data-testid="market-permission-diff"
      data-has-added={hasAdded ? 'true' : 'false'}
      data-has-sensitive={hasSensitive ? 'true' : 'false'}
      aria-label={t('plugin.market.perm_diff.title', { defaultValue: 'Update Permission Diff' })}
    >
      <div className="market-permission-diff-header">
        <Typography.Text strong>
          {t('plugin.market.perm_diff.title', { defaultValue: 'Update Permission Diff' })}
        </Typography.Text>
        <Tag color={hasSensitive ? 'error' : hasAdded ? 'warning' : 'success'}>
          {hasAdded
            ? t('plugin.market.perm_diff.added_count', {
                count: diff.added.length,
                defaultValue: '+{{count}} new permissions',
              })
            : t('plugin.market.perm_diff.no_new', { defaultValue: 'No new permissions requested' })}
        </Tag>
      </div>

      {hasSensitive && (
        <div className="market-permission-diff-sensitive-banner" data-testid="market-permission-diff-sensitive">
          {t('plugin.market.perm_diff.sensitive_warning', {
            defaultValue:
              'This update requests sensitive host capabilities (such as connection credentials or HTML panels). Review carefully before upgrading.',
          })}
        </div>
      )}

      {hasAdded && (
        <div className="market-permission-diff-group" data-diff="added">
          <span className="market-permission-diff-label">
            {t('plugin.market.perm_diff.newly_requested', { defaultValue: 'Newly Requested Permissions' })}
          </span>
          <div className="market-permission-diff-list">
            {diff.added.map((permission) => {
              const sensitive = SENSITIVE_MARKET_PERMISSIONS.has(permission);
              return (
                <div
                  key={permission}
                  className="market-permission-diff-item"
                  data-permission={permission}
                  data-sensitive={sensitive ? 'true' : undefined}
                >
                  <code>{permission}</code>
                  <span>{pluginPermissionText(permission, t, nextPermissionNotes?.[permission])}</span>
                  {sensitive && (
                    <span className="market-permission-sensitive-pill">
                      {t('plugin.market.perm_diff.sensitive_badge', { defaultValue: 'Sensitive' })}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="market-permission-diff-group" data-diff="unchanged">
        <span className="market-permission-diff-label">
          {t('plugin.market.perm_diff.unchanged', {
            count: diff.unchanged.length,
            defaultValue: 'Unchanged Permissions ({{count}})',
          })}
        </span>
        {diff.unchanged.length > 0 ? (
          <div className="market-permission-diff-chips">
            {diff.unchanged.map((permission) => (
              <code
                key={permission}
                title={pluginPermissionText(permission, t, nextPermissionNotes?.[permission])}
              >
                {permission}
              </code>
            ))}
          </div>
        ) : (
          <span className="market-permission-diff-none">
            {t('plugin.market.perm_diff.unchanged_empty', { defaultValue: 'None' })}
          </span>
        )}
      </div>
    </section>
  );
}
