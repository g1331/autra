import { isMessage, message, translate, type Language, type Text } from '../i18n';
import { displayPath } from '../pathDisplay';
import type { ProjectProjection } from '../ipc/types';

export type NoticeSummaryKind = 'bit-overlap' | 'compile' | 'open-uri' | 'sanitized' | 'plain';

export type FormattedNoticeContent = {
  full: string;
  headline: string;
  detail: string;
  hasSeparateDetail: boolean;
  isLongHeadline: boolean;
  copyPayload: string;
  copyPath?: string;
  kind: NoticeSummaryKind;
};

const SHA256_RE = /\b[0-9a-fA-F]{64}\b/g;
const SHA256_TEST_RE = /\b[0-9a-fA-F]{64}\b/;
const UPPER_CODE_PREFIX_RE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+[:：]\s*/g;

const BIT_OVERLAP_MARKER_RE =
  /\b(?:CAN_SIGNAL_OVERLAP|BIT_OVERLAP|signal_bit_overlap|signal_overlap)\b|信号发生重叠|位布局重叠|信号位重叠|Signals in one ComIPdu overlap|overlaps signal/i;

const OPEN_URI_MARKER_RE =
  /org\.freedesktop\.portal\.OpenURI|org\.freedesktop\.FileManager1|org\.freedesktop\.DBus\.Error|open_in_file_manager|open_file_manager_failed|无法在文件管理器中打开|打开文件管理器失败|Could not open .+ in the file manager|Opening file manager failed|parent directory fallback failed/i;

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
  return /^[0-9a-fA-F]{32,64}$/.test(value.trim());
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
  const coreMatch = source.match(/\b\d+:\d+:\d+:\d+:(?:true|false):(?:true|false):\[([0-9,\s]+)\]/);
  if (coreMatch?.[1]) {
    const nums = coreMatch[1]
      .split(',')
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n));
    const formatted = formatBitRanges(nums);
    if (formatted) return formatted;
  }

  const arrayMatch = source.match(/\bbits?\s*[=:]?\s*\[([0-9,\s]+)\]/i);
  if (arrayMatch?.[1]) {
    const nums = arrayMatch[1]
      .split(',')
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n));
    const formatted = formatBitRanges(nums);
    if (formatted) return formatted;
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

/**
 * Resolves a structured `CAN_SIGNAL_OVERLAP` backend error AST against the active
 * projection so SHA-256 internal object IDs in `validation_witness_context` map back
 * to readable frame/PDU and signal shortNames.
 */
export function summarizeBitOverlapFromAst(
  error: unknown,
  projection: ProjectProjection | null | undefined,
): Text | null {
  let isBitOverlap = false;
  let frameName: string | null = null;
  const signalNames: string[] = [];
  let bits: string | null = null;

  const objectById = new Map<string, ProjectProjection['objects'][number]>();
  for (const obj of projection?.objects ?? []) {
    objectById.set(obj.objectId, obj);
  }

  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node === 'string') {
      if (!bits) bits = parseCounterexampleBits(node);
      if (BIT_OVERLAP_MARKER_RE.test(node)) isBitOverlap = true;
      return;
    }
    if (!isMessage(node)) return;

    if (node.key === 'backend.definitions.validation.signal_overlap') {
      isBitOverlap = true;
    }
    if (node.key === 'backend.dbc.finding.signal_bit_overlap') {
      isBitOverlap = true;
      frameName ??= cleanObjectName(String(node.params.message ?? ''));
      const sigA = cleanObjectName(String(node.params.signal ?? ''));
      const sigB = cleanObjectName(String(node.params.other ?? ''));
      if (sigA) signalNames.push(sigA);
      if (sigB) signalNames.push(sigB);
    }
    if (node.key === 'backend.arxml.changes.configuration_diagnostic_context') {
      const code = String(node.params.code ?? '');
      const ruleId = String(node.params.rule_id ?? '');
      if (/CAN_SIGNAL_OVERLAP|BIT_OVERLAP/i.test(code) || /CAN_SIGNAL_OVERLAP/i.test(ruleId)) {
        isBitOverlap = true;
      }
      const pathName = cleanObjectName(String(node.params.path ?? ''));
      if (pathName) frameName ??= pathName;
      const objId = String(node.params.object_id ?? '');
      const resolvedObj = objId ? objectById.get(objId) : undefined;
      if (resolvedObj) {
        frameName ??= cleanObjectName(resolvedObj.shortName || resolvedObj.path);
      }
    }
    if (node.key === 'backend.arxml.changes.validation_witness_context') {
      const ruleId = String(node.params.rule_id ?? '');
      if (/CAN_SIGNAL_OVERLAP|BIT_OVERLAP/i.test(ruleId)) {
        isBitOverlap = true;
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
              frameName ??= name;
            } else if (
              defId.endsWith('/ComSignal') ||
              defId.endsWith('/ComGroupSignal') ||
              defId.endsWith('/ISignal')
            ) {
              signalNames.push(name);
            }
          } else if (subject.startsWith('created-path:')) {
            const name = cleanObjectName(subject.slice('created-path:'.length));
            if (name) signalNames.push(name);
          }
        }
      }
    }
  };

  visit(error);
  if (!isBitOverlap) return null;
  return buildBitOverlapMessage(frameName, signalNames, bits);
}

