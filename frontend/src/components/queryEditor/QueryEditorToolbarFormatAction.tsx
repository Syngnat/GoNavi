import React from "react";
import { Tooltip, type MenuProps } from "antd";
import { V2Dropdown } from "../common/V2Dropdown";
import { renderV2ActionMenuPopup } from "../common/V2ActionMenuPopup";
import { GnChevronDownIcon, GnFormatIcon } from "../icons/gnIcons";
import { QueryToolbarButton } from "./QueryToolbarButton";

export type QueryEditorToolbarFormatActionProps = {
  formatAriaLabel: string;
  formatTooltip: string;
  onFormat: () => void;
  showOptionsDropdown: boolean;
  optionsTooltip: string;
  optionsMenuItems?: MenuProps["items"];
  optionsSelectedKeys: string[];
  optionsOpen: boolean;
  onOptionsOpenChange: (open: boolean) => void;
};

export const QueryEditorToolbarFormatAction: React.FC<QueryEditorToolbarFormatActionProps> = ({
  formatAriaLabel,
  formatTooltip,
  onFormat,
  showOptionsDropdown,
  optionsTooltip,
  optionsMenuItems,
  optionsSelectedKeys,
  optionsOpen,
  onOptionsOpenChange,
}) => {
  const formatButton = (
    <Tooltip title={formatTooltip}>
      <QueryToolbarButton
        aria-label={formatAriaLabel}
        className={showOptionsDropdown
          ? "gn-v2-query-toolbar-icon-action gn-v2-query-toolbar-format-main"
          : "gn-v2-query-toolbar-icon-action"}
        icon={<GnFormatIcon />}
        onClick={onFormat}
      />
    </Tooltip>
  );

  if (!showOptionsDropdown) {
    return formatButton;
  }

  return (
    <div className="gn-v2-query-toolbar-format-split">
      {formatButton}
      <Tooltip
        title={optionsTooltip}
        open={optionsOpen ? false : undefined}
      >
        <span className="gn-v2-query-toolbar-format-toggle-host">
          <V2Dropdown
            menu={{
              items: optionsMenuItems,
              selectable: true,
              multiple: true,
              selectedKeys: optionsSelectedKeys,
            }}
            placement="bottomRight"
            trigger={["click"]}
            rootClassName="gn-v2-titlebar-quick-dropdown gn-v2-action-menu-popup-host"
            popupRender={(menu) => renderV2ActionMenuPopup(menu, true, {
              title: optionsTooltip,
              showHeader: false,
            })}
            open={optionsOpen}
            onOpenChange={onOptionsOpenChange}
          >
            <QueryToolbarButton
              aria-label={optionsTooltip}
              className="gn-v2-query-toolbar-format-toggle"
              icon={<GnChevronDownIcon />}
              aria-haspopup="menu"
              aria-expanded={optionsOpen}
            />
          </V2Dropdown>
        </span>
      </Tooltip>
    </div>
  );
};
