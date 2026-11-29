// CodeMirror 6 theme + SQL highlight mapping onto design tokens.
// keywords -> steel blue (--color-accent), functions/types -> indigo (--color-ai),
// strings -> --color-str, numbers -> --color-num, comments -> faint italic.
// Everything here is a CSS var, so the colors themselves already repaint
// with the theme (see app.css) — the only thing that needs the
// actual light/dark-family flag is CodeMirror's own `dark` option, which
// picks the base styling for the bits we don't explicitly cover (the
// autocompletion tooltip, search panel, etc.) — see getSqlEditorExtensions.
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

function editorTheme(dark: boolean) {
  return EditorView.theme(
    {
      '&': {
        color: 'var(--color-text)',
        backgroundColor: 'var(--color-bg-inset)',
        height: '100%',
      },
      '.cm-content': { caretColor: 'var(--color-accent)', fontFamily: 'var(--font-mono)' },
      '.cm-tooltip': {
        backgroundColor: 'var(--color-bg-elevated)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-popover)',
        overflow: 'hidden',
      },
      '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '12px' },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'color-mix(in oklab, var(--color-accent) 22%, transparent)',
        color: 'var(--color-text)',
      },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-accent)' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: 'color-mix(in oklab, var(--color-accent) 24%, transparent)',
      },
      '.cm-activeLine': { backgroundColor: 'var(--overlay-active-line)' },
      '.cm-gutters': {
        backgroundColor: 'var(--color-bg-inset)',
        color: 'var(--color-text-faint)',
        border: 'none',
      },
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--color-text-dim)' },
      '.cm-lineNumbers .cm-gutterElement': { padding: '0 14px 0 18px' },
      // Applied to whole `.cm-line` elements (like `.cm-activeLine` above),
      // not the text glyphs — fills edge-to-edge with no gaps past where a
      // line's text ends or between consecutive lines of one statement.
      '.cm-statement-selected-line': {
        backgroundColor: 'color-mix(in oklab, var(--color-ok) 14%, transparent)',
        boxShadow: 'inset 3px 0 0 var(--color-ok)',
      },
    },
    { dark },
  );
}

const highlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier],                 color: 'var(--color-accent)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)],  color: 'var(--color-ai)' },
  { tag: [t.typeName, t.standard(t.name)],                          color: 'var(--color-ai)' },
  { tag: [t.string, t.special(t.string)],                           color: 'var(--color-str)' },
  { tag: [t.number, t.bool, t.null],                                color: 'var(--color-num)' },
  { tag: [t.lineComment, t.blockComment, t.comment],                color: 'var(--color-text-faint)', fontStyle: 'italic' },
  { tag: [t.operator, t.punctuation, t.separator],                  color: 'var(--color-text-dim)' },
  { tag: [t.propertyName, t.variableName],                          color: 'var(--color-text)' },
]);

// syntaxHighlighting(highlightStyle) is built once and reused — its colors
// are CSS vars, so it never needs to change with the theme, only the base
// editorTheme(dark) does.
const syntaxHighlightingExtension = syntaxHighlighting(highlightStyle);

export function getSqlEditorExtensions(dark: boolean) {
  return [editorTheme(dark), syntaxHighlightingExtension];
}
