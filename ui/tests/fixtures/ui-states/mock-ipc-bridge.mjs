/**
 * Playwright <-> Tauri Mock IPC bridge.
 *
 * Injects deterministic clock/animation freezes and a complete `window.__TAURI_INTERNALS__`
 * shim so the real Vite + React workbench runs inside real Chromium with zero Tauri binary
 * builds and zero modifications to production frontend code.
 */
import { FROZEN_TIMESTAMP_MS, makeToolchainDoctorReport } from './helpers.mjs';

/**
 * Browser-side init script executed before any page module loads.
 * Must be self-contained (serializable via `page.addInitScript`).
 */
export function browserInitScript({
  frozenTimeMs,
  localStorageEntries,
  theme,
  language,
  disableCaret = true,
}) {
  // 1. Freeze Date so timestamps, relative clocks, and IDs are deterministic across runs.
  const OriginalDate = Date;
  class FrozenDate extends OriginalDate {
    constructor(...args) {
      if (args.length === 0) {
        super(frozenTimeMs);
      } else {
        super(...args);
      }
    }
    static now() {
      return frozenTimeMs;
    }
  }
  FrozenDate.UTC = OriginalDate.UTC;
  FrozenDate.parse = OriginalDate.parse;
  window.Date = FrozenDate;

  // 2. Seed localStorage before React reads persisted panel states.
  try {
    window.localStorage.clear();
    if (localStorageEntries && typeof localStorageEntries === 'object') {
      for (const [key, value] of Object.entries(localStorageEntries)) {
        if (value === null || value === undefined) continue;
        window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }

  // 3. Freeze caret blinking & animations for zero-flake pixelmatch screenshots.
  const styleId = '__autra_ui_review_freeze__';
  const injectFreezeCss = () => {
    if (document.getElementById(styleId)) return;
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = [
      '*, *::before, *::after {',
      '  animation-duration: 0s !important;',
      '  animation-delay: 0s !important;',
      '  transition-duration: 0s !important;',
      '  transition-delay: 0s !important;',
      '  scroll-behavior: auto !important;',
      '}',
      disableCaret
        ? 'input, textarea, [contenteditable] { caret-color: transparent !important; }'
        : '',
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
    document.documentElement.dataset.reducedMotion = 'true';
    if (theme) document.documentElement.dataset.theme = theme;
    if (language) document.documentElement.lang = language;
  };
  if (document.documentElement) {
    injectFreezeCss();
  } else {
    document.addEventListener('DOMContentLoaded', injectFreezeCss, { once: true });
  }

  // 4. Mock Tauri v2 internals (core, event, window, dialog).
  window.isTauri = true;
  const callbacks = new Map();
  let callbackSeq = 1;
  const listeners = new Map();

  function registerCallback(callback, once = false) {
    const id = callbackSeq++;
    callbacks.set(id, (data) => {
      if (once) callbacks.delete(id);
      return callback && callback(data);
    });
    return id;
  }

  function unregisterCallback(id) {
    callbacks.delete(id);
  }

  function runCallback(id, data) {
    const cb = callbacks.get(id);
    if (cb) cb(data);
  }

  function handleEventPlugin(cmd, args) {
    if (cmd === 'plugin:event|listen') {
      const list = listeners.get(args.event) || [];
      list.push(args.handler);
      listeners.set(args.event, list);
      return args.handler;
    }
    if (cmd === 'plugin:event|unlisten') {
      const list = listeners.get(args.event);
      if (list) {
        const idx = list.indexOf(args.eventId);
        if (idx !== -1) list.splice(idx, 1);
      }
      return null;
    }
    if (cmd === 'plugin:event|emit') {
      const list = listeners.get(args.event) || [];
      for (const h of [...list]) runCallback(h, { ...args, id: h });
      return null;
    }
    return null;
  }

  function handleWindowPlugin(cmd) {
    if (cmd === 'plugin:window|is_maximized') return false;
    if (cmd === 'plugin:window|is_fullscreen') return false;
    if (cmd === 'plugin:window|is_minimized') return false;
    if (cmd === 'plugin:window|is_focused') return true;
    if (cmd === 'plugin:window|is_decorated') return false;
    if (cmd === 'plugin:window|scale_factor') return 1;
    if (cmd === 'plugin:window|theme') return theme === 'light' ? 'light' : 'dark';
    return null;
  }

  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { windowLabel: 'main', label: 'main' },
    },
    transformCallback: registerCallback,
    unregisterCallback,
    runCallback,
    callbacks,
    convertFileSrc: (path) => path,
    invoke: async (cmd, args) => {
      if (typeof cmd === 'string' && cmd.startsWith('plugin:event|')) {
        return handleEventPlugin(cmd, args || {});
      }
      if (typeof cmd === 'string' && cmd.startsWith('plugin:window|')) {
        return handleWindowPlugin(cmd, args || {});
      }
      if (typeof cmd === 'string' && cmd.startsWith('plugin:webview|')) {
        return null;
      }
      if (typeof window.__autraMockInvoke === 'function') {
        return await window.__autraMockInvoke(cmd, args || {});
      }
      throw new Error(`No mock IPC handler registered for ${cmd}`);
    },
  };

  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (_event, id) => {
      unregisterCallback(id);
    },
  };
}

