import type { Monaco } from "@monaco-editor/react";

type StandaloneEditorOptions = NonNullable<Parameters<Monaco["editor"]["create"]>[1]>;

const configuredMonacos = new WeakSet<object>();

export function getPlaygroundModelPrefix(playgroundId: string): string {
  const safeProject = encodeURIComponent(playgroundId || "default");
  return `/${safeProject}/`;
}

/**
 * Builds a collision-safe, URI-encoded path string for @monaco-editor/react <Editor path={...}>
 * scoped by playgroundId and canonical project-relative filePath.
 */
export function buildPlaygroundModelPath(
  playgroundId: string | undefined,
  filePath: string
): string {
  const prefix = getPlaygroundModelPrefix(playgroundId || "default");
  const encodedSegments = filePath
    .split("/")
    .filter((seg) => seg.length > 0)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `${prefix}${encodedSegments}`;
}

export interface SaveShortcutInput {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  key: string;
}

export function getSaveShortcutAction(
  event: SaveShortcutInput,
  hasOpenDialog: boolean
): { preventDefault: boolean; action: "save" | "save-all" | null } {
  const isModifierPressed = event.ctrlKey || event.metaKey;
  if (!isModifierPressed || event.altKey) {
    return { preventDefault: false, action: null };
  }

  if (event.key.toLowerCase() !== "s") {
    return { preventDefault: false, action: null };
  }

  if (hasOpenDialog) {
    return { preventDefault: true, action: null };
  }

  return {
    preventDefault: true,
    action: event.shiftKey ? "save-all" : "save",
  };
}

export const getEditorLanguage = (fileExtension: string): string => {
  const extension = fileExtension.toLowerCase();
  const languageMap: Record<string, string> = {
    // JavaScript/TypeScript
    js: "javascript",
    jsx: "javascript",
    ts: "typescript",
    tsx: "typescript",
    mjs: "javascript",
    cjs: "javascript",
    
    // Web languages
    json: "json",
    html: "html",
    htm: "html",
    css: "css",
    scss: "scss",
    sass: "scss",
    less: "less",
    
    // Markup/Documentation
    md: "markdown",
    markdown: "markdown",
    xml: "xml",
    yaml: "yaml",
    yml: "yaml",
    
    // Programming languages
    py: "python",
    python: "python",
    java: "java",
    c: "c",
    cpp: "cpp",
    cs: "csharp",
    php: "php",
    rb: "ruby",
    go: "go",
    rs: "rust",
    sh: "shell",
    bash: "shell",
    sql: "sql",
    
    // Config files
    toml: "ini",
    ini: "ini",
    conf: "ini",
    dockerfile: "dockerfile",
  };
  
  return languageMap[extension] || "plaintext";
};

