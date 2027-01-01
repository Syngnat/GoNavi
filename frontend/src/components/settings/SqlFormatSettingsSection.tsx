import { Segmented } from 'antd';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import { useStore } from '../../store';
import {
  DEFAULT_SQL_FORMAT_STYLE,
  type SqlFormatKeywordCase,
  type SqlFormatStyle,
} from '../../utils/sqlFormatter/types';
import type { UseAppThemeSettingsRenderInput } from '../../appShell/hooks/useAppThemeSettingsRender';

export interface SqlFormatSettingsSectionProps {
  renderThemeSettingsRow: UseAppThemeSettingsRenderInput['renderThemeSettingsRow'];
}

export default function SqlFormatSettingsSection({
  renderThemeSettingsRow,
}: SqlFormatSettingsSectionProps) {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const sqlFormatOptions = useStore((state) => state.sqlFormatOptions);
  const setSqlFormatOptions = useStore((state) => state.setSqlFormatOptions);

  const activeStyle: SqlFormatStyle = sqlFormatOptions?.style ?? DEFAULT_SQL_FORMAT_STYLE;
  const activeKeywordCase: SqlFormatKeywordCase = sqlFormatOptions?.keywordCase === 'lower' ? 'lower' : 'upper';

  return (
    <div data-sql-format-settings="true">
      {renderThemeSettingsRow({
        label: t('settings.sql_format.style.label'),
        hint: t('settings.sql_format.style.hint'),
        stacked: true,
        control: (
          <Segmented
            className="gonavi-settings-segmented-choice"
            block
            aria-label={t('settings.sql_format.style.label')}
            options={[
              { label: t('query_editor.format.style_datagrip'), value: 'datagrip' },
              { label: t('query_editor.format.style_standard'), value: 'standard' },
            ]}
            value={activeStyle}
            onChange={(value) => setSqlFormatOptions({
              style: value === 'standard' ? 'standard' : 'datagrip',
            })}
          />
        ),
      })}
      {renderThemeSettingsRow({
        label: t('settings.sql_format.keyword_case.label'),
        hint: t('settings.sql_format.keyword_case.hint'),
        stacked: true,
        control: (
          <Segmented
            className="gonavi-settings-segmented-choice"
            block
            aria-label={t('settings.sql_format.keyword_case.label')}
            options={[
              { label: t('query_editor.format.keyword_upper'), value: 'upper' },
              { label: t('query_editor.format.keyword_lower'), value: 'lower' },
            ]}
            value={activeKeywordCase}
            onChange={(value) => setSqlFormatOptions({
              keywordCase: value === 'lower' ? 'lower' : 'upper',
            })}
          />
        ),
      })}
    </div>
  );
}
