export type CodeLanguage = 'xml' | 'c' | 'cmake' | 'json' | 'dbc' | 'plain';

export type SyntaxTokenKind =
  | 'plain'
  | 'comment'
  | 'keyword'
  | 'tag'
  | 'attr'
  | 'type'
  | 'string'
  | 'number'
  | 'preprocessor'
  | 'punctuation';

export type SyntaxToken = {
  kind: SyntaxTokenKind;
  text: string;
};

/** Skip regex highlighting on extremely long single lines to guarantee O(1) frame budget. */
export const MAX_HIGHLIGHT_LINE_LENGTH = 4000;

export function detectCodeLanguage(filePath?: string | null, sample?: string): CodeLanguage {
  const normalized = (filePath ?? '').trim().toLowerCase();
  const baseName = normalized.split(/[\\/]/).at(-1) ?? normalized;

  if (
    baseName.endsWith('.arxml') ||
    baseName.endsWith('.xml') ||
    baseName.endsWith('.odx') ||
    baseName.endsWith('.odx-d') ||
    baseName.endsWith('.pdx') ||
    baseName.endsWith('.xsd')
  ) {
    return 'xml';
  }
  if (
    baseName.endsWith('.c') ||
    baseName.endsWith('.h') ||
    baseName.endsWith('.cpp') ||
    baseName.endsWith('.hpp') ||
    baseName.endsWith('.cc') ||
    baseName.endsWith('.hh') ||
    baseName.endsWith('.cxx')
  ) {
    return 'c';
  }
  if (baseName === 'cmakelists.txt' || baseName.endsWith('.cmake')) {
    return 'cmake';
  }
  if (baseName.endsWith('.json') || baseName.endsWith('.autra')) {
    return 'json';
  }
  if (baseName.endsWith('.dbc') || baseName.endsWith('.ldf')) {
    return 'dbc';
  }

  const head = (sample ?? '').slice(0, 256).trimStart();
  if (head.startsWith('<?xml') || head.startsWith('<AUTOSAR') || /^<[A-Za-z_][\w:-]*/.test(head)) {
    return 'xml';
  }
  if (head.startsWith('{') || head.startsWith('[')) {
    return 'json';
  }
  if (/^#(?:include|ifndef|define|pragma)\b/m.test(head)) {
    return 'c';
  }
  if (/^cmake_minimum_required\s*\(/im.test(head)) {
    return 'cmake';
  }
  if (/^(?:VERSION\s+"|BO_\s+\d+|LIN_description_file)/m.test(head)) {
    return 'dbc';
  }
  return 'plain';
}

const C_KEYWORDS = new Set([
  'auto',
  'break',
  'case',
  'const',
  'continue',
  'default',
  'do',
  'else',
  'enum',
  'extern',
  'for',
  'goto',
  'if',
  'inline',
  'register',
  'restrict',
  'return',
  'sizeof',
  'static',
  'struct',
  'switch',
  'typedef',
  'union',
  'volatile',
  'while',
  'class',
  'namespace',
  'constexpr',
  'nullptr',
  'true',
  'false',
  'NULL',
  'TRUE',
  'FALSE',
  'STD_ON',
  'STD_OFF',
  'E_OK',
  'E_NOT_OK',
]);

const C_TYPES = new Set([
  'void',
  'char',
  'short',
  'int',
  'long',
  'float',
  'double',
  'signed',
  'unsigned',
  'bool',
  'size_t',
  'ssize_t',
  'uint8',
  'uint16',
  'uint32',
  'uint64',
  'sint8',
  'sint16',
  'sint32',
  'sint64',
  'boolean',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'uint64_t',
  'int8_t',
  'int16_t',
  'int32_t',
  'int64_t',
  'Std_ReturnType',
  'PduIdType',
  'PduLengthType',
  'PduInfoType',
  'Com_SignalIdType',
]);

const CMAKE_KEYWORDS = new Set([
  'cmake_minimum_required',
  'project',
  'set',
  'unset',
  'option',
  'if',
  'elseif',
  'else',
  'endif',
  'foreach',
  'endforeach',
  'function',
  'endfunction',
  'macro',
  'endmacro',
  'add_library',
  'add_executable',
  'add_subdirectory',
  'add_custom_command',
  'add_custom_target',
  'target_sources',
  'target_include_directories',
  'target_link_libraries',
  'target_compile_definitions',
  'target_compile_options',
  'include',
  'find_package',
  'install',
  'message',
  'enable_testing',
  'add_test',
]);

const DBC_KEYWORDS = new Set([
  'VERSION',
  'NS_',
  'BS_',
  'BU_',
  'BO_',
  'SG_',
  'CM_',
  'BA_DEF_',
  'BA_DEF_DEF_',
  'BA_',
  'VAL_',
  'VAL_TABLE_',
  'SIG_GROUP_',
  'BO_TX_BU_',
  'EV_',
  'LIN_description_file',
  'LIN_protocol_version',
  'LIN_language_version',
  'LIN_speed',
  'Nodes',
  'Signals',
  'Frames',
  'Schedule_tables',
  'Signal_encoding_types',
  'Signal_representation',
]);

function pushToken(tokens: SyntaxToken[], kind: SyntaxTokenKind, text: string) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.kind === kind) {
    last.text += text;
  } else {
    tokens.push({ kind, text });
  }
}

function tokenizeXmlLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let pos = 0;
  const len = line.length;

  while (pos < len) {
    if (line.startsWith('<!--', pos)) {
      const end = line.indexOf('-->', pos + 4);
      const stop = end === -1 ? len : end + 3;
      pushToken(tokens, 'comment', line.slice(pos, stop));
      pos = stop;
      continue;
    }
    if (line.startsWith('<?', pos)) {
      const end = line.indexOf('?>', pos + 2);
      const stop = end === -1 ? len : end + 2;
      pushToken(tokens, 'preprocessor', line.slice(pos, stop));
      pos = stop;
      continue;
    }
    if (line[pos] === '<') {
      const closeBracket = line.indexOf('>', pos + 1);
      const tagEnd = closeBracket === -1 ? len : closeBracket + 1;
      let i = pos;
      // Opening '<' or '</'
      if (line.startsWith('</', i)) {
        pushToken(tokens, 'punctuation', '</');
        i += 2;
      } else {
        pushToken(tokens, 'punctuation', '<');
        i += 1;
      }
      // Tag name
      const nameStart = i;
      while (i < tagEnd && /[\w.:-]/.test(line[i])) i++;
      if (i > nameStart) {
        pushToken(tokens, 'tag', line.slice(nameStart, i));
      }
      // Attributes inside tag
      while (i < tagEnd) {
        if (line.startsWith('/>', i)) {
          pushToken(tokens, 'punctuation', '/>');
          i += 2;
          break;
        }
        if (line[i] === '>') {
          pushToken(tokens, 'punctuation', '>');
          i += 1;
          break;
        }
        if (/\s/.test(line[i])) {
          const wsStart = i;
          while (i < tagEnd && /\s/.test(line[i])) i++;
          pushToken(tokens, 'plain', line.slice(wsStart, i));
          continue;
        }
        if (line[i] === '"' || line[i] === "'") {
          const quote = line[i];
          const strStart = i++;
          while (i < tagEnd && line[i] !== quote) i++;
          if (i < tagEnd) i++;
          pushToken(tokens, 'string', line.slice(strStart, i));
          continue;
        }
        if (line[i] === '=') {
          pushToken(tokens, 'punctuation', '=');
          i += 1;
          continue;
        }
        const attrStart = i;
        while (i < tagEnd && !/[\s='"<>\/]/.test(line[i])) i++;
        if (i > attrStart) {
          pushToken(tokens, 'attr', line.slice(attrStart, i));
        } else {
          pushToken(tokens, 'plain', line[i]);
          i += 1;
        }
      }
      pos = tagEnd;
      continue;
    }
    // Text content between tags
    const nextLt = line.indexOf('<', pos);
    const stop = nextLt === -1 ? len : nextLt;
    pushToken(tokens, 'plain', line.slice(pos, stop));
    pos = stop;
  }

  return tokens;
}

const SPACED_C_DEREF_STATEMENT =
  /^\*\s+(?:\*|\(|[A-Za-z_]\w*(?:\s*(?:\.|->)\s*[A-Za-z_]\w*|\s*\[[^\]]*\])*)\s*(?:[+\-*/%&|^]?=|<<=|>>=|\+\+|--).*;\s*$/;

function tokenizeCLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const trimmed = line.trimStart();
  // Virtual rows have no preceding comment state. Treat star-prefixed prose
  // and banners as comments unless the line looks like a dereference statement.
  if (
    /^\*(?:\/|$)/.test(trimmed) ||
    (/^\*\s+/.test(trimmed) && !SPACED_C_DEREF_STATEMENT.test(trimmed))
  ) {
    return [{ kind: 'comment', text: line }];
  }
  if (trimmed.startsWith('#')) {
    const indent = line.length - trimmed.length;
    if (indent > 0) pushToken(tokens, 'plain', line.slice(0, indent));
    const match = /^(#\s*[A-Za-z_]\w*)(.*)$/.exec(trimmed);
    if (match) {
      pushToken(tokens, 'preprocessor', match[1]);
      const rest = match[2];
      if (rest) {
        const incMatch = /^(\s*)(<[^>\n]+>|"[^"\n]+")(.*)$/.exec(rest);
        if (incMatch) {
          pushToken(tokens, 'plain', incMatch[1]);
          pushToken(tokens, 'string', incMatch[2]);
          if (incMatch[3]) pushToken(tokens, 'plain', incMatch[3]);
        } else {
          pushToken(tokens, 'plain', rest);
        }
      }
      return tokens;
    }
  }

  let pos = 0;
  const len = line.length;
  while (pos < len) {
    if (line.startsWith('//', pos)) {
      pushToken(tokens, 'comment', line.slice(pos));
      break;
    }
    if (line.startsWith('/*', pos)) {
      const end = line.indexOf('*/', pos + 2);
      const stop = end === -1 ? len : end + 2;
      pushToken(tokens, 'comment', line.slice(pos, stop));
      pos = stop;
      continue;
    }
    if (line[pos] === '"' || line[pos] === "'") {
      const quote = line[pos];
      const start = pos++;
      while (pos < len) {
        if (line[pos] === '\\' && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (line[pos] === quote) {
          pos++;
          break;
        }
        pos++;
      }
      pushToken(tokens, 'string', line.slice(start, pos));
      continue;
    }
    if (/\d/.test(line[pos]) && (pos === 0 || !/[A-Za-z0-9_]/.test(line[pos - 1]))) {
      const start = pos;
      if (line.startsWith('0x', pos) || line.startsWith('0X', pos)) {
        pos += 2;
        while (pos < len && /[0-9a-fA-F]/.test(line[pos])) pos++;
      } else {
        while (pos < len && /[0-9.]/.test(line[pos])) pos++;
      }
      while (pos < len && /[uUlLfF]/.test(line[pos])) pos++;
      pushToken(tokens, 'number', line.slice(start, pos));
      continue;
    }
    if (/[A-Za-z_]/.test(line[pos])) {
      const start = pos;
      while (pos < len && /[A-Za-z0-9_]/.test(line[pos])) pos++;
      const word = line.slice(start, pos);
      if (C_KEYWORDS.has(word)) {
        pushToken(tokens, 'keyword', word);
      } else if (C_TYPES.has(word) || /Type$/.test(word)) {
        pushToken(tokens, 'type', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      continue;
    }
    pushToken(tokens, 'plain', line[pos]);
    pos += 1;
  }
  return tokens;
}

function tokenizeCMakeLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let pos = 0;
  const len = line.length;
  while (pos < len) {
    if (line[pos] === '#') {
      pushToken(tokens, 'comment', line.slice(pos));
      break;
    }
    if (line[pos] === '"') {
      const start = pos++;
      while (pos < len) {
        if (line[pos] === '\\' && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (line[pos] === '"') {
          pos++;
          break;
        }
        pos++;
      }
      pushToken(tokens, 'string', line.slice(start, pos));
      continue;
    }
    if (line.startsWith('${', pos)) {
      const end = line.indexOf('}', pos + 2);
      if (end !== -1) {
        pushToken(tokens, 'preprocessor', line.slice(pos, end + 1));
        pos = end + 1;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(line[pos])) {
      const start = pos;
      while (pos < len && /[A-Za-z0-9_]/.test(line[pos])) pos++;
      const word = line.slice(start, pos);
      if (CMAKE_KEYWORDS.has(word.toLowerCase())) {
        pushToken(tokens, 'keyword', word);
      } else if (/^[A-Z][A-Z0-9_]{2,}$/.test(word)) {
        pushToken(tokens, 'attr', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      continue;
    }
    pushToken(tokens, 'plain', line[pos]);
    pos += 1;
  }
  return tokens;
}

function tokenizeJsonLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let pos = 0;
  const len = line.length;
  while (pos < len) {
    if (line[pos] === '"') {
      const start = pos++;
      while (pos < len) {
        if (line[pos] === '\\' && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (line[pos] === '"') {
          pos++;
          break;
        }
        pos++;
      }
      const str = line.slice(start, pos);
      let lookahead = pos;
      while (lookahead < len && /\s/.test(line[lookahead])) lookahead++;
      pushToken(tokens, line[lookahead] === ':' ? 'attr' : 'string', str);
      continue;
    }
    if (/-?\d/.test(line.slice(pos, pos + 2))) {
      const match = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(line.slice(pos));
      if (match) {
        pushToken(tokens, 'number', match[0]);
        pos += match[0].length;
        continue;
      }
    }
    if (/[a-z]/.test(line[pos])) {
      const match = /^(?:true|false|null)\b/.exec(line.slice(pos));
      if (match) {
        pushToken(tokens, 'keyword', match[0]);
        pos += match[0].length;
        continue;
      }
    }
    pushToken(tokens, 'plain', line[pos]);
    pos += 1;
  }
  return tokens;
}

function tokenizeDbcLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let pos = 0;
  const len = line.length;
  while (pos < len) {
    if (line.startsWith('//', pos)) {
      pushToken(tokens, 'comment', line.slice(pos));
      break;
    }
    if (line[pos] === '"') {
      const start = pos++;
      while (pos < len) {
        if (line[pos] === '\\' && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (line[pos] === '"') {
          pos++;
          break;
        }
        pos++;
      }
      pushToken(tokens, 'string', line.slice(start, pos));
      continue;
    }
    if (/\d/.test(line[pos]) && (pos === 0 || !/[A-Za-z0-9_]/.test(line[pos - 1]))) {
      const match = /^(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?)/.exec(line.slice(pos));
      if (match) {
        pushToken(tokens, 'number', match[0]);
        pos += match[0].length;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(line[pos])) {
      const start = pos;
      while (pos < len && /[A-Za-z0-9_]/.test(line[pos])) pos++;
      const word = line.slice(start, pos);
      pushToken(tokens, DBC_KEYWORDS.has(word) ? 'keyword' : 'plain', word);
      continue;
    }
    pushToken(tokens, 'plain', line[pos]);
    pos += 1;
  }
  return tokens;
}

export function tokenizeCodeLine(line: string, language: CodeLanguage): SyntaxToken[] {
  if (!line || language === 'plain' || line.length > MAX_HIGHLIGHT_LINE_LENGTH) {
    return [{ kind: 'plain', text: line }];
  }
  switch (language) {
    case 'xml':
      return tokenizeXmlLine(line);
    case 'c':
      return tokenizeCLine(line);
    case 'cmake':
      return tokenizeCMakeLine(line);
    case 'json':
      return tokenizeJsonLine(line);
    case 'dbc':
      return tokenizeDbcLine(line);
    default:
      return [{ kind: 'plain', text: line }];
  }
}