export const configureMonaco = (monaco: Monaco) => {
  if (configuredMonacos.has(monaco as unknown as object)) {
    return;
  }
  configuredMonacos.add(monaco as unknown as object);

  // Define a beautiful modern dark theme
  monaco.editor.defineTheme("modern-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      // Comments
      { token: "comment", foreground: "7C7C7C", fontStyle: "italic" },
      { token: "comment.line", foreground: "7C7C7C", fontStyle: "italic" },
      { token: "comment.block", foreground: "7C7C7C", fontStyle: "italic" },
      
      // Keywords
      { token: "keyword", foreground: "C586C0", fontStyle: "bold" },
      { token: "keyword.control", foreground: "C586C0", fontStyle: "bold" },
      { token: "keyword.operator", foreground: "D4D4D4" },
      
      // Strings
      { token: "string", foreground: "CE9178" },
      { token: "string.quoted", foreground: "CE9178" },
      { token: "string.template", foreground: "CE9178" },
      
      // Numbers
      { token: "number", foreground: "B5CEA8" },
      { token: "number.hex", foreground: "B5CEA8" },
      { token: "number.float", foreground: "B5CEA8" },
      
      // Functions
      { token: "entity.name.function", foreground: "DCDCAA" },
      { token: "support.function", foreground: "DCDCAA" },
      
      // Variables
      { token: "variable", foreground: "9CDCFE" },
      { token: "variable.parameter", foreground: "9CDCFE" },
      { token: "variable.other", foreground: "9CDCFE" },
      
      // Types
      { token: "entity.name.type", foreground: "4EC9B0" },
      { token: "support.type", foreground: "4EC9B0" },
      { token: "storage.type", foreground: "569CD6" },
      
      // Classes
      { token: "entity.name.class", foreground: "4EC9B0" },
      { token: "support.class", foreground: "4EC9B0" },
      
      // Constants
      { token: "constant", foreground: "4FC1FF" },
      { token: "constant.language", foreground: "569CD6" },
      { token: "constant.numeric", foreground: "B5CEA8" },
      
      // Operators
      { token: "keyword.operator", foreground: "D4D4D4" },
      { token: "punctuation", foreground: "D4D4D4" },
      
      // HTML/XML
      { token: "tag", foreground: "569CD6" },
      { token: "tag.id", foreground: "9CDCFE" },
      { token: "tag.class", foreground: "92C5F8" },
      { token: "attribute.name", foreground: "9CDCFE" },
      { token: "attribute.value", foreground: "CE9178" },
      
      // CSS
      { token: "attribute.name.css", foreground: "9CDCFE" },
      { token: "attribute.value.css", foreground: "CE9178" },
      { token: "property-name.css", foreground: "9CDCFE" },
      { token: "property-value.css", foreground: "CE9178" },
      
      // JSON
      { token: "key", foreground: "9CDCFE" },
      { token: "string.key", foreground: "9CDCFE" },
      { token: "string.value", foreground: "CE9178" },
      
      // Error/Warning
      { token: "invalid", foreground: "F44747", fontStyle: "underline" },
      { token: "invalid.deprecated", foreground: "D4D4D4", fontStyle: "strikethrough" },
    ],
    colors: {
      // Editor background
      "editor.background": "#0D1117",
      "editor.foreground": "#E6EDF3",
      
      // Line numbers
      "editorLineNumber.foreground": "#7D8590",
      "editorLineNumber.activeForeground": "#F0F6FC",
      
      // Cursor
      "editorCursor.foreground": "#F0F6FC",
      
      // Selection
      "editor.selectionBackground": "#264F78",
      "editor.selectionHighlightBackground": "#ADD6FF26",
      "editor.inactiveSelectionBackground": "#3A3D41",
      
      // Current line
      "editor.lineHighlightBackground": "#21262D",
      "editor.lineHighlightBorder": "#30363D",
      
      // Gutter
      "editorGutter.background": "#0D1117",
      "editorGutter.modifiedBackground": "#BB800966",
      "editorGutter.addedBackground": "#347D3966",
      "editorGutter.deletedBackground": "#F8514966",
      
      // Scrollbar
      "scrollbar.shadow": "#0008",
      "scrollbarSlider.background": "#6E768166",
      "scrollbarSlider.hoverBackground": "#6E768188",
      "scrollbarSlider.activeBackground": "#6E7681BB",
      
      // Minimap
      "minimap.background": "#161B22",
      "minimap.selectionHighlight": "#264F78",
      
      // Find/Replace
      "editor.findMatchBackground": "#9E6A03",
      "editor.findMatchHighlightBackground": "#F2CC6080",
      "editor.findRangeHighlightBackground": "#3FB95040",
      
      // Word highlight
      "editor.wordHighlightBackground": "#575757B8",
      "editor.wordHighlightStrongBackground": "#004972B8",
      
      // Brackets
      "editorBracketMatch.background": "#0064001A",
      "editorBracketMatch.border": "#888888",
      
      // Indentation guides
      "editorIndentGuide.background": "#21262D",
      "editorIndentGuide.activeBackground": "#30363D",
      
      // Ruler
      "editorRuler.foreground": "#21262D",
      
      // Whitespace
      "editorWhitespace.foreground": "#6E7681",
      
      // Error/Warning squiggles
      "editorError.foreground": "#F85149",
      "editorWarning.foreground": "#D29922",
      "editorInfo.foreground": "#75BEFF",
      "editorHint.foreground": "#EEEEEE",
      
      // Suggest widget
      "editorSuggestWidget.background": "#161B22",
      "editorSuggestWidget.border": "#30363D",
      "editorSuggestWidget.foreground": "#E6EDF3",
      "editorSuggestWidget.selectedBackground": "#21262D",
      
      // Hover widget
      "editorHoverWidget.background": "#161B22",
      "editorHoverWidget.border": "#30363D",
      
      // Panel
      "panel.background": "#0D1117",
      "panel.border": "#30363D",
      
      // Activity bar
      "activityBar.background": "#0D1117",
      "activityBar.foreground": "#E6EDF3",
      "activityBar.border": "#30363D",
      
      // Side bar
      "sideBar.background": "#0D1117",
      "sideBar.foreground": "#E6EDF3",
      "sideBar.border": "#30363D",
    },
  });

  // Set the theme
  monaco.editor.setTheme("modern-dark");
  
  // Configure JS/TS defaults cleanly across Monaco 0.55.x (languages.typescript) and 0.57+ (monaco.typescript)
  type DefaultsTarget = {
    setDiagnosticsOptions: (opts: { noSemanticValidation: boolean; noSyntaxValidation: boolean }) => void;
    setCompilerOptions: (opts: Record<string, unknown>) => void;
  };
  type TypeScriptNs = {
    ScriptTarget: { Latest: number };
    ModuleResolutionKind: { NodeJs: number };
    ModuleKind: { ESNext: number };
    JsxEmit: { ReactJSX: number };
    javascriptDefaults?: DefaultsTarget;
    typescriptDefaults?: DefaultsTarget;
  };

  const tsNamespace =
    (monaco as unknown as { typescript?: TypeScriptNs }).typescript ??
    (monaco.languages as unknown as { typescript?: TypeScriptNs }).typescript;

  if (tsNamespace) {
    // Keep syntax errors visible while disabling semantic module-resolution errors
    // since browser buffers do not mount workspace node_modules/@types into Monaco VFS.
    const diagnosticsOptions = {
      noSemanticValidation: true,
      noSyntaxValidation: false,
    };
    const compilerOptions = {
      target: tsNamespace.ScriptTarget.Latest,
      allowNonTsExtensions: true,
      moduleResolution: tsNamespace.ModuleResolutionKind.NodeJs,
      module: tsNamespace.ModuleKind.ESNext,
      noEmit: true,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      jsx: tsNamespace.JsxEmit.ReactJSX,
      reactNamespace: "React",
      allowJs: true,
      typeRoots: ["node_modules/@types"],
    };

    tsNamespace.javascriptDefaults?.setDiagnosticsOptions(diagnosticsOptions);
    tsNamespace.typescriptDefaults?.setDiagnosticsOptions(diagnosticsOptions);
    tsNamespace.javascriptDefaults?.setCompilerOptions(compilerOptions);
    tsNamespace.typescriptDefaults?.setCompilerOptions(compilerOptions);
  }
};

