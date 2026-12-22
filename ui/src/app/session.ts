import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { WorkbenchCall } from '../ipc';
import type { WorkbenchCapabilities } from '../ipc/types';
import type { WorkbenchState } from './state';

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
  pendingGuard: RefObject<(() => void | Promise<void>) | null>;
  pendingReplacement: RefObject<(() => void | Promise<void>) | null>;
  changeConfirmation: RefObject<((applied: boolean) => void) | null>;
  catalogDecision: RefObject<((accepted: boolean) => void) | null>;
  field<K extends keyof WorkbenchState>(key: K): Dispatch<SetStateAction<WorkbenchState[K]>>;
  patchState(patch: Partial<WorkbenchState>): void;
  call: WorkbenchCall;
}
