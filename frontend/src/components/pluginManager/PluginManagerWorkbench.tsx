import { useI18n } from '../../i18n/provider';
import { PluginHubWorkbench } from '../pluginHub/PluginHubWorkbench';
import './pluginManagerWorkbench.css';

// Dedicated full-height Plugin Hub workbench tab host.
export default function PluginManagerWorkbench() {
  const { t } = useI18n();
  return (
    <main className="gn-plugin-manager-workbench" aria-label={t('plugin.manager.title')}>
      <div className="gn-plugin-manager-workbench-body">
        <PluginHubWorkbench />
      </div>
    </main>
  );
}
