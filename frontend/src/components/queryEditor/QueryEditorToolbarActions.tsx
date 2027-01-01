import React from "react";
import { Tooltip, type MenuProps } from "antd";
import {
  DiffOutlined,
  PlayCircleOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { V2Dropdown } from "../common/V2Dropdown";
import { renderV2ActionMenuPopup } from "../common/V2ActionMenuPopup";
import AiSparkOutlined from "../icons/AiSparkOutlined";
import {
  GnChevronDownIcon,
  GnMoreIcon,
  GnSaveIcon,
  GnSettingsIcon,
} from "../icons/gnIcons";
import type { t as defaultTranslate } from "../../i18n";
import {
  QUERY_TOOLBAR_ITEMS,
  QUERY_TOOLBAR_LOCKED_IDS,
  resolveVisibleToolbarIds,
  type ToolbarCustomization,
} from "../../utils/toolbarButtonConfig";
import { QueryToolbarButton } from "./QueryToolbarButton";
import { QueryEditorToolbarAnalysisAction } from "./QueryEditorToolbarAnalysisAction";
import { QueryEditorToolbarFormatAction } from "./QueryEditorToolbarFormatAction";
import { QueryEditorToolbarLogAction } from "./QueryEditorToolbarLogAction";
import {
  PluginQueryEditorActionButton,
  type PluginQueryEditorContextOverride,
} from "./pluginActions/PluginQueryEditorActionButton";

export type QueryToolbarMenuKey = "ai" | "more" | "format" | "format-options" | "templates" | "analysis";

export type QueryEditorToolbarActionsProps = {
  isElasticsearchMode: boolean;
  customization: ToolbarCustomization;
  openToolbarMenu: QueryToolbarMenuKey | null;
  onUpdateToolbarMenuOpen: (key: QueryToolbarMenuKey, open: boolean) => void;
  loading: boolean;
  showSqlExecutionLog: boolean;
  wordWrapEnabled: boolean;
  runAction: React.ReactNode;
  wordWrapIcon: React.ReactNode;
  pendingTransactionToolbar: React.ReactNode;
  editorFullscreenAction?: React.ReactNode;
  showViewDataVerify: boolean;
  onViewDataVerify?: () => void;
  onRunAll?: () => void;
  onCaptureEditorCursorPosition: () => void;
  onToggleSqlExecutionLog: () => void;
  onQuickSave: () => void;
  quickSaveTooltip: string;
  onTriggerSqlAiCompletion: () => void;
  triggerSqlAiCompletionLabel: string;
  aiMoreTitle: string;
  aiActionMenuItems: MenuProps["items"];
  analysisMenuItems?: MenuProps["items"];
  moreActionMenuItems: MenuProps["items"];
  findInEditorTitle: string;
  onFindInEditor: () => void;
  onToggleWordWrap: () => void;
  formatSqlTitle: string;
  onFormat: () => void;
  formatOptionsTitle?: string;
  formatOptionsActionMenuItems?: MenuProps["items"];
  formatSettingsTitle: string;
  formatActionMenuItems: MenuProps["items"];
  formatSettingsSelectedKeys: string[];
  pluginActionContext?: PluginQueryEditorContextOverride;
  t: typeof defaultTranslate;
};

const QUERY_TOOLBAR_ITEM_IDS = QUERY_TOOLBAR_ITEMS.map((item) => item.id);

export const QueryEditorToolbarActions: React.FC<QueryEditorToolbarActionsProps> = ({
  isElasticsearchMode,
  customization,
  openToolbarMenu,
  onUpdateToolbarMenuOpen,
  loading,
  showSqlExecutionLog,
  wordWrapEnabled,
  runAction,
  wordWrapIcon,
  pendingTransactionToolbar,
  editorFullscreenAction,
  showViewDataVerify,
  onViewDataVerify,
  onRunAll,
  onCaptureEditorCursorPosition,
  onToggleSqlExecutionLog,
  onQuickSave,
  quickSaveTooltip,
  onTriggerSqlAiCompletion,
  triggerSqlAiCompletionLabel,
  aiMoreTitle,
  aiActionMenuItems,
  analysisMenuItems,
  moreActionMenuItems,
  findInEditorTitle,
  onFindInEditor,
  onToggleWordWrap,
  formatSqlTitle,
  onFormat,
  formatOptionsTitle,
  formatOptionsActionMenuItems,
  formatSettingsTitle,
  formatActionMenuItems,
  formatSettingsSelectedKeys,
  pluginActionContext,
  t,
}) => {
  const visibleIds = resolveVisibleToolbarIds(
    QUERY_TOOLBAR_ITEM_IDS,
    customization,
    QUERY_TOOLBAR_LOCKED_IDS,
  );
  // Keep execution-log in the execution group when it stays immediately after run.
  const trailingIds = visibleIds.slice(1);
  const executionLogPinnedFirst = trailingIds[0] === "execution-log";
  const remainingIds = executionLogPinnedFirst ? trailingIds.slice(1) : trailingIds;

  const renderExecutionLogAction = () => (
    <QueryEditorToolbarLogAction
      enabled={showSqlExecutionLog}
      onToggle={onToggleSqlExecutionLog}
    />
  );

  const renderMovableItem = (id: string): React.ReactNode => {
    switch (id) {
      case "execution-log":
        return renderExecutionLogAction();
      case "save":
        return (
          <Tooltip title={quickSaveTooltip}>
            <QueryToolbarButton
              aria-label={t("query_editor.action.save")}
              className="gn-v2-query-toolbar-icon-action gn-v2-query-toolbar-save-action"
              type="default"
              icon={<GnSaveIcon />}
              onClick={onQuickSave}
            />
          </Tooltip>
        );
      case "ai":
        return isElasticsearchMode ? (
          <Tooltip
            title={aiMoreTitle}
            open={openToolbarMenu === "ai" ? false : undefined}
          >
            <span className="gn-v2-query-toolbar-menu-trigger">
              <V2Dropdown
                menu={{ items: aiActionMenuItems }}
                placement="bottomRight"
                trigger={["click"]}
                rootClassName="gn-v2-titlebar-quick-dropdown gn-v2-action-menu-popup-host"
                popupRender={(menu) => renderV2ActionMenuPopup(menu, true, {
                  title: aiMoreTitle,
                  showHeader: false,
                })}
                open={openToolbarMenu === "ai"}
                onOpenChange={(open) => onUpdateToolbarMenuOpen("ai", open)}
              >
                <QueryToolbarButton
                  className="gn-v2-query-toolbar-icon-action gn-v2-query-toolbar-ai-action"
                  icon={<AiSparkOutlined />}
                  aria-label={aiMoreTitle}
                  aria-haspopup="menu"
                  aria-expanded={openToolbarMenu === "ai"}
                  onMouseDown={onCaptureEditorCursorPosition}
                />
              </V2Dropdown>
            </span>
          </Tooltip>
        ) : (
          <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
            <Tooltip title={triggerSqlAiCompletionLabel}>
              <QueryToolbarButton
                aria-label={triggerSqlAiCompletionLabel}
                className="gn-v2-query-toolbar-icon-action gn-v2-query-toolbar-ai-action"
                icon={<AiSparkOutlined />}
                onMouseDown={onCaptureEditorCursorPosition}
                onClick={onTriggerSqlAiCompletion}
              />
            </Tooltip>
            <Tooltip
              title={aiMoreTitle}
              open={openToolbarMenu === "ai" ? false : undefined}
            >
              <span className="gn-v2-query-toolbar-menu-trigger">
                <V2Dropdown
                  menu={{ items: aiActionMenuItems }}
                  placement="bottomRight"
                  trigger={["click"]}
                  rootClassName="gn-v2-titlebar-quick-dropdown gn-v2-action-menu-popup-host"
                  popupRender={(menu) => renderV2ActionMenuPopup(menu, true, {
                    title: aiMoreTitle,
                    showHeader: false,
                  })}
                  open={openToolbarMenu === "ai"}
                  onOpenChange={(open) => onUpdateToolbarMenuOpen("ai", open)}
                >
                  <QueryToolbarButton
                    className="gn-v2-query-toolbar-icon-action"
                    icon={<GnChevronDownIcon />}
                    aria-label={aiMoreTitle}
                    aria-haspopup="menu"
                    aria-expanded={openToolbarMenu === "ai"}
                    onMouseDown={onCaptureEditorCursorPosition}
                  />
                </V2Dropdown>
              </span>
            </Tooltip>
          </div>
        );
      case "analysis":
        if (isElasticsearchMode || !analysisMenuItems) return null;
        return (
          <QueryEditorToolbarAnalysisAction
            items={analysisMenuItems}
            open={openToolbarMenu === "analysis"}
            label={t("query_editor.action.analysis")}
            tooltip={t("query_editor.action.analysis_tooltip")}
            onOpenChange={(open) => onUpdateToolbarMenuOpen("analysis", open)}
          />
        );
      case "more":
        if (isElasticsearchMode) return null;
        return (
          <Tooltip
            title={t("query_editor.action.more")}
            open={openToolbarMenu === "more" ? false : undefined}
          >
            <span className="gn-v2-query-toolbar-menu-trigger">
              <V2Dropdown
                menu={{ items: moreActionMenuItems }}
                placement="bottomRight"
                trigger={["click"]}
                rootClassName="gn-v2-titlebar-quick-dropdown gn-v2-action-menu-popup-host"
                popupRender={(menu) => renderV2ActionMenuPopup(menu, true, {
                  title: t("query_editor.action.more"),
                  showHeader: false,
                })}
                open={openToolbarMenu === "more"}
                onOpenChange={(open) => onUpdateToolbarMenuOpen("more", open)}
              >
                <QueryToolbarButton
                  aria-label={t("query_editor.action.more")}
                  className="gn-v2-query-toolbar-icon-action"
                  icon={<GnMoreIcon />}
                  aria-haspopup="menu"
                  aria-expanded={openToolbarMenu === "more"}
                />
              </V2Dropdown>
            </span>
          </Tooltip>
        );
      case "find":
        if (isElasticsearchMode) return null;
        return (
          <Tooltip title={findInEditorTitle}>
            <QueryToolbarButton
              aria-label={t("query_editor.action.find_in_editor")}
              className="gn-v2-query-toolbar-icon-action"
              icon={<SearchOutlined />}
              onClick={onFindInEditor}
            />
          </Tooltip>
        );
      case "word-wrap":
        if (isElasticsearchMode) return null;
        return (
          <Tooltip
            title={t(
              wordWrapEnabled
                ? "query_editor.action.disable_word_wrap"
                : "query_editor.action.enable_word_wrap",
            )}
          >
            <QueryToolbarButton
              className="gn-v2-query-toolbar-icon-action gn-v2-query-toolbar-word-wrap-action"
              type={wordWrapEnabled ? "primary" : "default"}
              icon={wordWrapIcon}
              aria-label={t(
                wordWrapEnabled
                  ? "query_editor.action.disable_word_wrap"
                  : "query_editor.action.enable_word_wrap",
              )}
              aria-pressed={wordWrapEnabled}
              onClick={onToggleWordWrap}
            />
          </Tooltip>
        );
      case "format": {
        const showFormatOptionsDropdown =
          !isElasticsearchMode
          && Array.isArray(formatOptionsActionMenuItems)
          && formatOptionsActionMenuItems.length > 0;
        return (
          <QueryEditorToolbarFormatAction
            formatAriaLabel={t(isElasticsearchMode
              ? "query_editor.elasticsearch.action.format"
              : "query_editor.action.format_sql")}
            formatTooltip={formatSqlTitle}
            onFormat={onFormat}
            showOptionsDropdown={showFormatOptionsDropdown}
            optionsTooltip={formatOptionsTitle || t("query_editor.format.options_tooltip")}
            optionsMenuItems={formatOptionsActionMenuItems}
            optionsSelectedKeys={formatSettingsSelectedKeys}
            optionsOpen={openToolbarMenu === "format-options"}
            onOptionsOpenChange={(open) => onUpdateToolbarMenuOpen("format-options", open)}
          />
        );
      }
      case "format-settings": {
        if (isElasticsearchMode) return null;
        const hasFormatOptionsInSplit =
          Array.isArray(formatOptionsActionMenuItems)
          && formatOptionsActionMenuItems.length > 0;
        return (
          <Tooltip
            title={formatSettingsTitle}
            open={openToolbarMenu === "format" ? false : undefined}
          >
            <span className="gn-v2-query-toolbar-menu-trigger">
              <V2Dropdown
                menu={hasFormatOptionsInSplit
                  ? { items: formatActionMenuItems }
                  : {
                      items: formatActionMenuItems,
                      selectable: true,
                      multiple: true,
                      selectedKeys: formatSettingsSelectedKeys,
                    }}
                placement="bottomRight"
                trigger={["click"]}
                rootClassName="gn-v2-titlebar-quick-dropdown gn-v2-action-menu-popup-host"
                popupRender={(menu) => renderV2ActionMenuPopup(menu, true, {
                  title: formatSettingsTitle,
                  showHeader: false,
                })}
                open={openToolbarMenu === "format"}
                onOpenChange={(open) => onUpdateToolbarMenuOpen("format", open)}
              >
                <QueryToolbarButton
                  aria-label={formatSettingsTitle}
                  className="gn-v2-query-toolbar-icon-action"
                  icon={<GnSettingsIcon />}
                  aria-haspopup="menu"
                  aria-expanded={openToolbarMenu === "format"}
                />
              </V2Dropdown>
            </span>
          </Tooltip>
        );
      }
      case "fullscreen":
        return editorFullscreenAction ?? null;
      default:
        return null;
    }
  };

  const remainingNodes = remainingIds
    .map((id) => {
      const node = renderMovableItem(id);
      return node ? <React.Fragment key={id}>{node}</React.Fragment> : null;
    })
    .filter((node): node is React.ReactElement => node !== null);

  return (
    <div
      className="gn-v2-query-toolbar-actions"
      style={{
        display: "flex",
        gap: "8px",
        flexShrink: 0,
        alignItems: "center",
      }}
    >
      <div
        className="gn-v2-query-toolbar-action-group"
        style={{ display: "flex", gap: "8px", alignItems: "center" }}
      >
        {runAction}
        {executionLogPinnedFirst && renderExecutionLogAction()}
        {isElasticsearchMode && onRunAll && (
          <Tooltip title={t("query_editor.elasticsearch.action.run_all")}>
            <QueryToolbarButton
              aria-label={t("query_editor.elasticsearch.action.run_all")}
              className="gn-v2-query-toolbar-icon-action"
              icon={<PlayCircleOutlined />}
              disabled={loading}
              onMouseDown={onCaptureEditorCursorPosition}
              onClick={onRunAll}
            />
          </Tooltip>
        )}
        {!isElasticsearchMode && showViewDataVerify && onViewDataVerify && (
          <Tooltip title={t("result_diff.view_verify.toolbar.tooltip")}>
            <QueryToolbarButton
              aria-label={t("result_diff.view_verify.toolbar")}
              className="gn-v2-query-toolbar-icon-action"
              icon={<DiffOutlined />}
              disabled={loading}
              onClick={onViewDataVerify}
            />
          </Tooltip>
        )}
      </div>
      {!isElasticsearchMode && pendingTransactionToolbar}
      {remainingNodes.length > 0 && (
        <div
          className="gn-v2-query-toolbar-action-pair"
          style={{ display: "flex", gap: "8px", alignItems: "center" }}
        >
          {remainingNodes}
          <PluginQueryEditorActionButton
            isElasticsearchMode={isElasticsearchMode}
            loading={loading}
            context={pluginActionContext}
            t={t}
          />
        </div>
      )}
    </div>
  );
};
