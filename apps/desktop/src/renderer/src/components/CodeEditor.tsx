// A compact CodeMirror editor for notebook cells and approval cards: SQL or
// Python, syntax-highlighted, themed by the same tokens as the main editor.
// `readOnly` gives a highlighted, selectable display with no editing.
import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { sql, StandardSQL } from '@codemirror/lang-sql';
import { python } from '@codemirror/lang-python';
import { EditorView, keymap } from '@codemirror/view';
import { Prec } from '@codemirror/state';
import { getSqlEditorExtensions } from './sqlTheme';
import { useResolvedDark } from '../lib/useTheme';

export interface CodeEditorProps {
  value: string;
  language: 'sql' | 'python';
  onChange?: (value: string) => void;
  readOnly?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  // Shift+Enter: run. Mod+Enter: commit. Escape: cancel.
  onRun?: () => void;
  onCommit?: () => void;
  onCancel?: () => void;
  onBlur?: () => void;
  minLines?: number;
  className?: string;
}

const cellTheme = EditorView.theme({
  '&': { fontSize: '12px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65' },
  '.cm-content': { padding: '10px 0' },
  '.cm-line': { padding: '0 14px' },
  '&.cm-focused': { outline: 'none' },
});

export function CodeEditor({
  value,
  language,
  onChange,
  readOnly = false,
  autoFocus = false,
  placeholder,
  onRun,
  onCommit,
  onCancel,
  onBlur,
  minLines = 1,
  className = '',
}: CodeEditorProps) {
  const dark = useResolvedDark();

  const extensions = useMemo(
    () => [
      language === 'sql' ? sql({ dialect: StandardSQL }) : python(),
      ...getSqlEditorExtensions(dark),
      cellTheme,
      EditorView.lineWrapping,
      Prec.highest(
        keymap.of([
          {
            key: 'Shift-Enter',
            run: () => {
              if (!onRun) return false;
              onRun();
              return true;
            },
          },
          {
            key: 'Mod-Enter',
            run: () => {
              if (!onCommit) return false;
              onCommit();
              return true;
            },
          },
          {
            key: 'Escape',
            run: () => {
              if (!onCancel) return false;
              onCancel();
              return true;
            },
          },
        ]),
      ),
    ],
    [language, dark, onRun, onCommit, onCancel],
  );

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      readOnly={readOnly}
      editable={!readOnly}
      autoFocus={autoFocus}
      placeholder={placeholder}
      onBlur={onBlur}
      theme="none"
      basicSetup={{
        lineNumbers: false,
        foldGutter: false,
        highlightActiveLine: !readOnly,
        highlightActiveLineGutter: false,
        autocompletion: !readOnly,
        searchKeymap: false,
      }}
      minHeight={`${Math.max(1, minLines) * 20 + 20}px`}
      extensions={extensions}
      className={`text-text ${className}`}
    />
  );
}