/**
 * Wraps a fixture session descriptor into a stateful IPC dispatcher.
 * Automatically tracks `fingerprint` revisions so mutating commands (edit, save,
 * DID create, event bind, undo, testbench CAN/UDS send) work seamlessly.
 */
export function createMockIpcDispatcher(sessionConfig) {
  let rev = 0;
  const state = {
    capabilities: structuredClone(sessionConfig.capabilities),
    workspace: sessionConfig.workspace ? structuredClone(sessionConfig.workspace) : null,
    projection: sessionConfig.projection ? structuredClone(sessionConfig.projection) : null,
    integrationInspection: sessionConfig.integrationInspection
      ? structuredClone(sessionConfig.integrationInspection)
      : null,
    assemblyProjection: sessionConfig.assemblyProjection
      ? structuredClone(sessionConfig.assemblyProjection)
      : null,
    gatewayProjection: sessionConfig.gatewayProjection
      ? structuredClone(sessionConfig.gatewayProjection)
      : null,
    linProjection: sessionConfig.linProjection
      ? structuredClone(sessionConfig.linProjection)
      : null,
    testbenchSnapshot: sessionConfig.testbenchSnapshot
      ? structuredClone(sessionConfig.testbenchSnapshot)
      : null,
    toolchainDoctor: sessionConfig.toolchainDoctor
      ? structuredClone(sessionConfig.toolchainDoctor)
      : makeToolchainDoctorReport(),
    sourcesById: { ...(sessionConfig.sourcesById || {}) },
    dbcChannels: sessionConfig.dbcChannels ? structuredClone(sessionConfig.dbcChannels) : [],
    dbcDeltaPreview: sessionConfig.dbcDeltaPreview
      ? structuredClone(sessionConfig.dbcDeltaPreview)
      : null,
    generationPreview: sessionConfig.generationPreview
      ? structuredClone(sessionConfig.generationPreview)
      : null,
    generationPreviewFiles: sessionConfig.generationPreviewFiles
      ? structuredClone(sessionConfig.generationPreviewFiles)
      : {},
    savePreview: sessionConfig.savePreview ? structuredClone(sessionConfig.savePreview) : null,
    externalSdkProbe: sessionConfig.externalSdkProbe
      ? structuredClone(sessionConfig.externalSdkProbe)
      : null,
    externalSdkBuild: sessionConfig.externalSdkBuild
      ? structuredClone(sessionConfig.externalSdkBuild)
      : null,
    pendingExternalOpen: sessionConfig.pendingExternalOpen
      ? structuredClone(sessionConfig.pendingExternalOpen)
      : null,
    historyStack: [],
    redoStack: [],
  };

  const syncFingerprints = () => {
    const fp = `1:${rev}`;
    state.capabilities.fingerprint = fp;
    state.capabilities.hasWorkspace = Boolean(state.workspace);
    state.capabilities.canUndo = state.historyStack.length > 0;
    state.capabilities.canRedo = state.redoStack.length > 0;
    state.capabilities.undoLabel =
      state.historyStack.length > 0
        ? state.historyStack[state.historyStack.length - 1].label
        : null;
    state.capabilities.redoLabel =
      state.redoStack.length > 0 ? state.redoStack[state.redoStack.length - 1].label : null;
    if (state.projection) {
      state.projection.inputFingerprint = fp;
      state.projection.dirty = Boolean(state.workspace?.dirty);
    }
  };
  syncFingerprints();

  const snapshotForUndo = (label) => {
    state.historyStack.push({
      label,
      workspace: structuredClone(state.workspace),
      projection: structuredClone(state.projection),
      assemblyProjection: structuredClone(state.assemblyProjection),
      integrationInspection: structuredClone(state.integrationInspection),
    });
    state.redoStack = [];
  };

  const reply = (inputFingerprint, value) => ({
    inputFingerprint,
    capabilities: structuredClone(state.capabilities),
    value: structuredClone(value),
  });

  const customHandlers = sessionConfig.handlers || {};

  const resolveEffectiveExternalSdkProbe = (args = {}) => {
    const minor = args.externalMcalArMinor ?? null;
    if (minor !== null && minor !== 4 && minor !== 7 && minor !== 10) {
      throw [
        {
          category: 'tool',
          code: 'EXTERNAL_SDK_AUTOSAR_RELEASE',
          file: null,
          object: null,
          message: {
            key: 'backend.external_sdk.autosar_release_invalid',
            params: { minor },
          },
          remedy: {
            key: 'backend.external_sdk.autosar_release_remedy',
            params: {},
          },
        },
      ];
    }
    if (typeof sessionConfig.resolveExternalSdkProbe === 'function') {
      return sessionConfig.resolveExternalSdkProbe(args, state);
    }
    if (!state.externalSdkProbe) {
      return null;
    }
    const report = structuredClone(state.externalSdkProbe);
    const missingHeaders = Array.isArray(report.missingRequiredHeaders)
      ? report.missingRequiredHeaders
      : [];
    const releaseBlocked = Boolean(report.autosarReleaseDiagnostic) && minor === null;
    report.readyForConfigOnlyBuild = missingHeaders.length === 0 && !releaseBlocked;

    const detectedMinor =
      report.detectedAutosarRelease === '4.4'
        ? 4
        : report.detectedAutosarRelease === '4.7'
          ? 7
          : report.detectedAutosarRelease === '4.10'
            ? 10
            : null;
    const effectiveMinor = minor ?? detectedMinor;
    const stripped = String(report.cmakeIntegrationSnippet || '').replace(
      /^set\(AUTRA_EXTERNAL_MCAL_AR_MINOR\s+"[^"]+"\s+CACHE\s+STRING\s+""\s+FORCE\)\r?\n?/gm,
      '',
    );
    if (effectiveMinor === 4 || effectiveMinor === 7) {
      const line = `set(AUTRA_EXTERNAL_MCAL_AR_MINOR "${effectiveMinor}" CACHE STRING "" FORCE)\n`;
      report.cmakeIntegrationSnippet = stripped.includes('include(')
        ? stripped.replace('include(', `${line}include(`)
        : `${stripped.replace(/\n*$/, '\n')}${line}`;
    } else {
      report.cmakeIntegrationSnippet = stripped;
    }
    return report;
  };

  return async function dispatch(cmd, args = {}) {
    const inputFp = args.fingerprint || state.capabilities.fingerprint;

    if (typeof customHandlers[cmd] === 'function') {
      const custom = await customHandlers[cmd]({
        cmd,
        args,
        state,
        inputFp,
        bumpRev: () => {
          rev += 1;
          syncFingerprints();
        },
        snapshotForUndo,
        reply,
      });
      if (custom !== undefined) return custom;
    }

    switch (cmd) {
      case 'workbench_capabilities':
        return structuredClone(state.capabilities);

      case 'take_pending_external_open': {
        const next = state.pendingExternalOpen;
        state.pendingExternalOpen = null;
        return next;
      }

      case 'open_member_project': {
        if (sessionConfig.failOpenError) {
          throw sessionConfig.failOpenError;
        }
        if (!state.workspace) {
          throw 'Failed to open project: project manifest missing';
        }
        rev += 1;
        syncFingerprints();
        return reply(inputFp, state.workspace);
      }

      case 'open_demo_ecu_project': {
        if (sessionConfig.demoWorkspace) {
          state.workspace = structuredClone(sessionConfig.demoWorkspace);
          state.projection = structuredClone(sessionConfig.demoProjection);
          state.integrationInspection = structuredClone(
            sessionConfig.demoIntegrationInspection || state.integrationInspection,
          );
          if (sessionConfig.demoTestbenchSnapshot) {
            state.testbenchSnapshot = structuredClone(sessionConfig.demoTestbenchSnapshot);
          }
        }
        rev += 1;
        syncFingerprints();
        return reply(inputFp, state.workspace);
      }

      case 'workspace_view':
        return reply(inputFp, state.workspace);

      case 'project_projection':
        return reply(inputFp, state.projection);

      case 'read_project_source': {
        const srcId = args.sourceId || '';
        const text =
          state.sourcesById[srcId] ?? '<!-- AUTOSAR R24-11 ARXML Source -->\n<AUTOSAR/>\n';
        return reply(inputFp, text);
      }

      case 'inspect_integration':
        return reply(
          inputFp,
          state.integrationInspection || {
            layers: null,
            connections: [],
            profile: 'singlecore-ecu-v1',
            description: null,
            diagnostics: [],
          },
        );

      case 'validate_project':
        return reply(inputFp, state.workspace);

      case 'assembly_projection':
        return reply(
          inputFp,
          state.assemblyProjection || {
            revision: 'asm-empty',
            readOnlyReason: null,
            compositions: [],
            instances: [],
            types: [],
            interfaces: [],
            ports: [],
            connectors: [],
            tasks: [],
            events: [],
            timingSources: [],
            generationDiagnostics: [],
          },
        );

      case 'gateway_projection':
        return reply(
          inputFp,
          state.gatewayProjection || {
            revision: 'gw-empty',
            channels: [],
            pdurEndpoints: [],
            comSignals: [],
            pdurRoutes: [],
            comMappings: [],
            otherRoutes: [],
            cycles: [],
            canAuthorPdur: true,
            pdurAuthorBlockedReason: null,
            canAuthorComGw: true,
            comGwAuthorBlockedReason: null,
            comGwGenerationSupported: true,
            comGwGenerationNotice: '',
          },
        );

      case 'lin_projection':
      case 'lin_communication_projection':
        return reply(
          inputFp,
          state.linProjection || {
            workspaceRevision: 1,
            channels: [],
          },
        );

      case 'testbench_status':
        return reply(inputFp, state.testbenchSnapshot);

      case 'inspect_external_source_changes':
        return reply(
          inputFp,
          state.externalSourceCheck || {
            hasChanges: false,
            hasUnsavedEdits: Boolean(state.workspace?.dirty),
            changedFiles: [],
          },
        );

      case 'reload_external_sources': {
        const mode = args.mode || 'reload_all';
        const kept = mode === 'keep_in_memory_edits' && Boolean(state.workspace?.dirty);
        if (state.testbenchSnapshot) {
          state.testbenchSnapshot = {
            ...state.testbenchSnapshot,
            externalChanges: [],
            staleReason: kept ? 'unsaved_changes' : 'config_changed',
            freshness: 'stale',
          };
        }
        rev += 1;
        syncFingerprints();
        return reply(inputFp, {
          workspace: state.workspace,
          projection: state.projection,
          snapshot: state.testbenchSnapshot,
          reloadedFiles: (state.externalSourceCheck?.changedFiles || []).map((f) => f.path),
          keptUnsavedEdits: kept,
        });
      }

      case 'run_toolchain_doctor':
        return structuredClone(state.toolchainDoctor);
      case 'toolchain_doctor':
        return reply(inputFp, state.toolchainDoctor);

      case 'list_dbc_channels':
        return reply(inputFp, state.dbcChannels);

      case 'preview_dbc_delta_update':
        return reply(inputFp, state.dbcDeltaPreview);

      case 'probe_external_sdk': {
        return reply(inputFp, resolveEffectiveExternalSdkProbe(args));
      }

      case 'verify_external_sdk_build': {
        const probe = resolveEffectiveExternalSdkProbe(args);
        if (typeof sessionConfig.resolveExternalSdkBuild === 'function') {
          return reply(inputFp, sessionConfig.resolveExternalSdkBuild(args, state, probe));
        }
        const sdkRoot = probe?.sdkRoot || args.sdkDirectory || '';
        const boundaryNotice = probe?.boundaryNotice || 'Software seam probe only.';
        if (!probe) {
          return reply(inputFp, {
            passed: false,
            sdkRoot,
            stage: 'probe',
            durationMs: 12,
            compiledUnits: 0,
            missingRequiredHeaders: [],
            summary: 'External SDK probe fixture is not configured.',
            log: 'External SDK probe blocked Config-Only build verification.\nNo external SDK probe report is available.',
            boundaryNotice,
          });
        }
        const missing = Array.isArray(probe.missingRequiredHeaders)
          ? probe.missingRequiredHeaders
          : [];
        if (missing.length > 0) {
          const joined = missing.join(', ');
          return reply(inputFp, {
            passed: false,
            sdkRoot,
            stage: 'probe',
            durationMs: 12,
            compiledUnits: 0,
            missingRequiredHeaders: missing,
            summary: `Missing required external SDK header(s): ${joined}`,
            log: `External SDK probe blocked Config-Only build verification.\nMissing required header(s): ${joined}`,
            boundaryNotice,
          });
        }
        if (!probe.readyForConfigOnlyBuild) {
          const detail =
            probe.autosarReleaseDiagnostic ||
            'External SDK probe is not ready for Config-Only build verification.';
          return reply(inputFp, {
            passed: false,
            sdkRoot,
            stage: 'probe',
            durationMs: 12,
            compiledUnits: 0,
            missingRequiredHeaders: [],
            summary: detail,
            log: `External SDK probe blocked Config-Only build verification.\n${detail}`,
            boundaryNotice,
          });
        }
        return reply(
          inputFp,
          state.externalSdkBuild || {
            passed: true,
            sdkRoot,
            stage: 'passed',
            durationMs: 120,
            compiledUnits: 6,
            missingRequiredHeaders: [],
            summary:
              'Config-Only GenData CMake seam compiled 6 unit(s) cleanly against external SDK headers.',
            log: 'Build succeeded.',
            boundaryNotice,
          },
        );
      }

      case 'select_delivery_mode': {
        state.capabilities.deliveryMode = args.mode || 'standalone-virtual-ecu';
        if (state.generationPreview) {
          state.generationPreview.deliveryMode = state.capabilities.deliveryMode;
        }
        rev += 1;
        syncFingerprints();
        return reply(inputFp, state.capabilities.deliveryMode);
      }

      case 'update_project_preferences':
        return reply(inputFp, state.capabilities.projectPaths);

      case 'preview_ecu_project':
        return reply(inputFp, state.generationPreview);

      case 'read_generation_preview_file': {
        const relPath = String(args.relativePath || '');
        const entry = state.generationPreviewFiles?.[relPath];
        if (entry) {
          return reply(inputFp, entry);
        }
        const previewFile = state.generationPreview?.files?.find((f) => f.path === relPath);
        const content = previewFile?.before ?? previewFile?.after ?? null;
        if (typeof content === 'string') {
          return reply(inputFp, {
            path: relPath,
            status: 'text',
            byteSize: content.length,
            content,
          });
        }
        return reply(inputFp, {
          path: relPath,
          status: 'missing',
          byteSize: 0,
          content: null,
        });
      }

      case 'open_custom_test_docs':
        return null;

      case 'preview_save_project':
      case 'preview_integration_save': {
        const preview =
          typeof sessionConfig.buildSavePreview === 'function'
            ? sessionConfig.buildSavePreview(state)
            : state.savePreview;
        return reply(inputFp, preview);
      }

      case 'save_project':
      case 'save_integration': {
        if (state.workspace) state.workspace.dirty = false;
        if (state.projection) state.projection.dirty = false;
        rev += 1;
        syncFingerprints();
        return reply(inputFp, {
          workspace: state.workspace,
          error: null,
        });
      }

      case 'prepare_configuration_change': {
        return reply(inputFp, {
          changeRevision: `chg-rev-${rev + 1}`,
          inputFingerprint: inputFp,
          definitionFingerprint:
            state.capabilities.definitionFingerprint || 'defs-fixture-sha256-0001',
          impacts: [],
          diagnostics: [],
        });
      }

      case 'apply_configuration_change': {
        snapshotForUndo('Edit configuration field');
        const changes = args.changeSet?.changes || [];
        if (state.projection && Array.isArray(changes)) {
          for (const ch of changes) {
            const setVal = ch.setValue || ch;
            const fieldId = setVal.field?.fieldId || setVal.fieldId || ch.fieldId;
            const field = state.projection.fields.find((f) => f.fieldId === fieldId);
            if (field && setVal.value && typeof setVal.value === 'object') {
              field.current =
                'state' in setVal.value
                  ? structuredClone(setVal.value)
                  : { state: 'explicit', value: structuredClone(setVal.value) };
            } else if (field && typeof setVal.lexeme === 'string') {
              field.current = {
                state: 'explicit',
                value: { kind: field.kind, lexeme: setVal.lexeme },
              };
            }
          }
          if (typeof sessionConfig.onProjectionMutated === 'function') {
            sessionConfig.onProjectionMutated(state, changes);
          }
        }
        if (state.workspace) state.workspace.dirty = true;
        rev += 1;
        syncFingerprints();
        return reply(inputFp, {
          projection: state.projection,
          selectionId: null,
          createdIds: [],
          createdFields: [],
        });
      }

      case 'undo_workspace': {
        let undoneLabel = 'Undo';
        if (state.historyStack.length > 0) {
          const prev = state.historyStack.pop();
          undoneLabel = prev.label || 'Undo';
          state.redoStack.push({
            label: undoneLabel,
            workspace: structuredClone(state.workspace),
            projection: structuredClone(state.projection),
            assemblyProjection: structuredClone(state.assemblyProjection),
            integrationInspection: structuredClone(state.integrationInspection),
          });
          state.workspace = prev.workspace;
          state.projection = prev.projection;
          state.assemblyProjection = prev.assemblyProjection;
          state.integrationInspection = prev.integrationInspection;
        }
        rev += 1;
        syncFingerprints();
        return reply(inputFp, {
          workspace: state.workspace,
          projection: state.projection,
          label: undoneLabel,
        });
      }

      case 'redo_workspace': {
        let redoneLabel = 'Redo';
        if (state.redoStack.length > 0) {
          const next = state.redoStack.pop();
          redoneLabel = next.label || 'Redo';
          state.historyStack.push({
            label: redoneLabel,
            workspace: structuredClone(state.workspace),
            projection: structuredClone(state.projection),
            assemblyProjection: structuredClone(state.assemblyProjection),
            integrationInspection: structuredClone(state.integrationInspection),
          });
          state.workspace = next.workspace;
          state.projection = next.projection;
          state.assemblyProjection = next.assemblyProjection;
          state.integrationInspection = next.integrationInspection;
        }
        rev += 1;
        syncFingerprints();
        return reply(inputFp, {
          workspace: state.workspace,
          projection: state.projection,
          label: redoneLabel,
        });
      }

      case 'configure_language':
      case 'configure_appearance':
      case 'configure_update_channel':
      case 'configure_auto_reopen_last_project':
        return reply(inputFp, null);

      case 'cancel_operation':
        return reply(inputFp, null);

      case 'plugin:dialog|open':
      case 'plugin:dialog|save':
        return null;

      default:
        return reply(inputFp, null);
    }
  };
}

/**
 * Installs the frozen clock + Tauri IPC bridge on a Playwright page before navigation.
 */
export async function attachMockIpc(page, sessionConfig, { theme, language, localStorageEntries }) {
  const dispatcher = createMockIpcDispatcher(sessionConfig);
  await page.exposeFunction('__autraMockInvoke', async (cmd, args) => {
    return await dispatcher(cmd, args);
  });
  await page.addInitScript(browserInitScript, {
    frozenTimeMs: FROZEN_TIMESTAMP_MS,
    localStorageEntries: localStorageEntries || {},
    theme,
    language,
    disableCaret: true,
  });
}
