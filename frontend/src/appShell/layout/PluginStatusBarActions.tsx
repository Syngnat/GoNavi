import React from 'react';
import {
  type PluginStatusBarWidgetEntry,
  usePluginStatusBarEntries,
} from '../hooks/usePluginStatusBarEntries';

const renderWidgetInner = (widget: PluginStatusBarWidgetEntry) => {
  const payload = widget.payload;
  if (!payload) return null;
  const showToneDot = payload.tone !== 'default';
  return (
    <span
      key={widget.revision}
      className={`gn-app-statusbar-widget-value${widget.revision > 0 ? ' is-updated' : ''}`}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}
    >
      {showToneDot ? <span className="gn-app-statusbar-widget-dot" aria-hidden="true" /> : null}
      {payload.text ? (
        <span className="gn-app-statusbar-widget-text">{payload.text}</span>
      ) : null}
      {payload.badge ? (
        <span className="gn-app-statusbar-widget-badge">{payload.badge}</span>
      ) : null}
    </span>
  );
};

// Status-bar navigation entries and live polled widgets declared by running plugins.
export const PluginStatusBarActions = () => {
  const { entries, widgets, open, openWidget } = usePluginStatusBarEntries();
  if (entries.length === 0 && widgets.length === 0) return null;

  return (
    <>
      {widgets.map((widget) => {
        const payload = widget.payload;
        if (!payload) return null;
        const tooltip = payload.tooltip || widget.title || payload.text || widget.widgetID;
        const toneClass = `gn-app-statusbar-widget-${payload.tone}`;
        if (widget.clickTarget) {
          return (
            <button
              key={widget.key}
              type="button"
              className={`gn-app-statusbar-action gn-app-statusbar-widget ${toneClass} is-clickable`}
              data-plugin-statusbar-widget={widget.key}
              data-tone={payload.tone}
              title={tooltip}
              onClick={() => {
                void openWidget(widget);
              }}
            >
              {renderWidgetInner(widget)}
            </button>
          );
        }
        return (
          <span
            key={widget.key}
            role="status"
            className={`gn-app-statusbar-action gn-app-statusbar-widget ${toneClass} is-static`}
            data-plugin-statusbar-widget={widget.key}
            data-tone={payload.tone}
            title={tooltip}
          >
            {renderWidgetInner(widget)}
          </span>
        );
      })}
      {entries.map((entry) => (
        <button
          key={entry.key}
          type="button"
          className="gn-app-statusbar-action"
          data-plugin-statusbar-entry={entry.key}
          title={entry.title}
          onClick={() => {
            void open(entry);
          }}
        >
          <span>{entry.title}</span>
        </button>
      ))}
    </>
  );
};

export default PluginStatusBarActions;
