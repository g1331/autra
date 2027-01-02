import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { WorkbenchCall } from '../ipc';
import type { UdsResponseView, WorkbenchCapabilities } from '../ipc/types';
import type { WorkspaceRefreshCoordinator } from './refreshQueue';
import type { WorkbenchState } from './state';

export type CapturedUdsEntryMeta = {
  expectedBytes: number | null;
  buildGeneration: number;
  buildFingerprint: string | null;
};

export type PreferencePersistQueue = {
  tail: Promise<void>;
  pending: number;
};

/** Internal shared state and command boundary; actions never own a second workspace. */
export interface WorkbenchSession {
  state: Readonly<WorkbenchState>;
  stateRef: RefObject<WorkbenchState>;
  capabilitiesRef: RefObject<WorkbenchCapabilities | null>;
  capabilitiesVersion?: RefObject<number>;
  applyCapabilities?: (
    capabilities: WorkbenchCapabilities,
    options?: { expectedVersion?: number; patch?: Partial<WorkbenchState> },
  ) => boolean;
  epoch: RefObject<number>;
  running: RefObject<boolean>;
  doctorSeq?: RefObject<number>;
  smokeSeq?: RefObject<number>;
  draftDoctorSeq?: RefObject<number>;
  draftSmokeSeq?: RefObject<number>;
  externalSdkSeq?: RefObject<number>;
  preferencePersistQueue?: RefObject<PreferencePersistQueue>;
  refreshCoordinator?: RefObject<WorkspaceRefreshCoordinator>;
  commFocusSeq?: RefObject<number>;
  testbenchFocusSeq?: RefObject<number>;
  testbenchSessionSeq?: RefObject<number>;
  testbenchBackendGeneration?: RefObject<number>;
  testbenchRetiredGenerations?: RefObject<Set<number>>;
  testbenchRetiredSessionIds?: RefObject<Set<string>>;
  testbenchProjectKey?: RefObject<string>;
  ldfPreviewSeq?: RefObject<number>;
  ldfPickerSeq?: RefObject<number>;
  sourceReadSeq?: RefObject<number>;
  dbcInspectSeq?: RefObject<number>;
  dbcPreviewSeq?: RefObject<number>;
  liveUdsMeta?: RefObject<WeakMap<UdsResponseView, CapturedUdsEntryMeta> | null>;
  pendingGuard: RefObject<(() => void | Promise<void>) | null>;
  pendingReplacement: RefObject<(() => void | Promise<void>) | null>;
  changeConfirmation: RefObject<((applied: boolean) => void) | null>;
  catalogDecision: RefObject<((accepted: boolean) => void) | null>;
  deferCapabilitiesFlush?: RefObject<boolean>;
  field<K extends keyof WorkbenchState>(key: K): Dispatch<SetStateAction<WorkbenchState[K]>>;
  patchState(patch: Partial<WorkbenchState>): void;
  batchState?: <T>(fn: () => T) => T;
  flushState?: () => void;
  call: WorkbenchCall;
}
