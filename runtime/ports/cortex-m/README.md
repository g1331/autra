# Generic ARM Cortex-M Target Port (`runtime/ports/cortex-m/`)

Apache-2.0, silicon-independent ARMv7-M (Cortex-M3 / M4 / M4F / M7) target port providing:

1. **Unified `PRIMASK` Nested `SchM` & `SuspendAllInterrupts` Engine** (`Target_CortexM_SchM.c`, `Target_CortexM_SchM_Areas.c`):
   - Single shared interrupt-mask ownership across all **33 / 33** Autra BSW/MCAL exclusive areas (`SchM_Enter_*` / `SchM_Exit_*`) and `SuspendAllInterrupts` / `ResumeAllInterrupts`.
   - Captures outer `PRIMASK` on the `0 -> 1` transition before disabling interrupts (`cpsid i` + `isb`), and restores the saved `PRIMASK` only on the outermost `1 -> 0` exit when no depth overflow has latched.
   - Supports distinct-area reverse-order nesting (`SWS_Rte_07252`), Task / Category 1 ISR / Category 2 ISR mutual exclusion (`SWS_Rte_07579`), and fail-safe handling for non-LIFO exits, unmatched/underflow exits, and nesting-depth overflow (`TARGET_CORTEXM_SCHM_MAX_DEPTH = 32`).
2. **Generic Cortex-M OS Interrupt Control & `ShutdownOS` Halt** (`Target_CortexM_Os.c`, optional `include/os-wrappers/Os.h`):
   - Implements `Os_Implementation_DisableAllInterrupts` / `Os_Implementation_EnableAllInterrupts` (strictly non-nesting), `Os_Implementation_SuspendAllInterrupts` / `Os_Implementation_ResumeAllInterrupts` (unified with `SchM`), `Os_Implementation_SuspendOSInterrupts` / `Os_Implementation_ResumeOSInterrupts` (`BASEPRI`-based without lowering an already stricter nonzero `BASEPRI`), and `Os_Implementation_ShutdownOS` (plus direct AUTOSAR OS wrappers when `AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=ON`).
   - Complies with AUTOSAR CP R24-11 `SWS_Os_00425`: quiesces core interrupts/SysTick/PendSV, invokes `ShutdownHook(Error)` at most once, unconditionally re-disables all interrupts (`PRIMASK = 1`) after `ShutdownHook` returns, and enters a non-returning `wfi` halt loop.
   - **Opt-In Standard `Os.h` Wrapper Header (`AUTRA_CORTEXM_PROVIDE_OS_HEADER=ON`, default `OFF`)**: keeps `include/os-wrappers/Os.h` isolated in its own subdirectory so it never shadows Autra's host `runtime/os/include/Os.h` or a full external RTOS `Os.h` unless explicitly opted in. Declares only the 7 standard interrupt control and `ShutdownOS` wrappers plus `OS_AR_RELEASE_*_VERSION` (`4.10.0` default; exact `4.4.0` or `4.7.0` under `AUTRA_EXTERNAL_MCAL_AR_MINOR=4`/`7`), with zero `Os_Types.h`, `Os_Version.h`, `Os_cfg.h`, `TaskType`, or `TickType` dependencies. Requires `AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=ON` (enforced by CMake `FATAL_ERROR`).

## Concurrency & Exception Preconditions

- Normal Task, Category 1 ISR, and Category 2 ISR contexts may call `SchM_Enter_*` / `SchM_Exit_*` and OS interrupt services when idle or nested.
- **NMI and HardFault handlers are strictly forbidden** from calling `SchM_Enter_*` / `SchM_Exit_*` or OS interrupt services, because ARMv7-M `PRIMASK` does not mask NMI (`-2`) or HardFault (`-1`).
- Zero vendor SDK headers or silicon-specific registers are referenced; only architectural ARMv7-M core registers (`PRIMASK`, `BASEPRI`, `SYST_CSR` at `0xE000E010`, `SCB_ICSR` at `0xE000ED04`) are touched.
- Zero dependency on Autra's host `runtime/os/include/` (`Os_Types.h` or `Os_Version.h`): `Target_CortexM_Os.h` and `Target_CortexM_SchM.h` depend only on standard `Std_Types.h` (including `STATUSTYPEDEFINED`-guarded `StatusType`, `boolean`, and `uint32`), `Platform_Types.h`, `MemMap_Version.h`, `Os_MemMap.h`, and `Rte_MemMap.h`. Never mix Autra's host `runtime/os/include/` or vendor NOP OS stubs into a target firmware image alongside an external target OS.

