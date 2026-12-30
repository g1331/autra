import { isMessage, message, translate, type Language, type Text } from '../i18n';
import { displayPath } from '../pathDisplay';
import type { ProjectProjection } from '../ipc/types';
import type { NoticeOperation } from '../shared/ui/forms';

export type NoticeSummaryKind =
  'bit-overlap' | 'compile' | 'open-uri' | 'save-permission' | 'sanitized' | 'plain';

export type FormattedNoticeContent = {
  full: string;
  headline: string;
  detail: string;
  hasSeparateDetail: boolean;
  isLongHeadline: boolean;
  isProcessOutput: boolean;
  copyPayload: string;
  copyPath?: string;
  kind: NoticeSummaryKind;
};

const SHA256_RE = /\b(?:0x)?[0-9a-fA-F]{64}\b/g;
const SHA256_TEST_RE = /\b(?:0x)?[0-9a-fA-F]{64}\b/;
const UPPER_CODE_PREFIX_RE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+[:：]\s*/g;

const BIT_OVERLAP_MARKER_RE =
  /\b(?:CAN_SIGNAL_OVERLAP|BIT_OVERLAP|signal_bit_overlap|signal_overlap)\b|信号发生重叠|位布局重叠|信号位重叠|Signals in one ComIPdu overlap|overlaps signal/i;

const DESKTOP_VALIDATION_KEYS = new Set([
  'backend.desktop.path_not_found',
  'backend.desktop.unsafe_path',
  'backend.desktop.path_required',
]);

const DESKTOP_VALIDATION_TEXT_RE =
  /目标路径不存在[：:]|Target path does not exist:|不允许通过文件管理器打开此路径[：:]|is not allowed to be opened in the file manager|请提供要打开的文件或目录路径|Provide a file or directory path|backend\.desktop\.(?:path_not_found|unsafe_path|path_required)/i;

const STRICT_OPEN_URI_MARKER_RE =
  /org\.freedesktop\.portal\.OpenURI|org\.freedesktop\.FileManager1|open_in_file_manager|open_file_manager_failed|无法在文件管理器中打开|打开文件管理器失败|Could not open .+ in the file manager|Opening file manager failed|portal OpenDirectory fallback failed|parent directory fallback failed|portal OpenDirectory request cancelled by user \(response=1\)/i;

const PORTAL_OPEN_DIR_CANCELLED_RE =
  /portal OpenDirectory request cancelled by user \(response=1\)/i;

const SAVE_PERMISSION_RE =
  /\bPermission denied\b|\bos error 13\b|\bos error 5\b|\bEACCES\b|\bEPERM\b|\bAccess is denied\b|\bRead-only file system\b|\bos error 30\b|\bEROFS\b/i;

const SAVE_READONLY_FS_RE = /\bRead-only file system\b|\bos error 30\b|\bEROFS\b/i;

const HISTORICAL_SAVE_CONTEXT_RE =
  /(?:保存(?:失败|配置|工程|标准输入)|无法保存|Save failed|Failed to save|Could not save|save_(?:project|integration|as_project))/i;

const PROCESS_STREAM_OUTPUT_RE = /(?:^|\n)\s*(?:stdout|stderr):/i;

const COMPILE_COMMAND_MARKER_RE =
  /\bcommand=\[|受控命令失败|Owned command failed|ninja:\s*build stopped|^\[\d+\/\d+\]\s+(?:Building|Linking|Compiling)/m;

const COMPILER_TOOL_NAMES = new Set([
  'gcc',
  'g++',
  'cc',
  'cc1',
  'cc1plus',
  'clang',
  'clang++',
  'ld',
  'lld',
  'ld.lld',
  'ld.bfd',
  'ld.gold',
  'collect2',
  'ninja',
  'make',
  'cmake',
  'cl',
  'link',
]);

function pathBasename(value: string): string {
  const cleaned = value
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\\/]+$/, '');
  const segments = cleaned.split(/[\\/]/).filter(Boolean);
  return segments.at(-1) ?? cleaned;
}

function compactDisplayPath(rawPath: string, maxChars = 48): string {
  const normalized = displayPath(rawPath).trim();
  if (normalized.length <= maxChars) return normalized;
  const sep = normalized.includes('\\') && !normalized.includes('/') ? '\\' : '/';
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  if (parts.length >= 2) {
    const tail = `${parts[parts.length - 2]}${sep}${parts[parts.length - 1]}`;
    if (tail.length + 4 <= maxChars) {
      return `…${sep}${tail}`;
    }
    const base = parts[parts.length - 1]!;
    if (base.length + 4 <= maxChars) {
      return `…${sep}${base}`;
    }
  }
  const headLen = Math.max(8, Math.floor((maxChars - 1) * 0.4));
  const tailLen = Math.max(12, maxChars - 1 - headLen);
  return `${normalized.slice(0, headLen)}…${normalized.slice(-tailLen)}`;
}

/** Detects user-cancelled XDG OpenURI portal requests (`response=1`). */
export function isOpenFileManagerCancelled(error: unknown, depth = 0): boolean {
  if (depth > 8 || error == null) return false;
  if (typeof error === 'string') return PORTAL_OPEN_DIR_CANCELLED_RE.test(error);
  if (error instanceof Error) return PORTAL_OPEN_DIR_CANCELLED_RE.test(error.message);
  if (isMessage(error)) {
    for (const val of Object.values(error.params)) {
      if (isOpenFileManagerCancelled(val, depth + 1)) return true;
    }
    if ('values' in error && error.values) {
      for (const nested of Object.values(error.values)) {
        if (isOpenFileManagerCancelled(nested, depth + 1)) return true;
      }
    }
    return false;
  }
  if (Array.isArray(error)) {
    return error.some((item) => isOpenFileManagerCancelled(item, depth + 1));
  }
  if (typeof error === 'object' && 'message' in error) {
    return isOpenFileManagerCancelled((error as { message: unknown }).message, depth + 1);
  }
  return false;
}