function summarizeBitOverlapText(combined: string): string {
  let frame: string | null = null;
  const signals: string[] = [];

  // Bilingual DBC / message overlap patterns
  const zhDbc = combined.match(
    /报文\s+([^\s，。,：:]+)\s*中信号\s+([^\s，。,与]+)\s*与信号\s+([^\s，。,存发在]+)/,
  );
  if (zhDbc) {
    frame = cleanObjectName(zhDbc[1]);
    const a = cleanObjectName(zhDbc[2]);
    const b = cleanObjectName(zhDbc[3]);
    if (a) signals.push(a);
    if (b) signals.push(b);
  }
  const enDbc = combined.match(
    /Signal\s+([^\s,.;]+)\s+overlaps\s+signal\s+([^\s,.;]+)\s+in\s+message\s+([^\s,.;]+)/i,
  );
  if (enDbc) {
    const a = cleanObjectName(enDbc[1]);
    const b = cleanObjectName(enDbc[2]);
    if (a) signals.push(a);
    if (b) signals.push(b);
    frame ??= cleanObjectName(enDbc[3]);
  }

  // Diagnostic context path/frame/object extraction
  const pathPatterns = [
    /(?:路径|path)\s*[=:]?\s*(\/[^\s，。,;"]+)/i,
    /\b(?:frame|pdu|message|ComIPdu)\s*[=:]\s*([^\s，。,;"]+)/i,
  ];
  for (const pattern of pathPatterns) {
    if (frame) break;
    const match = combined.match(pattern);
    if (match?.[1]) {
      frame = cleanObjectName(match[1]);
    }
  }

  // Explicit signal list key-value pairs (e.g. signals=[SigA, SigB] or signal=SigA other=SigB)
  const sigListMatch = combined.match(/\bsignals?\s*[=:]\s*\[([^\]]+)\]/i);
  if (sigListMatch?.[1]) {
    for (const token of sigListMatch[1].split(/[,\s/]+/)) {
      const cleaned = cleanObjectName(token);
      if (cleaned && cleaned !== frame) signals.push(cleaned);
    }
  } else {
    for (const m of combined.matchAll(
      /\b(?:signal|other_signal|other)\s*[=:]\s*([^\s，。,;"]+)/gi,
    )) {
      const cleaned = cleanObjectName(m[1]);
      if (cleaned && cleaned !== frame) signals.push(cleaned);
    }
  }

  // Non-hash created-path subjects in witness arrays
  for (const m of combined.matchAll(/created-path:([^\s",\]}]+)/g)) {
    const cleaned = cleanObjectName(m[1]);
    if (cleaned && cleaned !== frame) signals.push(cleaned);
  }

  const bits = parseCounterexampleBits(combined);
  const msg = buildBitOverlapMessage(frame, signals, bits);
  return isMessage(msg) ? translate(msg.key, msg.params) : String(msg);
}

type CompilerDiagnostic = {
  priority: number;
  text: string;
};

function isCompilerInvocationLine(line: string): boolean {
  return (
    /(?:^|\s)(?:\/[^\s]*\/)?(?:gcc|g\+\+|clang|clang\+\+|cc|ccache|cl\.exe)(?:\s|$)/i.test(line) &&
    /\s-[cIoDWfO]/.test(line)
  );
}

function extractCompilerDiagnostics(source: string): CompilerDiagnostic[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const found: CompilerDiagnostic[] = [];
  const seen = new Set<string>();

  const pushUnique = (priority: number, text: string) => {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    found.push({ priority, text: normalized });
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

    // Priority 1: GCC / Clang `file:line(:col)?: (fatal )?error: reason`
    const gccMatch = line.match(
      /^((?:[A-Za-z]:)?[^\r\n:]+?):(\d+)(?::(\d+))?:\s*(fatal error|error):\s*(.+)$/i,
    );
    if (gccMatch) {
      const rawFile = gccMatch[1]!.trim();
      const base = pathBasename(rawFile);
      if (base && !COMPILER_TOOL_NAMES.has(base.toLowerCase())) {
        const lineNo = gccMatch[2]!;
        const colNo = gccMatch[3];
        const kind = gccMatch[4]!.toLowerCase();
        const reason = gccMatch[5]!.trim();
        const loc = colNo ? `${base}:${lineNo}:${colNo}` : `${base}:${lineNo}`;
        pushUnique(1, `${loc}: ${kind}: ${reason}`);
        continue;
      }
    }

    // Priority 2: MSVC `file(line[,col]): (fatal )?error Cxxxx: reason`
    const msvcMatch = line.match(
      /^((?:[A-Za-z]:)?[^\r\n(]+?)\((\d+)(?:,(\d+))?\)\s*:\s*(fatal error|error)\s+([A-Z]+\d+)\s*:\s*(.+)$/i,
    );
    if (msvcMatch) {
      const base = pathBasename(msvcMatch[1]!);
      const lineNo = msvcMatch[2]!;
      const colNo = msvcMatch[3];
      const kind = msvcMatch[4]!.toLowerCase();
      const code = msvcMatch[5]!.toUpperCase();
      const reason = msvcMatch[6]!.trim();
      const loc = colNo ? `${base}(${lineNo},${colNo})` : `${base}(${lineNo})`;
      pushUnique(2, `${loc}: ${kind} ${code}: ${reason}`);
      continue;
    }

    // Priority 3: Linker undefined reference / unresolved external symbol
    const ldUndefMatch = line.match(
      /^(?:[^\r\n:]+:\s+)?(?:((?:[A-Za-z]:)?[^\r\n:]+?):(\d+):\s*)?(undefined reference to\s+.+|unresolved external symbol\s+.+|undefined symbol:\s*.+|(?:fatal )?error\s+LNK\d+:\s*.+)$/i,
    );
    if (ldUndefMatch) {
      const base = ldUndefMatch[1] ? pathBasename(ldUndefMatch[1]) : '';
      const lineNo = ldUndefMatch[2];
      const reason = ldUndefMatch[3]!.trim();
      const prefix = base && lineNo ? `${base}:${lineNo}: ` : '';
      pushUnique(3, `${prefix}${reason}`);
      continue;
    }

    // Priority 4: CMake Error or standalone fatal error
    const cmakeMatch = line.match(/^CMake Error(?:\s+at\s+([^:]+:\d+)[^:]*)?:\s*(.*)$/i);
    if (cmakeMatch) {
      const loc = cmakeMatch[1] ? pathBasename(cmakeMatch[1]) : '';
      let reason = (cmakeMatch[2] ?? '').trim();
      if (!reason && i + 1 < lines.length) {
        reason = (lines[i + 1] ?? '').trim();
      }
      pushUnique(
        4,
        loc
          ? `CMake (${loc}): ${reason || 'configuration failed'}`
          : `CMake: ${reason || 'configuration failed'}`,
      );
      continue;
    }

    const fatalMatch = line.match(/^(?:.+?:\s*)?(fatal error:\s*.+)$/i);
    if (fatalMatch) {
      pushUnique(4, fatalMatch[1]!.trim());
    }
  }

  return found;
}

function summarizeCompileFailure(combined: string): string | null {
  const diagnostics = extractCompilerDiagnostics(combined);
  if (diagnostics.length > 0) {
    diagnostics.sort((a, b) => a.priority - b.priority);
    const primary = diagnostics[0]!.text;
    const primaryCount = diagnostics.filter((d) => d.priority <= 3).length || diagnostics.length;
    if (primaryCount > 1) {
      return translate('shell.toast.summary.compileMultiple', {
        diagnostic: primary,
        count: primaryCount,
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
  const zhMatch = combined.match(/无法在文件管理器中打开\s+([^\r\n：:]+?)(?:[：:]|$)/);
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
  if (targetPath) {
    return {
      headline: translate('shell.toast.summary.openUriWithPath', {
        path: compactDisplayPath(targetPath),
      }),
      copyPath: targetPath,
    };
  }
  return {
    headline: translate('shell.toast.summary.openUriGeneric'),
  };
}

function stripRawInternalNoise(text: string): { cleaned: string; changed: boolean } {
  let out = text;
  // Remove serialized configuration/witness context sentences carrying hashes & raw KV dumps
  out = out.replace(/诊断\s+[A-Z0-9_]+[：:]规则\s+[^。\n]*?[。]?/g, '');
  out = out.replace(/Diagnostic\s+[A-Z0-9_]+:\s*rule\s+[^.\n]*?\.?/gi, '');
  out = out.replace(/校验依据\s+[^。\n]*?涉及[：:]\s*\[[^\]]*\][。]?/g, '');
  out = out.replace(/Validation evidence\s+[^.\n]*?involves:\s*\[[^\]]*\]\.?/gi, '');
  // Strip any remaining 64-char SHA-256 hashes, quoted hash arrays, and entry-range tokens
  out = out.replace(/\[(?:\s*"[0-9a-fA-F]{64}"\s*,?)+\s*\]/g, '');
  out = out.replace(SHA256_RE, '');
  out = out.replace(/\bentry-range:\d+:\d+\b/g, '');
  out = out.replace(/\b(?:source_id|object_id|field_id|sha256)\s*[=:]\s*[^\s，。,;)]*/gi, '');
  out = out.replace(UPPER_CODE_PREFIX_RE, '');
  // Normalize whitespace & orphan punctuation left after stripping
  out = out
    .replace(/[，,]\s*(?=[，。,.;；]|$)/g, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { cleaned: out, changed: out !== text.trim() };
}

/**
 * Produces a compact, human-readable toast headline while preserving the complete
 * unmodified error payload for the collapsible details drawer and clipboard copy.
 */
export function summarizeNoticeContent(
  rawText: string,
  rawDetail?: string,
  options?: { language?: Language; copyPath?: string },
): FormattedNoticeContent {
  void options?.language;
  const full = rawText;
  const rawCombined = rawDetail && rawDetail !== rawText ? `${rawText}\n${rawDetail}` : rawText;
  const preservedDetail = rawDetail && rawDetail.trim() ? rawDetail : full;

  // 1. OpenURI / System file manager failure (BUG-19②)
  if (options?.copyPath || OPEN_URI_MARKER_RE.test(rawCombined)) {
    const { headline, copyPath } = summarizeOpenUriFailure(rawCombined, options?.copyPath);
    return {
      full,
      headline,
      detail: preservedDetail,
      hasSeparateDetail: Boolean(preservedDetail && preservedDetail !== headline),
      isLongHeadline: headline.length > 140,
      copyPayload: preservedDetail,
      ...(copyPath ? { copyPath } : {}),
      kind: 'open-uri',
    };
  }

  // 2. Bit overlap / structured signal-conflict validation errors (BUG-07)
  if (BIT_OVERLAP_MARKER_RE.test(rawCombined)) {
    const alreadyCleanSummary =
      /^(?:信号位重叠[：:]|Bit overlap:)/.test(rawText.trim()) &&
      !SHA256_TEST_RE.test(rawText) &&
      !/诊断\s+[A-Z0-9_]+[：:]规则|Diagnostic\s+[A-Z0-9_]+:\s*rule|校验依据|Validation evidence/i.test(
        rawText,
      );
    const headline = alreadyCleanSummary ? rawText.trim() : summarizeBitOverlapText(rawCombined);
    return {
      full,
      headline,
      detail: preservedDetail,
      hasSeparateDetail: Boolean(preservedDetail && preservedDetail !== headline),
      isLongHeadline: headline.length > 140,
      copyPayload: preservedDetail,
      kind: 'bit-overlap',
    };
  }

  // 3. Build / compile syntax errors with command=[...] or Ninja/GCC/Clang/MSVC output (BUG-07)
  const looksLikeBuildOrCompile =
    COMPILE_COMMAND_MARKER_RE.test(rawCombined) ||
    extractCompilerDiagnostics(rawCombined).length > 0;
  if (looksLikeBuildOrCompile) {
    const compileHeadline = summarizeCompileFailure(rawCombined);
    if (compileHeadline) {
      return {
        full,
        headline: compileHeadline,
        detail: preservedDetail,
        hasSeparateDetail: Boolean(preservedDetail && preservedDetail !== compileHeadline),
        isLongHeadline: compileHeadline.length > 140,
        copyPayload: preservedDetail,
        kind: 'compile',
      };
    }
  }

  // 4. Generic sanitization guard: never leak 64-char SHA-256 hashes or raw diagnostic dumps
  const hasInternalDump =
    SHA256_TEST_RE.test(rawText) ||
    /validation_witness_context|校验依据 .+ 涉及|Validation evidence .+ involves/i.test(rawText) ||
    /诊断\s+[A-Z0-9_]+[：:]规则|Diagnostic\s+[A-Z0-9_]+:\s*rule/i.test(rawText);

  if (hasInternalDump) {
    const { cleaned } = stripRawInternalNoise(rawText);
    const headline = cleaned || translate('shell.toast.titleError');
    return {
      full,
      headline,
      detail: preservedDetail,
      hasSeparateDetail: Boolean(preservedDetail && preservedDetail !== headline),
      isLongHeadline: headline.length > 140,
      copyPayload: preservedDetail,
      kind: 'sanitized',
    };
  }

  // 5. Standard plain message: strip leading UPPER_SNAKE_CODE: prefix, preserve short messages untouched
  const headline = full.replace(UPPER_CODE_PREFIX_RE, '');
  const detail = rawDetail === undefined ? (headline === full ? '' : full) : rawDetail;
  const hasSeparateDetail = Boolean(detail && detail !== headline);
  const isLongHeadline = headline.length > 140;
  const copyPayload = detail || full;
  return {
    full,
    headline,
    detail,
    hasSeparateDetail,
    isLongHeadline,
    copyPayload,
    kind: 'plain',
  };
}