## CMake Integration (External SDK / `Config-Only` Projects)

For a board-owned non-PN transceiver, set `AUTRA_EXTERNAL_CANTRCV=ON` before including GenData (default `OFF`). Supply `CanTrcv.h`, the driver and its initialization and scheduling. Omit the virtual `CanTrcv.c`. GenData excludes `generated/cantrcv/include` and `CanTrcv_PBcfg.c`. Set/Get receive driver channel IDs. After hardware confirmation, use `CanIf_CanTrcv.h` to report the abstract CanIf ID and reached mode. Serialize completions per channel, including retries. The callback boundary follows `AUTRA_EXTERNAL_MCAL_AR_MINOR` (4, 7 or empty).

```cmake
set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_OS ON CACHE BOOL "" FORCE)
# Optional exact external MCAL AUTOSAR minor release ("4" for R4.4, "7" for R21-11 4.7, empty for strict 4.10):
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)

set(AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS
  ${AUTRA_EXTERNAL_SDK_INCLUDE_DIRS}
  ${AUTRA_BSW_INCLUDE_DIRS}
  "${GENDATA_DIR}/generated/include"
)
include("${AUTRA_REPO}/runtime/ports/cortex-m/autra_target_cortex_m.cmake")
target_compile_options(autra_target_cortex_m PRIVATE ${TARGET_MCU_FLAGS})

target_link_libraries(my_ecu_firmware PRIVATE
  autra_gendata
  autra_target_cortex_m
)
```

### Bare-Metal Config-Only Without a Full External RTOS (`AUTRA_CORTEXM_PROVIDE_OS_HEADER=ON`)

When `AUTRA_EXTERNAL_OS=ON` is set for a bare-metal Cortex-M firmware image that has no full external RTOS `Os.h`, enable `AUTRA_CORTEXM_PROVIDE_OS_HEADER=ON` (alongside the default `AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=ON`) and link the exported `autra_target_cortex_m_os_header` `INTERFACE` target onto **both** `autra_gendata` (`PUBLIC`) and `autra_gendata_headers` (`INTERFACE`). Because `autra_gendata` is a standalone `OBJECT` library that does not inherit `autra_gendata_headers`, linking only `autra_gendata_headers` leaves `autra_gendata` unable to find `Os.h` when compiling Config-Only `generated/src/SchM_Main.c` (including bare-metal `Dcm` mode-switch routines such as `SchM_Switch_Dcm_*` calling `SuspendAllInterrupts()` / `ResumeAllInterrupts()`). Linking both targets lets `autra_gendata` compile `SchM_Main.c` and lets downstream bare-metal `Dcm` / BSW targets or executables linked against `autra_gendata_headers` and `autra_target_cortex_m` resolve `Os.h` and its wrapper symbols without pulling in Autra's host `runtime/os/include/` or any vendor NOP OS stub:

```cmake
set(AUTRA_CORTEXM_PROVIDE_OS_HEADER ON CACHE BOOL "" FORCE)
# After including autra_gendata.cmake and autra_target_cortex_m.cmake:
target_link_libraries(autra_gendata PUBLIC autra_target_cortex_m_os_header)
target_link_libraries(autra_gendata_headers INTERFACE autra_target_cortex_m_os_header)

# Bare-metal Dcm / BSW consumer (or firmware executable):
target_link_libraries(my_ecu_firmware PRIVATE
  autra_gendata          # or autra_gendata_headers when compiling SchM_Main.c / BSW sources directly
  autra_target_cortex_m
)
```
