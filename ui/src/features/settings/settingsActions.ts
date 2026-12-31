import { listen } from '@tauri-apps/api/event';
import { composedMessage, isMessage, message, persistLanguagePreference } from '../../i18n';
import type { Text } from '../../i18n';
import { invoke } from '../../ipc';
import { hydrateCapabilities } from '../../ipc/hydrateProjection';
import { native } from '../../ipc/native';
import type { Appearance, BuildTarget, ExecutionTools, ToolPathOverrides } from '../../ipc/types';
import { errorText } from '../../shared/ui/forms';
import type { WorkbenchSession } from '../../app/session';
import { FALLBACK_APP_VERSION } from '../../app/appVersion';
import { appearanceStore } from '../../app/useAppearance';
import { stageDefaults } from '../delivery/stages';
import { isUpdateProgressEvent, RELEASES_PAGE_URL, UPDATE_PROGRESS_EVENT } from './updateFormat';

interface Dependencies {
  invalidateOperation: () => void;
}

export function createSettingsActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { invalidateOperation } = dependencies;
  const { call, patchState, running, epoch, stateRef } = session;
  const setNotice = session.field('notice');
  const setSettingsNotice = session.field('settingsNotice');
  const setBusy = session.field('busy');
  const setGenerated = session.field('generated');
  const setBuilt = session.field('built');
  const setVirtualResult = session.field('virtualResult');
  const setGenerationPreview = session.field('generationPreview');
  const setStages = session.field('stages');
  let updateCheckGeneration = 0;
  let updateInstallGeneration = 0;
  let installInFlight = false;
  const fallbackDoctorSeq = { current: 0 };
  const fallbackSmokeSeq = { current: 0 };
  const fallbackDraftDoctorSeq = { current: 0 };
  const fallbackDraftSmokeSeq = { current: 0 };
  const doctorSeq = session.doctorSeq ?? fallbackDoctorSeq;
  const smokeSeq = session.smokeSeq ?? fallbackSmokeSeq;
  const draftDoctorSeq = session.draftDoctorSeq ?? fallbackDraftDoctorSeq;
  const draftSmokeSeq = session.draftSmokeSeq ?? fallbackDraftSmokeSeq;

  function resetDraftDiagnostics() {
    draftDoctorSeq.current++;
    draftSmokeSeq.current++;
    patchState({
      draftDoctorReport: null,
      draftDoctorChecking: false,
      draftDoctorError: null,
      draftSmokeReport: null,
      draftSmokeRunning: false,
      draftSmokeError: null,
    });
  }

  async function runToolchainDoctor(overrides: ToolPathOverrides | null = null) {
    if (!native) return;
    const isDraft = overrides !== null;
    if (isDraft) {
      const seq = ++draftDoctorSeq.current;
      patchState({ draftDoctorChecking: true, draftDoctorError: null });
      try {
        const report = await invoke('run_toolchain_doctor', { overrides });
        if (seq !== draftDoctorSeq.current) return;
        if (report && Array.isArray(report.tools)) {
          patchState({
            draftDoctorReport: report,
            draftDoctorChecking: false,
            draftDoctorError: null,
          });
        } else {
          patchState({ draftDoctorChecking: false });
        }
      } catch (error) {
        if (seq !== draftDoctorSeq.current) return;
        patchState({ draftDoctorChecking: false, draftDoctorError: errorText(error) });
      }
      return;
    }

    const seq = ++doctorSeq.current;
    patchState({ doctorChecking: true, doctorError: null });
    try {
      const report = await invoke('run_toolchain_doctor', { overrides: null });
      if (seq !== doctorSeq.current) return;
      if (report && Array.isArray(report.tools)) {
        patchState({ doctorReport: report, doctorChecking: false, doctorError: null });
      } else {
        patchState({ doctorChecking: false });
      }
      const capVersion = session.capabilitiesVersion?.current;
      const capEpoch = epoch.current;
      try {
        const refreshed = hydrateCapabilities(await invoke('workbench_capabilities'));
        if (seq !== doctorSeq.current || capEpoch !== epoch.current) return;
        if (session.applyCapabilities) {
          session.applyCapabilities(refreshed, { expectedVersion: capVersion });
        } else if (
          capVersion === undefined ||
          capVersion === session.capabilitiesVersion?.current
        ) {
          if (session.capabilitiesRef) session.capabilitiesRef.current = refreshed;
          patchState({ capabilities: refreshed, buildTarget: refreshed.target });
        }
      } catch {
        // Non-fatal: doctor report already updated cleanly.
      }
    } catch (error) {
      if (seq !== doctorSeq.current) return;
      patchState({ doctorChecking: false, doctorError: errorText(error) });
    }
  }

  async function runToolchainSmoke(overrides: ToolPathOverrides | null = null) {
    if (!native) return;
    const isDraft = overrides !== null;
    if (isDraft) {
      const seq = ++draftSmokeSeq.current;
      patchState({ draftSmokeRunning: true, draftSmokeError: null });
      try {
        const report = await invoke('run_toolchain_smoke', { overrides });
        if (seq !== draftSmokeSeq.current) return;
        if (report && typeof report.passed === 'boolean') {
          patchState({
            draftSmokeReport: report,
            draftSmokeRunning: false,
            draftSmokeError: null,
          });
        } else {
          patchState({ draftSmokeRunning: false });
        }
      } catch (error) {
        if (seq !== draftSmokeSeq.current) return;
        patchState({ draftSmokeRunning: false, draftSmokeError: errorText(error) });
      }
      return;
    }

    const seq = ++smokeSeq.current;
    patchState({ smokeRunning: true, smokeError: null });
    try {
      const report = await invoke('run_toolchain_smoke', { overrides: null });
      if (seq !== smokeSeq.current) return;
      if (report && typeof report.passed === 'boolean') {
        patchState({ smokeReport: report, smokeRunning: false, smokeError: null });
      } else {
        patchState({ smokeRunning: false });
      }
    } catch (error) {
      if (seq !== smokeSeq.current) return;
      patchState({ smokeRunning: false, smokeError: errorText(error) });
    }
  }

  async function changeTarget(target: BuildTarget) {
    const previousDefaultBuild =
      session.capabilitiesRef.current?.projectPaths?.defaultBuildDirectory ?? '';
    const currentBuild = stateRef.current.buildDirectory;
    invalidateOperation();
    try {
      await call('select_build_target', { target });
      const nextPaths = session.capabilitiesRef.current?.projectPaths;
      const shouldSyncBuildDir =
        Boolean(nextPaths) && (!currentBuild.trim() || currentBuild === previousDefaultBuild);
      patchState({
        ...(shouldSyncBuildDir && nextPaths ? { buildDirectory: nextPaths.buildDirectory } : {}),
        generationPreview: null,
        generated: null,
        built: null,
        virtualResult: null,
        testbenchError: null,
        testbenchRejection: null,
        notice: null,
        stages: {
          ...stateRef.current.stages,
          generate: stageDefaults.generate,
          build: stageDefaults.build,
          virtual: stageDefaults.virtual,
        },
      });
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    }
  }

  async function configureTools() {
    if (running.current) return;
    patchState({ settingsNotice: null, toolErrors: {} });
    const generation = epoch.current;
    running.current = true;
    setBusy(message('activity.saveTools'));
    try {
      const draft = stateRef.current.toolDraft;
      const tools: ExecutionTools = {
        compiler: draft.compiler,
        objdump: draft.objdump,
        git: draft.git,
        python: draft.python,
        cmake: draft.cmake || null,
        ninja: draft.ninja || null,
      };
      await call('configure_execution_tools', { tools });
      setGenerated(null);
      setBuilt(null);
      setVirtualResult(null);
      setGenerationPreview(null);
      setNotice(null);
      setStages((previous) => ({
        ...previous,
        generate: stageDefaults.generate,
        build: stageDefaults.build,
        virtual: stageDefaults.virtual,
      }));
      // Invalidate any in-flight smoke or draft diagnostics from the previous configuration.
      smokeSeq.current++;
      draftDoctorSeq.current++;
      draftSmokeSeq.current++;
      patchState({
        smokeRunning: false,
        smokeReport: null,
        smokeError: null,
        draftDoctorReport: null,
        draftDoctorChecking: false,
        draftDoctorError: null,
        draftSmokeReport: null,
        draftSmokeRunning: false,
        draftSmokeError: null,
      });
      setSettingsNotice({ tone: 'success', text: message('controller.settings.toolsSaved') });
      void runToolchainDoctor(null);
    } catch (error) {
      // The backend names the rejected path; attach it to the field that holds it.
      const draft = stateRef.current.toolDraft;
      const tool =
        isMessage(error) && error.key === 'backend.workbench.configured_tool_path_invalid'
          ? (Object.keys(draft) as (keyof ExecutionTools)[]).find(
              (key) => (draft[key] ?? '') === error.params.path,
            )
          : undefined;
      patchState({
        toolErrors: tool ? { [tool]: errorText(error) } : {},
        settingsNotice: {
          tone: 'error',
          text: tool ? message('controller.settings.toolsRejected') : errorText(error),
          detail: errorText(error),
        },
      });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function configureAppearance(
    appearance: Appearance = appearanceStore.getSnapshot().prefs.mode,
  ) {
    if (running.current) return;
    const generation = epoch.current;
    running.current = true;
    setBusy(message('activity.saveAppearance'));
    try {
      await call('configure_appearance', { appearance });
      setSettingsNotice({ tone: 'success', text: message('controller.settings.appearanceSaved') });
    } catch (error) {
      setSettingsNotice({ tone: 'error', text: errorText(error) });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }
  async function configureLanguage() {
    if (stateRef.current.languageSaving) return;
    const language = stateRef.current.languageDraft;
    patchState({ settingsNotice: null, languageSaving: true });
    try {
      if (native) await call('configure_language', { language });
      else persistLanguagePreference(language);
      patchState({ savedLanguage: language });
      setSettingsNotice({ tone: 'success', text: message('controller.settings.languageSaved') });
    } catch (error) {
      setSettingsNotice({ tone: 'error', text: errorText(error) });
    } finally {
      patchState({ languageSaving: false });
    }
  }
  async function configureUpdateChannel() {
    if (running.current) return;
    const generation = epoch.current;
    running.current = true;
    setBusy(message('activity.saveUpdateChannel'));
    try {
      const channel = stateRef.current.updateChannelDraft;
      await call('configure_update_channel', { channel });
      const channelChanged = stateRef.current.updateCheck?.channel !== channel;
      if (channelChanged) updateCheckGeneration += 1;
      patchState({
        updateCheck: channelChanged ? null : stateRef.current.updateCheck,
        updateProgress: null,
        updateNotice: null,
        settingsNotice: {
          tone: 'success',
          text: message('controller.settings.updateChannelSaved'),
        },
      });
    } catch (error) {
      setSettingsNotice({ tone: 'error', text: errorText(error) });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function checkForUpdate(options: { silent?: boolean } = {}) {
    if (
      !native ||
      stateRef.current.updateChecking ||
      installInFlight ||
      stateRef.current.updateInstalling
    )
      return;
    const silent = Boolean(options.silent);
    const channel = silent ? null : stateRef.current.updateChannelDraft;
    const checkGeneration = ++updateCheckGeneration;
    if (!silent) patchState({ updateChecking: true, updateNotice: null, updateProgress: null });
    try {
      const result = await invoke('check_for_update', { channel });
      if (checkGeneration !== updateCheckGeneration) return;
      if (silent) {
        if (result.available && result.version) {
          patchState({
            updateCheck: result,
            notice: {
              tone: 'info',
              text: message('controller.updates.availableNotice', { version: result.version }),
            },
          });
        }
        return;
      }
      const notice = !result.configured
        ? { tone: 'info' as const, text: message('controller.updates.notConfigured') }
        : result.available && result.version
          ? {
              tone: 'info' as const,
              text: message('controller.updates.available', { version: result.version }),
            }
          : {
              tone: 'success' as const,
              text: message('controller.updates.upToDate', { version: result.currentVersion }),
            };
      patchState({ updateCheck: result, updateNotice: notice });
    } catch (error) {
      if (!silent && checkGeneration === updateCheckGeneration) {
        patchState({
          updateNotice: {
            tone: 'error',
            text: composedMessage('controller.updates.checkFailed', { error: errorText(error) }),
          },
        });
      }
    } finally {
      if (!silent) patchState({ updateChecking: false });
    }
  }

  async function installUpdate() {
    if (!native || installInFlight || stateRef.current.updateInstalling) return;
    // Capture channel and check snapshot synchronously before any await so closing
    // Settings while subscribing to progress events cannot revert the target channel.
    const targetChannel = stateRef.current.updateChannelDraft;
    const expectedCheck = stateRef.current.updateCheck;
    const expectedCheckGeneration = updateCheckGeneration;
    const expectedVersion = expectedCheck?.version ?? null;
    const attempt = ++updateInstallGeneration;
    installInFlight = true;
    let active = true;
    let failedByEvent: Text | null = null;

    patchState({
      updateInstalling: true,
      updateNotice: null,
      updateProgress: {
        phase: 'checking',
        version: expectedVersion,
        downloadedBytes: 0,
        totalBytes: null,
        bytesPerSecond: null,
        error: null,
      },
    });
    let unlisten: (() => void) | undefined;
    try {
      const maybePromise = listen(UPDATE_PROGRESS_EVENT, (event) => {
        if (!active || attempt !== updateInstallGeneration) return;
        if (!isUpdateProgressEvent(event.payload)) return;
        const progress = event.payload;
        if (progress.phase === 'failed') {
          // Display the error immediately but keep single-flight locked until
          // `invoke('install_update')` settles in `finally` so a retry cannot overlap.
          failedByEvent = progress.error || message('controller.updates.unknownError');
          patchState({
            updateProgress: null,
            updateNotice: {
              tone: 'error',
              text: composedMessage('controller.updates.installFailed', {
                error: failedByEvent,
              }),
            },
          });
          return;
        }
        patchState({ updateProgress: progress });
      });
      unlisten = await Promise.resolve(maybePromise);
    } catch {
      // Ignore in mocked test environments without a Tauri event bridge.
    }
    try {
      const outcome = await invoke('install_update', { channel: targetChannel });
      if (attempt !== updateInstallGeneration) return;
      if (outcome === 'noUpdate') {
        const shouldClearStaleCheck =
          updateCheckGeneration === expectedCheckGeneration &&
          stateRef.current.updateCheck === expectedCheck;
        patchState({
          updateInstalling: false,
          updateProgress: null,
          ...(shouldClearStaleCheck ? { updateCheck: null } : {}),
          updateNotice: {
            tone: 'success',
            text: message('controller.updates.upToDate', {
              version: stateRef.current.capabilities?.appVersion ?? FALLBACK_APP_VERSION,
            }),
          },
        });
      } else if (outcome === 'restarting') {
        if (stateRef.current.updateProgress?.phase !== 'restarting') {
          patchState({
            updateProgress: {
              phase: 'restarting',
              version: expectedVersion,
              downloadedBytes: stateRef.current.updateProgress?.downloadedBytes ?? 0,
              totalBytes: stateRef.current.updateProgress?.totalBytes ?? null,
              bytesPerSecond: null,
              error: null,
            },
          });
        }
      }
    } catch (error) {
      if (attempt !== updateInstallGeneration) return;
      patchState({
        updateInstalling: false,
        updateProgress: null,
        updateNotice: {
          tone: 'error',
          text: composedMessage('controller.updates.installFailed', {
            error: errorText(error) || failedByEvent || message('controller.updates.unknownError'),
          }),
        },
      });
    } finally {
      active = false;
      try {
        unlisten?.();
      } catch {
        // Ignore cleanup failures if the event bridge is mocked or closing.
      }
      if (attempt === updateInstallGeneration) {
        installInFlight = false;
        if (stateRef.current.updateProgress?.phase !== 'restarting') {
          patchState({ updateInstalling: false });
        }
      }
    }
  }

  async function openReleasesPage() {
    if (!native) {
      window.open(RELEASES_PAGE_URL, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      await invoke('open_releases_page');
    } catch (error) {
      patchState({
        updateNotice: {
          tone: 'error',
          text: composedMessage('controller.updates.openReleasesFailed', {
            error: errorText(error),
          }),
        },
      });
    }
  }

  async function configureAutoReopenLastProject(enabled: boolean) {
    if (!native || running.current) return;
    const generation = epoch.current;
    running.current = true;
    setBusy(message('activity.saveStartup'));
    try {
      await call('configure_auto_reopen_last_project', { enabled });
      setSettingsNotice({ tone: 'success', text: message('controller.settings.startupSaved') });
    } catch (error) {
      setSettingsNotice({ tone: 'error', text: errorText(error) });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  return {
    changeTarget,
    configureTools,
    configureAppearance,
    configureLanguage,
    configureUpdateChannel,
    configureAutoReopenLastProject,
    checkForUpdate,
    installUpdate,
    runToolchainDoctor,
    runToolchainSmoke,
    resetDraftDiagnostics,
    openReleasesPage,
  };
}
