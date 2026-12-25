# Reusable CMake library definition for Autra's generic ARMv7-M Cortex-M target port.
#
# Consumers may either `include(path/to/runtime/ports/cortex-m/autra_target_cortex_m.cmake)`
# or `add_subdirectory(path/to/runtime/ports/cortex-m <build_dir>)`.
#
# Optional caller-supplied CMake variables (set before including/adding):
#   AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS  Include directories providing Platform_Types.h,
#                                        Std_Types.h, Os_MemMap.h, Rte_MemMap.h
#   AUTRA_CORTEXM_ENABLE_SHUTDOWN_LOOP_HOOK  ON only for test/probe ELFs inspecting ShutdownOS
#   AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS    ON (default) to emit direct OS wrappers alongside Os_Implementation_*
#   AUTRA_CORTEXM_PROVIDE_OS_HEADER      OFF (default); ON to export isolated standard Os.h declaring the
#                                        7 interrupt control and ShutdownOS wrappers
#   AUTRA_CORTEXM_CAT2_BASEPRI           Override SuspendOSInterrupts BASEPRI threshold (default 0x40u)
#   AUTRA_EXTERNAL_MCAL_AR_MINOR         Optional exact external MCAL AUTOSAR minor release (empty, 4, or 7)

if(TARGET autra_target_cortex_m)
    return()
endif()

option(AUTRA_CORTEXM_ENABLE_SHUTDOWN_LOOP_HOOK
    "Enable halt-loop observer callback inside ShutdownOS (test/probe images only)"
    OFF
)
option(AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS
    "Emit direct AUTOSAR OS wrapper symbols alongside Os_Implementation_* entry points"
    ON
)
option(AUTRA_CORTEXM_PROVIDE_OS_HEADER
    "Export standard Os.h declaring Cortex-M OS interrupt/ShutdownOS wrappers"
    OFF
)
if(AUTRA_CORTEXM_PROVIDE_OS_HEADER AND NOT AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS)
    message(FATAL_ERROR "AUTRA_CORTEXM_PROVIDE_OS_HEADER=ON requires AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=ON")
endif()
if(NOT DEFINED AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS)
    set(AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS "" CACHE STRING
        "Include directories supplying AUTOSAR Platform/Std/Os/Rte_MemMap headers"
    )
endif()
if(NOT DEFINED AUTRA_CORTEXM_CAT2_BASEPRI)
    set(AUTRA_CORTEXM_CAT2_BASEPRI "" CACHE STRING
        "Optional BASEPRI mask threshold override for SuspendOSInterrupts (e.g. 0x40u)"
    )
endif()

set(_autra_cortexm_root "${CMAKE_CURRENT_LIST_DIR}")

add_library(autra_target_cortex_m STATIC
    "${_autra_cortexm_root}/src/Target_CortexM_SchM.c"
    "${_autra_cortexm_root}/src/Target_CortexM_SchM_Areas.c"
    "${_autra_cortexm_root}/src/Target_CortexM_Os.c"
)

target_include_directories(autra_target_cortex_m
    PUBLIC
        "${_autra_cortexm_root}/include"
        ${AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS}
    PRIVATE
        "${_autra_cortexm_root}/src"
)

target_compile_features(autra_target_cortex_m PRIVATE c_std_99)

if(AUTRA_CORTEXM_ENABLE_SHUTDOWN_LOOP_HOOK)
    target_compile_definitions(autra_target_cortex_m PRIVATE
        TARGET_CORTEXM_OS_SHUTDOWN_LOOP_HOOK=STD_ON
    )
endif()

if(NOT AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS)
    target_compile_definitions(autra_target_cortex_m PRIVATE
        TARGET_CORTEXM_PROVIDE_OS_WRAPPERS=STD_OFF
    )
endif()

if(AUTRA_CORTEXM_CAT2_BASEPRI)
    target_compile_definitions(autra_target_cortex_m PUBLIC
        "TARGET_CORTEXM_OS_CAT2_BASEPRI=${AUTRA_CORTEXM_CAT2_BASEPRI}"
    )
endif()

if(DEFINED AUTRA_EXTERNAL_MCAL_AR_MINOR AND NOT "${AUTRA_EXTERNAL_MCAL_AR_MINOR}" STREQUAL "")
    if(NOT ("${AUTRA_EXTERNAL_MCAL_AR_MINOR}" STREQUAL "4" OR "${AUTRA_EXTERNAL_MCAL_AR_MINOR}" STREQUAL "7"))
        message(FATAL_ERROR "AUTRA_EXTERNAL_MCAL_AR_MINOR must be empty (strict R24-11 4.10), exact 4 (AUTOSAR R4.4), or exact 7 (AUTOSAR R21-11 4.7); got '${AUTRA_EXTERNAL_MCAL_AR_MINOR}'")
    endif()
    target_compile_definitions(autra_target_cortex_m PUBLIC
        "AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION=${AUTRA_EXTERNAL_MCAL_AR_MINOR}U"
    )
endif()

if(AUTRA_CORTEXM_PROVIDE_OS_HEADER)
    target_include_directories(autra_target_cortex_m
        PUBLIC
            "${_autra_cortexm_root}/include/os-wrappers"
    )
    add_library(autra_target_cortex_m_os_header INTERFACE)
    target_include_directories(autra_target_cortex_m_os_header
        INTERFACE
            "${_autra_cortexm_root}/include/os-wrappers"
            "${_autra_cortexm_root}/include"
    )
    if(DEFINED AUTRA_EXTERNAL_MCAL_AR_MINOR AND NOT "${AUTRA_EXTERNAL_MCAL_AR_MINOR}" STREQUAL "")
        target_compile_definitions(autra_target_cortex_m_os_header
            INTERFACE
                "AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION=${AUTRA_EXTERNAL_MCAL_AR_MINOR}U"
        )
    endif()
endif()

if(NOT MSVC)
    target_compile_options(autra_target_cortex_m PRIVATE
        -std=c99
        -Wall
        -Wextra
        -Werror
    )
endif()

if(CMAKE_C_COMPILER_ID STREQUAL "GNU")
    target_compile_options(autra_target_cortex_m PRIVATE
        -fno-tree-loop-distribute-patterns
    )
endif()