/** Extracts the primary backend `LocalizedText` key from an IPC error payload when present. */
export function extractBackendErrorKey(error: unknown, depth = 0): string | undefined {
  if (depth > 8 || error == null) return undefined;
  if (isMessage(error)) {
    if (error.key.startsWith('backend.')) return error.key;
    if ('values' in error && error.values) {
      for (const nested of Object.values(error.values)) {
        const found = extractBackendErrorKey(nested, depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  }
  if (Array.isArray(error)) {
    for (const item of error) {
      const found = extractBackendErrorKey(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof error === 'object' && 'message' in error && !(error instanceof Error)) {
    return extractBackendErrorKey((error as { message: unknown }).message, depth + 1);
  }
  return undefined;
}

/** Formats sorted or unsorted integer bit indices into compact ranges like `8–15` or `0–3, 8–11`. */
export function formatBitRanges(bits: readonly number[]): string {
  const unique = Array.from(new Set(bits.filter((n) => Number.isInteger(n) && n >= 0))).sort(
    (a, b) => a - b,
  );
  if (unique.length === 0) return '';
  const ranges: string[] = [];
  let start = unique[0]!;
  let prev = start;
  for (let i = 1; i < unique.length; i += 1) {
    const current = unique[i]!;
    if (current === prev + 1) {
      prev = current;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = current;
      prev = current;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
  return ranges.join(', ');
}

function isHexHash(value: string): boolean {
  return /^(?:0x)?[0-9a-fA-F]{32,64}$/.test(value.trim());
}

function cleanObjectName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw
    .trim()
    .replace(/^["'`]|["'`]$/g, '')
    .replace(/[，。,.;:：]+$/, '');
  if (!trimmed || isHexHash(trimmed) || trimmed.startsWith('entry-range:')) return null;
  const segment = trimmed.includes('/')
    ? (trimmed.split('/').filter(Boolean).at(-1) ?? '')
    : trimmed;
  if (!segment || isHexHash(segment)) return null;
  return segment;
}

function parseCounterexampleBits(source: string): string | null {
  // Core CAN_SIGNAL_OVERLAP counterexample format:
  // `{prev_start}:{prev_len}:{start}:{len}:{prev_endian}:{endian}:[8, 9, 10, ...]`
  const coreMatch = source.match(/\b\d+:\d+:\d+:\d+:(?:true|false):(?:true|false):\[([0-9,\s]*)\]/);
  if (coreMatch) {
    const nums = (coreMatch[1] ?? '')
      .split(',')
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n));
    return formatBitRanges(nums) || null;
  }

  const arrayMatch = source.match(/\bbits?\s*[=:]?\s*\[([0-9,\s]*)\]/i);
  if (arrayMatch) {
    const nums = (arrayMatch[1] ?? '')
      .split(',')
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n));
    return formatBitRanges(nums) || null;
  }

  const rangeMatch = source.match(/(?:bits?|位(?:段)?)\s*[:=]?\s*(\d+)\s*(?:\.\.|[-–~])\s*(\d+)/i);
  if (rangeMatch?.[1] && rangeMatch?.[2]) {
    return `${rangeMatch[1]}–${rangeMatch[2]}`;
  }

  const singleBitMatch = source.match(/(?:bit|位)\s*[:=]?\s*(\d+)\b/i);
  if (singleBitMatch?.[1]) {
    return singleBitMatch[1];
  }

  return null;
}

function buildBitOverlapMessage(
  frame: string | null,
  signals: readonly string[],
  bits: string | null,
): Text {
  const uniqueSignals = Array.from(new Set(signals.filter(Boolean))).slice(0, 3);
  const signalsLabel = uniqueSignals.length > 0 ? uniqueSignals.join(' / ') : null;
  if (frame && signalsLabel && bits) {
    return message('shell.toast.summary.bitOverlapFull', {
      frame,
      signals: signalsLabel,
      bits,
    });
  }
  if (frame && bits) {
    return message('shell.toast.summary.bitOverlapFrameBits', { frame, bits });
  }
  if (signalsLabel && bits) {
    return message('shell.toast.summary.bitOverlapSignalsBits', {
      signals: signalsLabel,
      bits,
    });
  }
  if (frame && signalsLabel) {
    return message('shell.toast.summary.bitOverlapFrameSignals', {
      frame,
      signals: signalsLabel,
    });
  }
  if (frame) {
    return message('shell.toast.summary.bitOverlapFrame', { frame });
  }
  return message('shell.toast.summary.bitOverlapGeneric');
}

type BitOverlapEntry = {
  isBitOverlap: boolean;
  hasExplicitNonOverlapRule: boolean;
  frameName: string | null;
  signalNames: string[];
  bits: string | null;
};

function emptyBitOverlapEntry(): BitOverlapEntry {
  return {
    isBitOverlap: false,
    hasExplicitNonOverlapRule: false,
    frameName: null,
    signalNames: [],
    bits: null,
  };
}

function isDiagnosticBoundaryNode(node: unknown): boolean {
  if (!isMessage(node)) return false;
  return (
    node.key === 'backend.arxml.changes.configuration_diagnostic_context' ||
    node.key === 'backend.arxml.integration_diagnostic_context' ||
    node.key === 'backend.arxml.changes.field_change_context' ||
    node.key.startsWith('backend.dbc.finding.')
  );
}

function isOverlapIndicatorNode(node: unknown): boolean {
  if (typeof node === 'string') {
    return BIT_OVERLAP_MARKER_RE.test(node) || parseCounterexampleBits(node) !== null;
  }
  if (!isMessage(node)) return false;
  if (
    node.key === 'backend.definitions.validation.signal_overlap' ||
    node.key === 'backend.dbc.finding.signal_bit_overlap'
  ) {
    return true;
  }
  if (node.key === 'backend.arxml.changes.validation_witness_context') {
    const ruleId = String(node.params.rule_id ?? '');
    return /CAN_SIGNAL_OVERLAP|BIT_OVERLAP/i.test(ruleId);
  }
  return false;
}

/**
 * Resolves structured `CAN_SIGNAL_OVERLAP` backend error ASTs against the active
 * projection on a **per-diagnostic** basis so non-overlap diagnostics in a mixed
 * array can never donate their frame/object name to a separate overlap diagnostic.
 */
export function summarizeBitOverlapFromAst(
  error: unknown,
  projection: ProjectProjection | null | undefined,
): Text | null {
  const objectById = new Map<string, ProjectProjection['objects'][number]>();
  for (const obj of projection?.objects ?? []) {
    objectById.set(obj.objectId, obj);
  }

  const applyNodeToEntry = (entry: BitOverlapEntry, node: unknown) => {
    if (typeof node === 'string') {
      if (!entry.bits) {
        const parsed = parseCounterexampleBits(node);
        if (parsed) entry.bits = parsed;
      }
      if (BIT_OVERLAP_MARKER_RE.test(node)) entry.isBitOverlap = true;
      return;
    }
    if (!isMessage(node)) return;

    if (node.key === 'backend.definitions.validation.signal_overlap') {
      entry.isBitOverlap = true;
      return;
    }
    if (node.key === 'backend.dbc.finding.signal_bit_overlap') {
      entry.isBitOverlap = true;
      entry.frameName ??= cleanObjectName(String(node.params.message ?? ''));
      const sigA = cleanObjectName(String(node.params.signal ?? ''));
      const sigB = cleanObjectName(String(node.params.other ?? ''));
      if (sigA) entry.signalNames.push(sigA);
      if (sigB) entry.signalNames.push(sigB);
      return;
    }
    if (
      node.key === 'backend.arxml.changes.configuration_diagnostic_context' ||
      node.key === 'backend.arxml.integration_diagnostic_context'
    ) {
      const code = String(node.params.code ?? '');
      const ruleId = String(node.params.rule_id ?? '');
      if (/CAN_SIGNAL_OVERLAP|BIT_OVERLAP/i.test(code) || /CAN_SIGNAL_OVERLAP/i.test(ruleId)) {
        entry.isBitOverlap = true;
      } else if (code || ruleId) {
        // Explicit non-overlap rule (e.g. LIMIT_ERROR): never allow a subsequent bare
        // `signal_overlap` node without its own context to borrow this diagnostic's frameName.
        entry.hasExplicitNonOverlapRule = true;
      }
      const objId = String(node.params.object_id ?? '');
      const resolvedObj = objId ? objectById.get(objId) : undefined;
      if (resolvedObj) {
        const resolvedName = cleanObjectName(resolvedObj.shortName || resolvedObj.path);
        const defId = resolvedObj.definitionId ?? '';
        if (resolvedName && (!defId || defId.endsWith('/ComIPdu'))) {
          entry.frameName ??= resolvedName;
        }
      }
      const pathName = cleanObjectName(String(node.params.path ?? ''));
      if (pathName) entry.frameName ??= pathName;
      return;
    }
    if (node.key === 'backend.arxml.changes.validation_witness_context') {
      const ruleId = String(node.params.rule_id ?? '');
      if (/CAN_SIGNAL_OVERLAP|BIT_OVERLAP/i.test(ruleId)) {
        entry.isBitOverlap = true;
      }
      const rawSubjects = String(node.params.subjects ?? '');
      let subjects: unknown = [];
      try {
        subjects = JSON.parse(rawSubjects);
      } catch {
        subjects = [];
      }
      if (Array.isArray(subjects)) {
        for (const subject of subjects) {
          if (typeof subject !== 'string') continue;
          const resolved = objectById.get(subject);
          if (resolved) {
            const name = cleanObjectName(resolved.shortName || resolved.path);
            if (!name) continue;
            const defId = resolved.definitionId ?? '';
            if (defId.endsWith('/ComIPdu')) {
              entry.frameName ??= name;
            } else if (
              defId.endsWith('/ComSignal') ||
              defId.endsWith('/ComGroupSignal') ||
              defId.endsWith('/ISignal')
            ) {
              entry.signalNames.push(name);
            }
          } else if (subject.startsWith('created-path:')) {
            const name = cleanObjectName(subject.slice('created-path:'.length));
            if (name) entry.signalNames.push(name);
          }
        }
      }
    }
  };

  const collectEntries = (node: unknown): BitOverlapEntry[] => {
    if (node == null) return [];
    if (!Array.isArray(node)) {
      const single = emptyBitOverlapEntry();
      applyNodeToEntry(single, node);
      return single.isBitOverlap ? [single] : [];
    }

    const collected: BitOverlapEntry[] = [];
    let current: BitOverlapEntry | null = null;
    const flushCurrent = () => {
      if (current?.isBitOverlap) {
        collected.push(current);
      }
      current = null;
    };

    for (const item of node) {
      if (Array.isArray(item)) {
        // Nested diagnostic entries keep strictly isolated attribution scopes.
        flushCurrent();
        collected.push(...collectEntries(item));
        continue;
      }
      if (isMessage(item) && item.key === 'backend.arxml.changes.field_change_context') {
        flushCurrent();
        continue;
      }
      if (isDiagnosticBoundaryNode(item)) {
        flushCurrent();
        current = emptyBitOverlapEntry();
        applyNodeToEntry(current, item);
        continue;
      }
      if (current?.hasExplicitNonOverlapRule && isOverlapIndicatorNode(item)) {
        // Bare `signal_overlap` following an explicit non-overlap diagnostic starts its own
        // isolated record so it never steals the earlier diagnostic's frame/object name.
        flushCurrent();
        current = emptyBitOverlapEntry();
      }
      if (current === null) {
        current = emptyBitOverlapEntry();
      }
      applyNodeToEntry(current, item);
    }
    flushCurrent();
    return collected;
  };

  const entries = collectEntries(error);
  if (entries.length === 0) return null;
  const primary = entries[0]!;
  return buildBitOverlapMessage(primary.frameName, primary.signalNames, primary.bits);
}

function splitDiagnosticTextBlocks(combined: string): string[] {
  const blocks = combined
    .split(/(?=(?:^|\n)\s*(?:诊断\s+[A-Z0-9_]+[：:]|Diagnostic\s+[A-Z0-9_]+:))/i)
    .map((part) => part.trim())
    .filter(Boolean);
  return blocks.length > 0 ? blocks : [combined];
}

function summarizeBitOverlapText(combined: string): string {
  const blocks = splitDiagnosticTextBlocks(combined);
  const overlapBlock = blocks.find((block) => BIT_OVERLAP_MARKER_RE.test(block)) ?? combined;

  let frame: string | null = null;
  const signals: string[] = [];

  // Bilingual DBC / message overlap patterns
  const zhDbc = overlapBlock.match(
    /报文\s+([^\s，。,：:]+)\s*中信号\s+([^\s，。,与]+)\s*与信号\s+([^\s，。,存发在]+)/,
  );
  if (zhDbc) {
    frame = cleanObjectName(zhDbc[1]);
    const a = cleanObjectName(zhDbc[2]);
    const b = cleanObjectName(zhDbc[3]);
    if (a) signals.push(a);
    if (b) signals.push(b);
  }
  const enDbc = overlapBlock.match(
    /Signal\s+([^\s,.;]+)\s+overlaps\s+signal\s+([^\s,.;]+)\s+in\s+message\s+([^\s,.;]+)/i,
  );
  if (enDbc) {
    const a = cleanObjectName(enDbc[1]);
    const b = cleanObjectName(enDbc[2]);
    if (a) signals.push(a);
    if (b) signals.push(b);
    frame ??= cleanObjectName(enDbc[3]);
  }

  // Diagnostic context path/frame/object extraction (strictly from the overlap block!)
  const pathPatterns = [
    /(?:路径|path)\s*[=:]?\s*(\/[^\s，。,;"]+)/i,
    /\b(?:frame|pdu|message|ComIPdu)\s*[=:]\s*([^\s，。,;"]+)/i,
  ];
  for (const pattern of pathPatterns) {
    if (frame) break;
    const match = overlapBlock.match(pattern);
    if (match?.[1]) {
      frame = cleanObjectName(match[1]);
    }
  }

  // Explicit signal list key-value pairs (e.g. signals=[SigA, SigB] or signal=SigA other=SigB)
  const sigListMatch = overlapBlock.match(/\bsignals?\s*[=:]\s*\[([^\]]+)\]/i);
  if (sigListMatch?.[1]) {
    for (const token of sigListMatch[1].split(/[,\s/]+/)) {
      const cleaned = cleanObjectName(token);
      if (cleaned && cleaned !== frame) signals.push(cleaned);
    }
  } else {
    for (const m of overlapBlock.matchAll(
      /\b(?:signal|other_signal|other)\s*[=:]\s*([^\s，。,;"]+)/gi,
    )) {
      const cleaned = cleanObjectName(m[1]);
      if (cleaned && cleaned !== frame) signals.push(cleaned);
    }
  }

  // Non-hash created-path subjects in witness arrays
  for (const m of overlapBlock.matchAll(/created-path:([^\s",\]}]+)/g)) {
    const cleaned = cleanObjectName(m[1]);
    if (cleaned && cleaned !== frame) signals.push(cleaned);
  }

  const bits = parseCounterexampleBits(overlapBlock);
  const msg = buildBitOverlapMessage(frame, signals, bits);
  return isMessage(msg) ? translate(msg.key, msg.params) : String(msg);
}

type CompilerDiagnostic = {
  text: string;
};

function isCompilerInvocationLine(line: string): boolean {
  return (
    /(?:^|\s)(?:\/[^\s]*\/)?(?:gcc|g\+\+|clang|clang\+\+|cc|ccache|cl\.exe)(?:\s|$)/i.test(line) &&
    /\s-[cIoDWfO]/.test(line)
  );
}

function normalizePathKey(rawPath: string): string {
  // Preserve exact case (case-sensitive Linux paths like `/src/A.c` vs `/src/a.c`)
  // and internal spaces (`/src/my dir/A.c` vs `/src/my  dir/A.c`).
  return rawPath
    .trim()
    .replace(/^["']|["']$/g, '')
    .replaceAll('\\', '/');
}

function extractCompilerDiagnostics(source: string): CompilerDiagnostic[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const found: CompilerDiagnostic[] = [];
  const seen = new Set<string>();

  const pushUnique = (dedupeKey: string, text: string) => {
    const normalized = text.replace(/\s+/g, ' ').trim();
    const key = dedupeKey.trim();
    if (!normalized || !key || seen.has(key)) return;
    seen.add(key);
    found.push({ text: normalized });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const line = rawLine.trim();
    if (!line) continue;

    // Skip metadata, Ninja progress lines, stdout/stderr markers, source caret lines, and raw command lines
    if (
      /\bcommand=\[/.test(line) ||
      /^(?:受控命令失败|Owned command failed)/i.test(line) ||
      /^\[\d+\/\d+\]\s+/.test(line) ||
      /^FAILED:\s*/i.test(line) ||
      /^(?:stdout|stderr):\s*$/i.test(line) ||
      /^ninja:\s*build stopped/i.test(line) ||
      /^\d*\s*\|/.test(line) ||
      /^[\^~]+$/.test(line) ||
      isCompilerInvocationLine(line)
    ) {
      continue;
    }

    // 1. GCC / Clang `file:line(:col)?: (fatal )?error: reason`
    const gccMatch = line.match(
      /^((?:[A-Za-z]:)?[^\r\n:]+?):(\d+)(?::(\d+))?:\s*(fatal error|error):\s*(.+)$/i,
    );
    if (gccMatch) {
      const rawFile = gccMatch[1]!.trim();
      const base = pathBasename(rawFile);
      if (base && !COMPILER_TOOL_NAMES.has(base.toLowerCase())) {
        const lineNo = gccMatch[2]!;
        const colNo = gccMatch[3] ?? '';
        const kind = gccMatch[4]!.toLowerCase();
        const reason = gccMatch[5]!.trim();
        const loc = colNo ? `${base}:${lineNo}:${colNo}` : `${base}:${lineNo}`;
        pushUnique(
          `gcc|${normalizePathKey(rawFile)}|${lineNo}|${colNo}|${kind}|${reason}`,
          `${loc}: ${kind}: ${reason}`,
        );
        continue;
      }
    }

    // 2. MSVC `file(line[,col]): (fatal error|error|致命错误|错误) Cxxxx: reason`
    //    Supports parenthesized directory names such as `项目(旧)\A.c(42):` and `Program Files (x86)`.
    const msvcMatch = line.match(
      /^((?:[A-Za-z]:)?[^\r\n]+?)\((\d+)(?:,(\d+))?\)\s*:\s*(fatal error|error|致命错误|错误)\s+([A-Z]+\d+)\s*[:：]\s*(.+)$/i,
    );
    if (msvcMatch) {
      const rawFile = msvcMatch[1]!.trim();
      const base = pathBasename(rawFile);
      const lineNo = msvcMatch[2]!;
      const colNo = msvcMatch[3] ?? '';
      const rawKind = msvcMatch[4]!;
      const kind = /^[A-Za-z ]+$/.test(rawKind) ? rawKind.toLowerCase() : rawKind;
      const code = msvcMatch[5]!.toUpperCase();
      const reason = msvcMatch[6]!.trim();
      const loc = colNo ? `${base}(${lineNo},${colNo})` : `${base}(${lineNo})`;
      pushUnique(
        `msvc|${normalizePathKey(rawFile)}|${lineNo}|${colNo}|${code}|${reason}`,
        `${loc}: ${kind} ${code}: ${reason}`,
      );
      continue;
    }

    // 3. Linker errors: `ld: main.o:(.text+0x10): undefined reference to 'foo'`,
    //    `/usr/bin/ld: file.c:88: undefined reference ...`, `ld.lld: error: undefined symbol: ...`,
    //    `LINK : fatal error LNK1120: ...`, `multiple definition of ...`.
    const ldMatch = line.match(
      /^(?:(?:[^\r\n:]*?(?:ld|lld|ld\.lld|ld\.bfd|ld\.gold|collect2|link)(?:\.exe)?)\s*:\s+)?(?:((?:[A-Za-z]:)?[^\r\n:]+?):(?:\(([^)]+)\)|(\d+)):\s*)?(?:error:\s*)?(undefined reference to\s+.+|unresolved external symbol\s+.+|undefined symbol:\s*.+|multiple definition of\s+.+|(?:fatal )?error\s+LNK\d+\s*:\s*.+)$/i,
    );
    if (ldMatch) {
      const rawTarget = ldMatch[1]?.trim() ?? '';
      const base = rawTarget ? pathBasename(rawTarget) : '';
      const section = ldMatch[2]?.trim() ?? '';
      const lineNo = ldMatch[3] ?? '';
      const reason = ldMatch[4]!.trim();
      const loc = base
        ? section
          ? `${base}:(${section}): `
          : lineNo
            ? `${base}:${lineNo}: `
            : `${base}: `
        : '';
      pushUnique(
        `ld|${normalizePathKey(rawTarget)}|${section}|${lineNo}|${reason}`,
        `${loc}${reason}`,
      );
      continue;
    }

    // 4. CMake Error
    const cmakeMatch = line.match(/^CMake Error(?:\s+at\s+([^:]+:\d+)[^:]*)?:\s*(.*)$/i);
    if (cmakeMatch) {
      const rawLoc = cmakeMatch[1]?.trim() ?? '';
      const loc = rawLoc ? pathBasename(rawLoc) : '';
      let reason = (cmakeMatch[2] ?? '').trim();
      if (!reason && i + 1 < lines.length) {
        reason = (lines[i + 1] ?? '').trim();
      }
      pushUnique(
        `cmake|${normalizePathKey(rawLoc)}|${reason}`,
        loc
          ? `CMake (${loc}): ${reason || 'configuration failed'}`
          : `CMake: ${reason || 'configuration failed'}`,
      );
      continue;
    }

    // 5. Tool-prefixed or standalone `fatal error:` (e.g. `cc1: fatal error: missing.h: ...`)
    const fatalMatch = line.match(/^(?:([^:\r\n]+):\s*)?(fatal error:\s*.+)$/i);
    if (fatalMatch) {
      const rawPrefix = fatalMatch[1]?.trim() ?? '';
      const prefixBase = rawPrefix ? pathBasename(rawPrefix) : '';
      const fatalBody = fatalMatch[2]!.trim();
      const display = prefixBase ? `${prefixBase}: ${fatalBody}` : fatalBody;
      pushUnique(`fatal|${normalizePathKey(rawPrefix)}|${fatalBody}`, display);
    }
  }

  return found;
}

function summarizeCompileFailure(
  combined: string,
  diagnostics: readonly CompilerDiagnostic[],
): string | null {
  if (diagnostics.length > 0) {
    // Preserve original appearance order so the earliest root-cause diagnostic is always shown first.
    const primary = diagnostics[0]!.text;
    if (diagnostics.length > 1) {
      return translate('shell.toast.summary.compileMultiple', {
        diagnostic: primary,
        count: diagnostics.length,
      });
    }
    return translate('shell.toast.summary.compileSingle', { diagnostic: primary });
  }

  // Fallback when command=[...] failed without standard compiler diagnostics
  const cmdMatch = combined.match(/\bcommand=\["([^"]+)"/);
  if (cmdMatch?.[1]) {
    const tool = pathBasename(cmdMatch[1]);
    const exitMatch = combined.match(/\bexit_code=(?:Some\()?(-?\d+)\)?/);
    if (exitMatch?.[1]) {
      return translate('shell.toast.summary.commandFailed', {
        tool,
        code: exitMatch[1],
      });
    }
    return translate('shell.toast.summary.commandFailedNoCode', { tool });
  }

  return null;
}

function extractOpenUriTargetPath(combined: string, explicitPath?: string): string | undefined {
  if (explicitPath && explicitPath.trim()) {
    return explicitPath.trim();
  }
  // Preserve Windows drive letters (`C:\...` / `C:/...`) while stopping at Chinese `：` or ASCII `: ` separator.
  const zhMatch = combined.match(
    /无法在文件管理器中打开\s+((?:[A-Za-z]:[\\/])?[^\r\n：]+?)(?=：|:\s|$)/,
  );
  if (zhMatch?.[1]?.trim()) {
    return zhMatch[1].trim();
  }
  const enMatch = combined.match(/Could not open\s+([^\r\n]+?)\s+in the file manager(?:[：:]|$)/i);
  if (enMatch?.[1]?.trim()) {
    return enMatch[1].trim();
  }
  return undefined;
}

function summarizeOpenUriFailure(
  combined: string,
  explicitPath?: string,
): {
  headline: string;
  copyPath?: string;
} {
  const targetPath = extractOpenUriTargetPath(combined, explicitPath);
  const cancelled = PORTAL_OPEN_DIR_CANCELLED_RE.test(combined);
  if (targetPath) {
    return {
      headline: translate(
        cancelled
          ? 'shell.toast.summary.openUriCancelledWithPath'
          : 'shell.toast.summary.openUriWithPath',
        {
          path: compactDisplayPath(targetPath),
        },
      ),
      copyPath: targetPath,
    };
  }
  return {
    headline: translate(
      cancelled
        ? 'shell.toast.summary.openUriCancelledGeneric'
        : 'shell.toast.summary.openUriGeneric',
    ),
  };
}

/**
 * Universally scrubs 64-character SHA-256 internal IDs and `entry-range:` tokens from any
 * visible headline while keeping short hexadecimal identifiers (e.g. CAN ID `0x1234`) intact.
 */
function scrubInternalHashes(text: string): { text: string; scrubbed: boolean } {
  if (
    !SHA256_TEST_RE.test(text) &&
    !/\bentry-range:\d+:\d+\b/.test(text) &&
    !/\b(?:source_id|object_id|field_id|sha256)\s*[=:]/i.test(text)
  ) {
    return { text, scrubbed: false };
  }
  let out = text;
  out = out.replace(/\[(?:\s*"(?:0x)?[0-9a-fA-F]{64}"\s*,?)+\s*\]/g, '');
  out = out.replace(
    /\(\s*(?:(?:source_id|object_id|field_id|sha256)\s*[=:]\s*(?:0x)?[0-9a-fA-F]{64}[\s,;]*)+\)/gi,
    '',
  );
  out = out.replace(
    /\b(?:source_id|object_id|field_id|sha256)\s*[=:]\s*(?:0x)?[0-9a-fA-F]{64}\b/gi,
    '',
  );
  out = out.replace(SHA256_RE, '');
  out = out.replace(/\bentry-range:\d+:\d+\b/g, '');
  out = out
    .replace(/\b(?:source_id|object_id|field_id|sha256)\s*[=:]\s*(?=[，。,.;；)\s]|$)/gi, '')
    .replace(/[，,]\s*(?=[，。,.;；)]|$)/g, '')
    .replace(/\s+\)/g, ')')
    .replace(/\(\s+/g, '(')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return { text: out, scrubbed: out !== text };
}

function stripRawInternalNoise(text: string): { cleaned: string; changed: boolean } {
  let out = text;
  // Remove full serialized configuration_diagnostic_context sentences (note rule_id & file contain dots).
  out = out.replace(/诊断\s+[A-Z0-9_]+[：:]\s*规则\s+[^\n。]*?字段\s+[^\n。]*[。]?/g, '');
  out = out.replace(
    /Diagnostic\s+[A-Z0-9_]+:\s*rule\s+[^\n]*?\bfield\s+[^\s.,;\n]+(?:\.(?=\s|$)|\s|$)/gi,
    '',
  );
  // Fallback for truncated/partial diagnostic context headers up to sentence end or newline.
  out = out.replace(/诊断\s+[A-Z0-9_]+[：:]\s*规则\s+[^\n。]+(?:。|$)/g, '');
  out = out.replace(/Diagnostic\s+[A-Z0-9_]+:\s*rule\s+[^\n]+?(?:\.(?=\s|$)|$)/gim, '');
  // Remove serialized validation_witness_context sentences.
  out = out.replace(/校验依据\s+[^\n。]*?涉及[：:]\s*\[[^\]]*\][。]?/g, '');
  out = out.replace(/Validation evidence\s+[^\n]*?involves:\s*\[[^\]]*\](?:\.(?=\s|$))?/gi, '');

  out = scrubInternalHashes(out).text;
  out = out.replace(UPPER_CODE_PREFIX_RE, '');
  out = out
    .replace(/^[，。,.;；:\s]+/, '')
    .replace(/[，,]\s*(?=[，。,.;；]|$)/g, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { cleaned: out, changed: out !== text.trim() };
}

function finalizeSummary({
  full,
  rawHeadline,
  preservedDetail,
  explicitDetail,
  kind,
  isProcessOutput = false,
  copyPath,
  forceSeparateDetail = false,
}: {
  full: string;
  rawHeadline: string;
  preservedDetail: string;
  explicitDetail: string | undefined;
  kind: NoticeSummaryKind;
  isProcessOutput?: boolean;
  copyPath?: string;
  forceSeparateDetail?: boolean;
}): FormattedNoticeContent {
  const scrubbed = scrubInternalHashes(rawHeadline);
  const headline = scrubbed.text || rawHeadline.trim() || translate('shell.toast.titleError');
  const detail =
    forceSeparateDetail || scrubbed.scrubbed
      ? preservedDetail
      : explicitDetail === undefined
        ? headline === full
          ? ''
          : full
        : explicitDetail;
  const hasSeparateDetail = Boolean(detail && detail !== headline);
  const isLongHeadline = headline.length > 140;
  const copyPayload = detail || full;
  return {
    full,
    headline,
    detail,
    hasSeparateDetail,
    isLongHeadline,
    isProcessOutput,
    copyPayload,
    ...(copyPath ? { copyPath } : {}),
    kind: scrubbed.scrubbed && kind === 'plain' ? 'sanitized' : kind,
  };
}

/**
 * Produces a compact, human-readable notice headline while preserving the complete
 * unmodified error payload for the collapsible details drawer and clipboard copy.
 */
export function summarizeNoticeContent(
  rawText: string,
  rawDetail?: string,
  options?: {
    language?: Language;
    copyPath?: string;
    operation?: NoticeOperation;
    errorKey?: string;
    persistent?: boolean;
  },
): FormattedNoticeContent {
  void options?.language;
  const full = rawText;
  const rawCombined = rawDetail && rawDetail !== rawText ? `${rawText}\n${rawDetail}` : rawText;
  const preservedDetail = rawDetail && rawDetail.trim() ? rawDetail : full;
  const explicitCopyPath = options?.copyPath?.trim() || undefined;
  const errorKey = options?.errorKey;

  // 1. Desktop path validation rejections (`path_not_found`, `unsafe_path`, `path_required`)
  //    must preserve their own accurate reason and NEVER be rewritten as file-manager launch failures.
  const isDesktopValidationRejection =
    (errorKey !== undefined && DESKTOP_VALIDATION_KEYS.has(errorKey)) ||
    DESKTOP_VALIDATION_TEXT_RE.test(rawCombined);

  // Parse compiler diagnostics once so precedence & summary share the same single pass.
  const compilerDiagnostics = extractCompilerDiagnostics(rawCombined);
  const looksLikeBuildOrCompile =
    COMPILE_COMMAND_MARKER_RE.test(rawCombined) || compilerDiagnostics.length > 0;
  const isProcessOutput =
    looksLikeBuildOrCompile ||
    options?.operation === 'compile' ||
    PROCESS_STREAM_OUTPUT_RE.test(rawCombined);

  if (isDesktopValidationRejection) {
    return finalizeSummary({
      full,
      rawHeadline: full.replace(UPPER_CODE_PREFIX_RE, ''),
      preservedDetail,
      explicitDetail: rawDetail,
      kind: 'plain',
      isProcessOutput: false,
      copyPath: explicitCopyPath,
    });
  }

  // 2. Linux OpenURI / system file-manager launch failure (BUG-19②).
  //    Strictly scoped to file-manager launch context; unrelated D-Bus IPC errors or
  //    build logs mentioning D-Bus never hijack this branch, and `copyPath` alone does not trigger it.
  const isExplicitOpenLaunchFailure =
    errorKey === 'backend.desktop.open_file_manager_failed' ||
    options?.operation === 'open-file-manager';
  const isTextOpenLaunchFailure =
    !looksLikeBuildOrCompile && STRICT_OPEN_URI_MARKER_RE.test(rawCombined);

  if (isExplicitOpenLaunchFailure || isTextOpenLaunchFailure) {
    const { headline, copyPath } = summarizeOpenUriFailure(rawCombined, explicitCopyPath);
    return finalizeSummary({
      full,
      rawHeadline: headline,
      preservedDetail,
      explicitDetail: rawDetail,
      kind: 'open-uri',
      isProcessOutput: false,
      copyPath,
      forceSeparateDetail: true,
    });
  }

  // 3. Persistent save permission / read-only filesystem failure (#1282 + Wave B10 polish).
  //    Strictly require explicit save operation/persistent save slot or non-build save copy so
  //    build failures on files containing "Save" (e.g. `SaveConfig.c: Permission denied`) stay
  //    classified as compiler diagnostics instead of save-permission errors.
  const isExplicitSaveContext = options?.operation === 'save' || options?.persistent === true;
  const isHistoricalSaveContext =
    !looksLikeBuildOrCompile &&
    options?.operation !== 'compile' &&
    options?.operation !== 'validation' &&
    options?.operation !== 'open-file-manager' &&
    HISTORICAL_SAVE_CONTEXT_RE.test(rawText);
  if ((isExplicitSaveContext || isHistoricalSaveContext) && SAVE_PERMISSION_RE.test(rawCombined)) {
    const saveHeadline = SAVE_READONLY_FS_RE.test(rawCombined)
      ? translate('shell.toast.summary.saveReadOnlyFs')
      : translate('shell.toast.summary.savePermissionDenied');
    return finalizeSummary({
      full,
      rawHeadline: saveHeadline,
      preservedDetail,
      explicitDetail: rawDetail,
      kind: 'save-permission',
      isProcessOutput: false,
      copyPath: explicitCopyPath,
      forceSeparateDetail: true,
    });
  }

  // 4. Bit overlap / structured signal-conflict validation errors (BUG-07).
  if (BIT_OVERLAP_MARKER_RE.test(rawCombined)) {
    const alreadyCleanSummary =
      /^(?:信号位重叠[：:]|Bit overlap:)/.test(rawText.trim()) &&
      !SHA256_TEST_RE.test(rawText) &&
      !/诊断\s+[A-Z0-9_]+[：:]\s*规则|Diagnostic\s+[A-Z0-9_]+:\s*rule|校验依据|Validation evidence/i.test(
        rawText,
      );
    const headline = alreadyCleanSummary ? rawText.trim() : summarizeBitOverlapText(rawCombined);
    return finalizeSummary({
      full,
      rawHeadline: headline,
      preservedDetail,
      explicitDetail: rawDetail,
      kind: 'bit-overlap',
      isProcessOutput: false,
      copyPath: explicitCopyPath,
      forceSeparateDetail: true,
    });
  }

  // 5. Build / compile syntax errors with command=[...] or Ninja/GCC/Clang/MSVC/linker output (BUG-07).
  if (looksLikeBuildOrCompile) {
    const compileHeadline = summarizeCompileFailure(rawCombined, compilerDiagnostics);
    if (compileHeadline) {
      return finalizeSummary({
        full,
        rawHeadline: compileHeadline,
        preservedDetail,
        explicitDetail: rawDetail,
        kind: 'compile',
        isProcessOutput: true,
        copyPath: explicitCopyPath,
        forceSeparateDetail: true,
      });
    }
  }

  // 6. Generic sanitization guard: never leak 64-char SHA-256 hashes or raw diagnostic dumps.
  const hasInternalDump =
    SHA256_TEST_RE.test(rawText) ||
    /validation_witness_context|校验依据 .+ 涉及|Validation evidence .+ involves/i.test(rawText) ||
    /诊断\s+[A-Z0-9_]+[：:]\s*规则|Diagnostic\s+[A-Z0-9_]+:\s*rule/i.test(rawText);

  if (hasInternalDump) {
    const { cleaned } = stripRawInternalNoise(rawText);
    const headline = cleaned || translate('shell.toast.titleError');
    return finalizeSummary({
      full,
      rawHeadline: headline,
      preservedDetail,
      explicitDetail: rawDetail,
      kind: 'sanitized',
      isProcessOutput,
      copyPath: explicitCopyPath,
      forceSeparateDetail: true,
    });
  }

  // 7. Standard plain message: strip leading UPPER_SNAKE_CODE: prefix, preserve short messages untouched.
  return finalizeSummary({
    full,
    rawHeadline: full.replace(UPPER_CODE_PREFIX_RE, ''),
    preservedDetail,
    explicitDetail: rawDetail,
    kind: 'plain',
    isProcessOutput,
    copyPath: explicitCopyPath,
  });
}
