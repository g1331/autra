# Generic ARM Cortex-M Target Port (`runtime/ports/cortex-m/`)

Apache-2.0, silicon-independent ARMv7-M (Cortex-M3 / M4 / M4F / M7) target port providing:

1. **Unified `PRIMASK` Nested `SchM` & `SuspendAllInterrupts` Engine** (`Target_CortexM_SchM.c`, `Target_CortexM_SchM_Areas.c`):
   - Single shared interrupt-mask ownership across all **33 / 33** Autra BSW/MCAL exclusive areas (`SchM_Enter_*` / `SchM_Exit_*`) and `SuspendAllInterrupts` / `ResumeAllInterrupts`.
   - Captures outer `PRIMASK` on the `0 -> 1` transition before disabling interrupts (`cpsid i` + `isb`), and restores the saved `PRIMASK` only on the outermost `1 -> 0` exit when no depth overflow has latched.
   - Supports distinct-area reverse-order nesting (`SWS_Rte_07252`), Task / Category 1 ISR / Category 2 ISR mutual exclusion (`SWS_Rte_07579`), and fail-safe handling for non-LIFO exits, unmatched/underflow exits, and nesting-depth overflow (`TARGET_CORTEXM_SCHM_MAX_DEPTH = 32`).
2. **Generic Cortex-M OS Interrupt Control & `ShutdownOS` Halt** (`Target_CortexM_Os.c`):
   - Implements `Os_Implementation_DisableAllInterrupts` / `Os_Implementation_EnableAllInterrupts` (strictly non-nesting), `Os_Implementation_SuspendAllInterrupts` / `Os_Implementation_ResumeAllInterrupts` (unified with `SchM`), `Os_Implementation_SuspendOSInterrupts` / `Os_Implementation_ResumeOSInterrupts` (`BASEPRI`-based without lowering an already stricter nonzero `BASEPRI`), and `Os_Implementation_ShutdownOS` (plus direct AUTOSAR OS wrappers when `AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=ON`).
   - Complies with AUTOSAR CP R24-11 `SWS_Os_00425`: quiesces core interrupts/SysTick/PendSV, invokes `ShutdownHook(Error)` at most once, unconditionally re-disables all interrupts (`PRIMASK = 1`) after `ShutdownHook` returns, and enters a non-returning `wfi` halt loop.

## Concurrency & Exception Preconditions

- Normal Task, Category 1 ISR, and Category 2 ISR contexts may call `SchM_Enter_*` / `SchM_Exit_*` and OS interrupt services when idle or nested.
- **NMI and HardFault handlers are strictly forbidden** from calling `SchM_Enter_*` / `SchM_Exit_*` or OS interrupt services, because ARMv7-M `PRIMASK` does not mask NMI (`-2`) or HardFault (`-1`).
- Zero vendor SDK headers or silicon-specific registers are referenced; only architectural ARMv7-M core registers (`PRIMASK`, `BASEPRI`, `SYST_CSR` at `0xE000E010`, `SCB_ICSR` at `0xE000ED04`) are touched.
- Zero dependency on Autra's host `runtime/os/include/` (`Os_Types.h` or `Os_Version.h`): `Target_CortexM_Os.h` and `Target_CortexM_SchM.h` depend only on standard `Std_Types.h` (including `STATUSTYPEDEFINED`-guarded `StatusType`, `boolean`, and `uint32`), `Platform_Types.h`, `MemMap_Version.h`, `Os_MemMap.h`, and `Rte_MemMap.h`. Never mix Autra's host `runtime/os/include/` or vendor NOP OS stubs into a target firmware image alongside an external target OS.

## CMake Integration (External SDK / `Config-Only` Projects)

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
