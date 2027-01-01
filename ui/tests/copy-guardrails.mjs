import ts from 'typescript';

/**
 * Mechanical UI Copy Guardrails (#1171):
 *   Layer 1 — Forbidden internal governance / license / repo / milestone / implementation jargon.
 *   Layer 2 — Standing explanatory copy length (<= 28 zh-CN / <= 110 en code points) & single-sentence gate,
 *             plus exhaustive classification of all standing-slot frontend keys.
 */

export const VALID_COPY_ROLES = [
  'standing',
  'detail',
  'help-detail',
  'diagnostic',
  'data',
  'risk-confirmation',
  'tooltip',
  'label',
];

export const STANDING_COPY_LIMITS = {
  'zh-CN': 28,
  en: 110,
};

/**
 * Matches forbidden internal engineering, license, repo-governance, and milestone copy.
 * Deliberately avoids matching bare `M\d+ hardware` (so `Cortex-M4 hardware` passes)
 * and ignores file-system path tokens when checking `seam`.
 */
export const INTERNAL_COPY_RE =
  /Apache[- \u2010-\u2015]?2(?:\.0)?|Apache\s+License\s+2\.0|\bSPDX\b|工程仓(?:库)?|代码仓(?:库)?|协议栈核|闭源商业|主机胶水|零反向依赖|诚实验证边界|实物板卡取证|后续规划|主干更新|目录所有权|占位编辑表单|接缝|\bseams?\b|\bin-tree\b|\bmonorepo\b|\bclean[- ]room\b|\b(?:closed[- ]source|proprietary)\s+(?:vendor\s+)?SDKs?\b|M5\s*(?:实物板卡|里程碑)|后续实板里程碑|\bM5\s+hardware\s+(?:verification|milestone)\b|单源(?:维护|生成|事实)|防漂移|编译冒烟|\bcompile\s+smoke(?:\s+test)?\b|受控目标|\bcontrolled\s+target\b|单测支架|\bunit\s+test\s+scaffold\b|\b(?:application|app)\s+scaffold\b|\b(?:wave|epic)\s*#?\d+\b/giu;

/**
 * Masks file-system paths — Windows (`C:\foo\seam\bar.h`), POSIX absolute (`/foo/bar-seam/baz`),
 * and relative paths (`./seam/Can.h`, `../seam/Can.h`, `mcal/seam/Can.h`) —
 * so legitimate paths containing `seam` do not trigger false positives.
 */