export const defaultEditorOptions: StandaloneEditorOptions = {
  // Font settings
  fontSize: 14,
  fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', Consolas, 'Liberation Mono', Menlo, Courier, monospace",
  fontLigatures: true,
  fontWeight: "400",
  
  // Layout
  minimap: { 
    enabled: true,
    size: "proportional",
    showSlider: "mouseover"
  },
  scrollBeyondLastLine: false,
  automaticLayout: true,
  padding: { top: 16, bottom: 16 },
  
  // Line settings
  lineNumbers: "on",
  lineHeight: 20,
  renderLineHighlight: "all",
  renderWhitespace: "selection",
  
  // Indentation
  tabSize: 2,
  insertSpaces: true,
  detectIndentation: true,
  
  // Word wrapping
  wordWrap: "on",
  wordWrapColumn: 120,
  wrappingIndent: "indent",
  
  // Code folding
  folding: true,
  foldingHighlight: true,
  foldingStrategy: "indentation",
  showFoldingControls: "mouseover",
  
  // Scrolling
  smoothScrolling: true,
  mouseWheelZoom: true,
  fastScrollSensitivity: 5,
  
  // Selection
  multiCursorModifier: "ctrlCmd",
  selectionHighlight: true,
  occurrencesHighlight: "singleFile",
  
  // Suggestions & Inline AI Ghost Text
  suggestOnTriggerCharacters: true,
  acceptSuggestionOnEnter: "on",
  tabCompletion: "on",
  wordBasedSuggestions: "matchingDocuments",
  quickSuggestions: {
    other: true,
    comments: false,
    strings: false
  },
  inlineSuggest: {
    enabled: true,
    mode: "prefix",
    suppressSuggestions: false
  },
  suggest: {
    preview: false,
    showInlineDetails: false,
    insertMode: "replace"
  },
  
  // Formatting
  formatOnPaste: true,
  formatOnType: true,
  
  // Bracket matching
  matchBrackets: "always",
  bracketPairColorization: {
    enabled: true
  },
  
  // Guides
  guides: {
    indentation: true,
    highlightActiveIndentation: true
  },
  rulers: [80, 120],
  
  // Performance
  disableLayerHinting: false,
  disableMonospaceOptimizations: false,
  
  // Accessibility
  accessibilitySupport: "auto",
  
  // Cursor
  cursorBlinking: "smooth",
  cursorSmoothCaretAnimation: "on",
  cursorStyle: "line",
  cursorWidth: 2,
  
  // Find
  find: {
    addExtraSpaceOnTop: false,
    autoFindInSelection: "never",
    seedSearchStringFromSelection: "always"
  },
  
  // Hover
  hover: {
    enabled: "on",
    delay: 300,
    sticky: true
  },
  
  // Semantic highlighting
  "semanticHighlighting.enabled": true,
  
  // Sticky scroll
  stickyScroll: {
    enabled: true
  }
};