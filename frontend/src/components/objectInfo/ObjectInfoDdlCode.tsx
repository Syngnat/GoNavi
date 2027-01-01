import React from 'react';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-light';
import sql from 'react-syntax-highlighter/dist/esm/languages/prism/sql';
import vscDarkPlus from 'react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus';
import vs from 'react-syntax-highlighter/dist/esm/styles/prism/vs';

SyntaxHighlighter.registerLanguage('sql', sql);

export interface ObjectInfoDdlCodeProps {
  ddl: string;
  darkMode: boolean;
}

export const ObjectInfoDdlCode: React.FC<ObjectInfoDdlCodeProps> = ({ ddl, darkMode }) => (
  <SyntaxHighlighter
    language="sql"
    style={(darkMode ? vscDarkPlus : vs) as Record<string, React.CSSProperties>}
    PreTag="pre"
    showLineNumbers
    customStyle={{
      margin: 0,
      padding: 0,
      background: 'transparent',
      overflow: 'visible',
      fontFamily: 'var(--gn-font-mono, monospace)',
      fontSize: 'var(--gn-font-size-xs, 11px)',
      lineHeight: 1.65,
    }}
    codeTagProps={{
      style: {
        fontFamily: 'inherit',
        fontSize: 'inherit',
      },
    }}
    lineNumberStyle={{
      minWidth: '2.4em',
      paddingRight: '0.9em',
      opacity: 0.55,
    }}
  >
    {ddl}
  </SyntaxHighlighter>
);