const FILE_PATH_RE =
  /(?:[A-Za-z]:\\(?:[^\s"'`<>|]+\\)*[^\s"'`<>|]+|(?:^|[\s(["'`])(?:\.\.?\/[A-Za-z0-9_./-]+|\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+|[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\/[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}\b))/gu;

/**
 * User-visible JSX attributes whose hardcoded string/expression values are audited for internal copy.
 */
const VISIBLE_JSX_ATTRS = new Set([
  'title',
  'aria-label',
  'placeholder',
  'alt',
  'label',
  'content',
]);

/**
 * Extracts hardcoded static string fragments from a JSX expression without descending into
 * function/arrow bodies or call arguments (e.g. `console.error('seam')`, `t('key')`).
 */
function extractStaticStringsFromJsxExpr(expr) {
  if (!expr) return [];
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return [expr.text];
  }
  if (ts.isTemplateExpression(expr)) {
    let combined = expr.head.text;
    for (const span of expr.templateSpans) {
      const inner = extractStaticStringsFromJsxExpr(span.expression);
      combined += inner.length === 1 ? inner[0] : ' ';
      combined += span.literal.text;
    }
    return [combined];
  }
  if (
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr) ||
    ts.isNonNullExpression(expr)
  ) {
    return extractStaticStringsFromJsxExpr(expr.expression);
  }
  if (ts.isConditionalExpression(expr)) {
    return [
      ...extractStaticStringsFromJsxExpr(expr.whenTrue),
      ...extractStaticStringsFromJsxExpr(expr.whenFalse),
    ];
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op === ts.SyntaxKind.PlusToken) {
      const left = extractStaticStringsFromJsxExpr(expr.left);
      const right = extractStaticStringsFromJsxExpr(expr.right);
      if (left.length === 1 && right.length === 1) {
        return [`${left[0]}${right[0]}`];
      }
      return [...left, ...right];
    }
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return extractStaticStringsFromJsxExpr(expr.right);
    }
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return [
        ...extractStaticStringsFromJsxExpr(expr.left),
        ...extractStaticStringsFromJsxExpr(expr.right),
      ];
    }
  }
  return [];
}

/**
 * Parses a TSX source file with the TypeScript compiler AST and inspects `JsxText`,
 * static-string `JsxExpression` children (e.g. `<p>{'主机胶水'}</p>`), and visible
 * `JsxAttribute` values (`title`, `aria-label`, `placeholder`, `alt`, `label`, `content` —
 * single/double quotes and braced expressions). Ignores comments, imports, CSS classes,
 * `data-testid`, file paths, and executable code like arrow-function `console.error('seam')`.
 */
export function findHardcodedInternalCopyInTsx(source, fileName = 'component.tsx') {
  const sourceFile = ts.createSourceFile(
    fileName,
    String(source ?? ''),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const violations = [];

  const checkText = (context, value) => {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return;
    const hits = findInternalCopyViolations(trimmed);
    if (hits.length > 0) {
      violations.push({ context, hits, snippet: trimmed.slice(0, 80) });
    }
  };

  const visit = (node) => {
    if (ts.isJsxText(node)) {
      checkText('jsx-text', node.text);
      return;
    }

    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      node.parent &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      for (const fragment of extractStaticStringsFromJsxExpr(node.expression)) {
        checkText('jsx-expr', fragment);
      }
    }

    if (ts.isJsxAttribute(node) && node.initializer) {
      const attrName = ts.isIdentifier(node.name) ? node.name.text : node.name.getText(sourceFile);
      if (VISIBLE_JSX_ATTRS.has(attrName)) {
        if (ts.isStringLiteral(node.initializer)) {
          checkText(`attr:${attrName}`, node.initializer.text);
        } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          for (const fragment of extractStaticStringsFromJsxExpr(node.initializer.expression)) {
            checkText(`attr:${attrName}`, fragment);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

/**
 * Explicit per-key exemptions (only for genuine legal/verification-only keys if ever added).
 * Never exempt entire namespaces like `backend.*`.
 */
export const INTERNAL_COPY_KEY_EXEMPTIONS = new Map();

/**
 * Returns matched forbidden internal copy fragments, or an empty array when clean.
 */
export function findInternalCopyViolations(value, key = '') {
  if (key && INTERNAL_COPY_KEY_EXEMPTIONS.has(key)) return [];
  const normalized = String(value ?? '')
    .normalize('NFKC')
    .replace(/\{\{[^{}]+\}\}/gu, ' ')
    .replace(FILE_PATH_RE, ' ');
  return [...normalized.matchAll(INTERNAL_COPY_RE)].map((match) => match[0]);
}

/**
 * Normalizes a standing copy template before measuring code points and sentence count:
 * collapses interpolation placeholders to `#` and whitespace runs to a single space.
 */
export function normalizeStandingCopy(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/\{\{[^{}]+\}\}/gu, '#')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Rejects multi-sentence standing copy and semicolon-chained clauses in zh-CN and en.
 * Requires whitespace + uppercase letter after `.` so `.dbc`, `R4.4`, `v2.1` do not false-positive.
 */
export const MULTI_SENTENCE_RE = /[。！？!?]\s*\S|\.\s+[A-Z]|[;；]\s*\S/u;

/**
 * Validates a single standing copy string against length & single-sentence rules.
 */
export function validateStandingCopyText(language, value) {
  const limit = STANDING_COPY_LIMITS[language];
  if (!limit) throw new Error(`Unsupported language: ${language}`);
  const text = normalizeStandingCopy(value);
  const length = [...text].length;
  const errors = [];
  if (length === 0) {
    errors.push('standing copy must not be empty');
  }
  if (length > limit) {
    errors.push(`length ${length} exceeds ${limit} code points ("${text}")`);
  }
  if (MULTI_SENTENCE_RE.test(text)) {
    errors.push(`multiple sentences or semicolon clause detected ("${text}")`);
  }
  return errors;
}

/**
 * Explicit registry of standing explanatory UI keys subject to Layer 2 hard gates
 * (<= 28 zh-CN / <= 110 en code points, max 1 sentence).
 * Titles, labels, units, data, risk confirmations, diagnostics, and help details stay separate.
 */
export const STANDING_COPY_KEYS = [
  // Delivery
  'shell.delivery.directoryHint',
  'shell.delivery.directoryHintConfigOnly',
  'shell.delivery.customPathHint',
  'shell.delivery.modeCardHostSil',
  'shell.delivery.modeCardConfigOnly',
  'shell.delivery.modeCardExternalSdk',
  'shell.delivery.configOnlyIncludedBody',
  'shell.delivery.configOnlyExcludedBody',
  'shell.delivery.outsideProduct',
  'shell.delivery.withAppTestsHint',
  'shell.delivery.externalSdkReleaseHelp',
  'shell.delivery.externalSdkUnprobedHint',
  'shell.delivery.externalSdkBoundaryBody',

  // Settings & Toolchain Doctor
  'shell.settings.previewHelp',
  'shell.settings.noIdentity',
  'shell.settings.extensionHelp',
  'shell.settings.toolsHelp',
  'shell.settings.autoReopenHelp',
  'shell.settings.updatesHelp',
  'shell.settings.releaseHistoryHelp',
  'shell.doctor.draftNotice',
  'shell.doctor.draftPendingNotice',
  'shell.doctor.desktopOnly',

  // Welcome (Source Entry)
  'editor.source.subtitle',
  'editor.source.retained',
  'editor.source.demoDesc',
  'editor.source.initAppScaffoldHelp',
  'editor.source.entryDbcDesc',
  'editor.source.entryTemplateDesc',
  'editor.source.entryArxmlDesc',
  'editor.source.boundaryReadonly',
  'editor.dbc.precheckPassedHint',
  'editor.dbc.readyHint',

  // Architecture / Overview
  'editor.arch.flowIdle',
  'editor.arch.legend',
  'editor.arch.unconfiguredLinBody',
  'editor.arch.pickLinChannelHint',
  'editor.arch.pickModuleObjectHint',
  'editor.arch.pickInstanceHint',
  'editor.arch.unconfiguredBannerBody',
  'editor.arch.planned.CDD',

  // Communication
  'editor.comm.zeroChannelsHint',
  'editor.comm.lin.multiSchedulePrompt',
  'editor.comm.gw.singleChannelHint',
  'editor.comm.gw.comGenNoticeBody',
  'editor.comm.gw.comArxmlOnlyFooterNote',
  'editor.comm.gw.switchToComHint',
  'editor.comm.gw.selectSourceFirst',
  'editor.comm.gw.emptyFromSource',
  'editor.comm.gw.preservedOtherSignalsNote',
  'editor.comm.nm.busNmUnconfigured',
  'editor.comm.nm.osekPassiveModeNote',
  'editor.comm.nm.osekNmUnconfigured',
  'editor.comm.nm.passiveModeNote',
  'editor.comm.nm.canNmUnconfigured',
  'editor.comm.nm.canSmCddNotice',
  'editor.comm.firstTimeoutGuidance',
  'editor.comm.scaleReadonlyHint',
  'editor.comm.signalsSubtitle',
  'editor.comm.placeBitHint',
  'editor.comm.lin.readonlyNullSchedule',

  // Diagnostics
  'editor.diag.noSecurityRows',
  'editor.diag.noRoutines',
  'editor.diag.nvmDemLengthHint',

  // System & I/O
  'editor.sysio.notConfiguredHint',
  'editor.sysio.configuredNoContainers',
  'editor.sysio.desc.EcuM',
  'editor.sysio.desc.WdgM',
  'editor.sysio.desc.WdgIf',
  'editor.sysio.desc.Wdg',
  'editor.sysio.desc.Gpt',
  'editor.sysio.desc.IoHwAb',
  'editor.sysio.desc.Dio',
  'editor.sysio.desc.Adc',
  'editor.sysio.desc.Pwm',
  'editor.sysio.desc.CanTrcv',
  'editor.sysio.desc.LinTrcv',

  // Scheduling / Assembly
  'editor.sched.boundaryText',
  'editor.sched.events.directlyInvokedDetailNote',
  'editor.sched.events.directlyInvokedOptionalServerNote',
  'editor.sched.events.noCompatibleTasksHint',
  'editor.sched.events.directlyInvokedBlockedHint',
  'editor.sched.events.createTaskSummary',
  'editor.sched.events.createTaskPriorityMinHint',
  'editor.sched.events.unbindPreservesHint',
  'editor.sched.assembly.noInstancesGuide',
  'editor.sched.assembly.noConnectors',
  'editor.sched.assembly.addInstanceSharedHint',
  'editor.sched.assembly.deleteInstancePreservesType',
  'editor.sched.master.directlyInvokedDesc',
  'editor.sched.timeline.subtitle',
  'editor.sched.master.unboundDesc',
  'editor.sched.master.unknownDesc',
  'editor.sched.assembly.noInstanceConnectors',
  'editor.sched.assembly.noInterfacesHint',

  // Editing / Dialogs
  'shell.app.unsavedProjectHint',
  'shell.app.helpEmpty',
  'editor.problems.exportFormatSarifDesc',
  'editor.problems.exportFormatJsonDesc',
  'editor.problems.exportFormatHtmlDesc',
  'workflow.dbc.exportExplanation',
  'workflow.dbc.modeDeltaDisabledHint',
  'workflow.dbc.deltaSubtitle',
  'workflow.dbc.addSubtitle',
  'workflow.dbc.addEmptyPrompt',
  'workflow.dbc.addPreservedEmpty',
  'workflow.dbc.addFooterReady',
  'workflow.dbc.removeZeroChannelHint',
  'workflow.dbc.removeFooterReady',
  'workflow.dbc.removeFooterReadyZero',
  'workflow.dbc.deltaEmptyPrompt',
  'workflow.dbc.deltaNoSemanticChanges',
  'workflow.dbc.deltaFooterReady',
  'workflow.generation.configOnlyExplanation',
  'workflow.handoff.sourceHelp',
  'workflow.ldf.subtitle',
  'workflow.ldf.sourceEmptyHint',
  'editor.container.overviewHint',
  'editor.container.linked.transport-policy',
  'editor.container.linked.signal-setting',
  'editor.container.linked.can-id',
  'editor.container.linked.application-period',
  'editor.container.linked.application-com-period',
  'editor.container.linked.transport-length',
  'workflow.application.explanation',
  'workflow.generation.explanation',
  'workflow.project.previewExplanation',
  'workflow.save.explanation',

  // Workbench / Testbench
  'shell.drop.subtitle',
  'shell.palette.quickOpenPlaceholder',
  'editor.tools.logEmpty',
  'editor.testbench.appInitRequired',
  'editor.testbench.externalChangesHint',
  'editor.testbench.udsNotConfigured',
  'editor.testbench.ccNotConfigured',
  'editor.testbench.progNotConfigured',
  'editor.testbench.resetNotConfigured',
  'editor.testbench.resetAfterHint',
  'editor.testbench.secNotConfigured',
  'editor.testbench.secNoFakeKeygenHint',
  'editor.testbench.didReadOnlyHint',
  'editor.testbench.dtcDemMissingHint',
  'editor.testbench.dtcSnapshotNoRecordsConfigured',
  'editor.testbench.dtcSnapshotDisabledHint',
  'editor.testbench.emptyTracesStopped',
  'editor.testbench.emptyTracesRunning',
  'editor.testbench.emptyUds',
  'shell.app.sourceReadonly',
  'shell.app.sourceTransaction',
  'editor.tools.sessionHelp',
];

/**
 * Suffix regex identifying frontend keys that occupy explanatory / hint / subtitle / body slots.
 * Every matching frontend key MUST be classified either in `STANDING_COPY_KEYS` or in
 * `NON_STANDING_SLOT_CLASSIFICATION` so newly introduced standing prose cannot slip through.
 */
export const STANDING_SLOT_SUFFIX_RE = /(?:Subtitle|Description|Hint|Help|Body|Desc|Note)$/i;

/**
 * Explicit non-standing categories for suffix-matched frontend keys
 * (help tooltips, expandable details, destructive risk confirmations, dynamic diagnostics, labels).
 */
export const NON_STANDING_SLOT_CLASSIFICATION = {
  // On-demand `?` help tooltips & help-dialog / expandable details
  'editor.arch.flowHint': 'help-detail',
  'editor.comm.firstTimeoutHelp': 'help-detail',
  'editor.diag.allowedSessionsHelp': 'help-detail',
  'shell.delivery.configOnlyIntegrationHint': 'help-detail',
  'shell.settings.uiZoomHelp': 'help-detail',
  'editor.container.help': 'help-detail',
  'editor.resize.help': 'help-detail',
  'editor.structure.referenceHelp': 'help-detail',
  'editor.testbench.rt.dtcCapabilityHelp': 'help-detail',
  'shell.app.fieldHelp': 'label',
  'shell.command.help': 'label',
  'shell.menu.help': 'label',
  'shell.role.bsw_description': 'label',

  // Destructive / conflict confirmations (must preserve scope, undoability & consequences)
  'editor.diag.crud.deleteReadyDesc': 'risk-confirmation',
  'editor.diag.crud.deleteBlockedDesc': 'risk-confirmation',
  'editor.testbench.externalUnsavedBody': 'risk-confirmation',

  // Data readouts & format lists
  'editor.diag.subtitle': 'data',
  'editor.source.dropHint': 'data',
  'editor.testbench.lin.wireBytesNote': 'data',

  // Tooltips, disabled reasons, & hover-only guidance
  'editor.comm.bitCellReadonlyHint': 'tooltip',
  'editor.comm.byteLengthHint': 'tooltip',
  'editor.comm.floatFixedWidthHint': 'tooltip',
  'editor.comm.gw.reloadingHint': 'tooltip',
  'editor.comm.gw.staleReloadHint': 'tooltip',
  'editor.comm.rxAcceptsFdHint': 'tooltip',
  'editor.comm.signalGroupMemberHint': 'tooltip',
  'editor.comm.uint8nOpaqueOnlyHint': 'tooltip',
  'editor.sched.fixedPeriodHint': 'tooltip',
  'editor.sched.priorityReadonlyHint': 'tooltip',
  'editor.source.missingHint': 'tooltip',
  'shell.app.openUpdateSettingsHint': 'tooltip',
  'shell.app.statusbarUnsavedHint': 'tooltip',
  'shell.settings.busyUpdateHint': 'tooltip',
  'shell.settings.externalBusyHint': 'tooltip',
  'editor.testbench.gatewayForwardHint': 'tooltip',

  // Collapsible advanced / modal-form field guidance & context-only details
  'editor.arch.noSwcHint': 'detail',
  'editor.comm.lin.delayEquivalentNote': 'detail',
  'editor.comm.lin.delayQuantizedHint': 'detail',
  'editor.diag.crud.demPrimaryResizeHint': 'detail',
  'editor.diag.crud.romDigitsHint': 'detail',
  'editor.sched.assembly.lockSourceHint': 'detail',
  'editor.sched.events.createTaskPriorityRangeHint': 'detail',
  'editor.sched.events.crossTaskHint': 'detail',
  'editor.source.saveAsHelp': 'detail',
  'editor.testbench.bootPrecondHint': 'detail',
  'editor.testbench.bridge.socketCanLoopbackHint': 'detail',
  'editor.testbench.ccPrecondHint': 'detail',
  'editor.testbench.didPendingRebuildHint': 'detail',
  'editor.testbench.ffSnapEmptyDesc': 'detail',
  'editor.testbench.lin.clearedHint': 'detail',
  'editor.testbench.lin.stagedHint': 'detail',
  'editor.testbench.nm.borDtcHint': 'detail',
  'editor.testbench.precondHint': 'detail',
  'editor.testbench.rt.dtcCapabilityNote': 'detail',
  'editor.testbench.rt.dtcCatalogUnavailableHint': 'detail',
  'editor.testbench.rt.dtcNoReadServiceHint': 'detail',
  'editor.testbench.rt.dtcStoppedHint': 'detail',
  'editor.testbench.rt.dtcStoppedNoReadServiceHint': 'detail',
  'editor.testbench.rt.osHonestHint': 'detail',
  'editor.testbench.rt.rteQueueOverflowHint': 'detail',
  'editor.testbench.rt.rxTimeoutAwaitingFirstHint': 'detail',
  'editor.testbench.secAllZeroSeedHint': 'detail',
  'editor.testbench.signalBoolHint': 'detail',
  'editor.testbench.signalBytesHint': 'detail',
  'editor.testbench.signalFloatHint': 'detail',
  'editor.testbench.signalGroupMemberHint': 'detail',
  'editor.testbench.signalRangeHint': 'detail',
  'editor.testbench.signalWideExactHint': 'detail',
  'editor.testbench.signalWideSafeBoundsHint': 'detail',
  'editor.testbench.udsNrc14Hint': 'detail',
  'editor.testbench.udsRcrrpNote': 'detail',
  'workflow.dbc.addEcuMatchedHint': 'detail',
  'workflow.dbc.addEcuRequiredHint': 'detail',
  'workflow.generation.removedSourceHint': 'detail',
  'workflow.generation.unchangedHint': 'detail',

  // Dynamic diagnostics & error-recovery prompts (shown only on failure/missing state)
  'editor.arch.unconfiguredBannerLinError': 'diagnostic',
  'editor.arch.unconfiguredBswMBody': 'diagnostic',
  'editor.arch.inferredLsduRBody': 'diagnostic',
  'editor.dbc.noEcuNodesDiagnostic': 'diagnostic',
  'editor.comm.linMissingHint': 'diagnostic',
  'editor.reference.unresolvedBarHint': 'diagnostic',
  'editor.testbench.buildFailureHint': 'diagnostic',
  'editor.testbench.processExitedHint': 'diagnostic',
  'editor.testbench.processExitedStaleHint': 'diagnostic',
  'editor.testbench.runtimeErrorHint': 'diagnostic',
  'shell.delivery.externalSdkMissingHint': 'diagnostic',
  'shell.delivery.externalSdkReleaseDiagnosticHint': 'diagnostic',
  'shell.doctor.envOverrideRestartHint': 'diagnostic',
};

/**
 * Returns any frontend standing-slot keys that are missing from both `STANDING_COPY_KEYS`
 * and `NON_STANDING_SLOT_CLASSIFICATION`.
 */
export function findUnclassifiedStandingSlotKeys(frontendKeys) {
  const standingSet = new Set(STANDING_COPY_KEYS);
  const unclassified = [];
  for (const key of frontendKeys) {
    if (!STANDING_SLOT_SUFFIX_RE.test(key)) continue;
    if (standingSet.has(key) || Object.hasOwn(NON_STANDING_SLOT_CLASSIFICATION, key)) continue;
    unclassified.push(key);
  }
  return unclassified.sort();
}

function getJsxAttrStringValue(attr) {
  if (!attr?.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = attr.initializer.expression;
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text;
    }
  }
  return undefined; // Dynamic non-literal expression (e.g. `{descKey}`).
}

function getJsxAttrsMap(jsxOpening, sourceFile) {
  const attrs = new Map();
  for (const prop of jsxOpening.attributes.properties) {
    if (!ts.isJsxAttribute(prop)) continue;
    const name = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText(sourceFile);
    attrs.set(name, prop);
  }
  return attrs;
}

/**
 * Gate G6 static TSX AST scanner: ensures every rendered standing copy key (`t('<key>')`
 * inside JSX children or `<PageHeader subtitle={t('<key>')} />`) carries explicit
 * `data-copy-role="standing"` + `data-copy-key` (or `subtitleRole="standing"` + `subtitleKey`).
 */
export function findUntaggedStandingCopyInTsx(
  source,
  fileName = 'component.tsx',
  standingKeys = STANDING_COPY_KEYS,
) {
  const keySet = new Set(standingKeys);
  const sourceFile = ts.createSourceFile(
    fileName,
    String(source ?? ''),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const violations = [];

  const checkTranslationCall = (callNode, enclosingJsx, enclosingAttr) => {
    if (
      !ts.isIdentifier(callNode.expression) ||
      callNode.expression.text !== 't' ||
      callNode.arguments.length === 0
    ) {
      return;
    }
    const arg0 = callNode.arguments[0];
    if (!ts.isStringLiteral(arg0) || !keySet.has(arg0.text)) return;
    const key = arg0.text;
    const { line } = sourceFile.getLineAndCharacterOfPosition(callNode.getStart(sourceFile));

    if (enclosingAttr) {
      const attrName = ts.isIdentifier(enclosingAttr.name)
        ? enclosingAttr.name.text
        : enclosingAttr.name.getText(sourceFile);
      if (attrName !== 'subtitle') return;
      const opening = enclosingAttr.parent?.parent;
      if (!opening || !(ts.isJsxOpeningElement(opening) || ts.isJsxSelfClosingElement(opening))) {
        return;
      }
      const tag = opening.tagName.getText(sourceFile);
      const attrs = getJsxAttrsMap(opening, sourceFile);
      const roleVal = getJsxAttrStringValue(attrs.get('subtitleRole'));
      const keyAttr = attrs.get('subtitleKey');
      const keyVal = getJsxAttrStringValue(keyAttr);
      const missing = [];
      if (roleVal !== 'standing') missing.push('subtitleRole="standing"');
      if (!keyAttr || (keyVal !== undefined && keyVal !== key)) {
        missing.push(`subtitleKey="${key}"`);
      }
      if (missing.length > 0) {
        violations.push({ fileName, line: line + 1, key, tag, missing });
      }
      return;
    }

    if (!enclosingJsx) return;
    const opening = enclosingJsx.openingElement;
    const tag = opening.tagName.getText(sourceFile);
    const attrs = getJsxAttrsMap(opening, sourceFile);
    const roleVal = getJsxAttrStringValue(attrs.get('data-copy-role'));
    const keyAttr = attrs.get('data-copy-key');
    const keyVal = getJsxAttrStringValue(keyAttr);
    const missing = [];
    if (roleVal !== 'standing') missing.push('data-copy-role="standing"');
    if (!keyAttr || (keyVal !== undefined && keyVal !== key)) {
      missing.push(`data-copy-key="${key}"`);
    }
    if (missing.length > 0) {
      violations.push({ fileName, line: line + 1, key, tag, missing });
    }
  };

  const visit = (node, enclosingJsx, enclosingAttr) => {
    const nextJsx = ts.isJsxElement(node) ? node : enclosingJsx;
    const nextAttr = ts.isJsxAttribute(node) ? node : enclosingAttr;
    if (ts.isCallExpression(node)) {
      checkTranslationCall(node, enclosingJsx, enclosingAttr);
    }
    ts.forEachChild(node, (child) => visit(child, nextJsx, nextAttr));
  };

  visit(sourceFile, null, null);
  return violations;
}
