cmake_minimum_required(VERSION 3.20)
project(autra_baremetal_probe LANGUAGES C)

set(CMAKE_C_STANDARD 99)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

get_filename_component(AUTRA_REPO_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../.." ABSOLUTE)
set(AUTRA_GENDATA_DIR "" CACHE PATH "Optional exported Config-Only GenData directory")

option(AUTRA_OSEKNM_PROBE "Run the generated OsekNm protocol probe" OFF)

set(bsw_root "${AUTRA_REPO_ROOT}/runtime/bsw")
set(mcal_root "${AUTRA_REPO_ROOT}/runtime/mcal")
set(common_include "${AUTRA_REPO_ROOT}/runtime/common/include")
set(ecu_include "${AUTRA_REPO_ROOT}/runtime/ecu/include")
set(ecu_src "${AUTRA_REPO_ROOT}/runtime/ecu/src")
set(host_include "${AUTRA_REPO_ROOT}/runtime/host/include")
set(os_include "${AUTRA_REPO_ROOT}/runtime/os/include")
set(cortex_m_port_dir "${AUTRA_REPO_ROOT}/runtime/ports/cortex-m")
set(c_fixtures "${AUTRA_REPO_ROOT}/tests/c/fixtures")
set(cortex_m_include "${CMAKE_CURRENT_SOURCE_DIR}/include")

# Stage runtime/common/include headers excluding x64 Platform_Types.h so
# `#include "Platform_Types.h"` inside Std_Types.h always resolves to the
# 32-bit Cortex-M override in tests/baremetal/cortex-m/include/.
set(staged_common_include "${CMAKE_CURRENT_BINARY_DIR}/staged_common_include")
file(MAKE_DIRECTORY "${staged_common_include}")
file(GLOB common_headers CONFIGURE_DEPENDS "${common_include}/*.h")
foreach(hdr IN LISTS common_headers)
    get_filename_component(hdr_name "${hdr}" NAME)
    if(NOT hdr_name STREQUAL "Platform_Types.h")
        configure_file("${hdr}" "${staged_common_include}/${hdr_name}" COPYONLY)
    endif()
endforeach()

file(GLOB bsw_sources CONFIGURE_DEPENDS "${bsw_root}/*/*/src/*.c")
file(GLOB mcal_sources CONFIGURE_DEPENDS "${mcal_root}/*/src/*.c")
file(GLOB module_includes CONFIGURE_DEPENDS
    "${bsw_root}/*/*/include"
    "${mcal_root}/*/include"
)

# 1. Full 24 BSW + 8 MCAL bare-metal cross-compilation archive for per-module Flash/RAM
#    budgeting and mechanical zero POSIX/Win32 host-header verification.
add_library(autra_bsw_mcal_stack STATIC ${bsw_sources} ${mcal_sources})
target_include_directories(autra_bsw_mcal_stack PUBLIC
    "${cortex_m_include}"
    "${c_fixtures}"
    "${staged_common_include}"
    ${module_includes}
    "${ecu_include}"
    "${ecu_src}"
    "${host_include}"
    "${os_include}"
)
target_compile_options(autra_bsw_mcal_stack PRIVATE
    -std=c99
    -Wall
    -Wextra
    -Werror
    -Os
)

# 2. Optional live Config-Only (GenData) integration via PR #985's autra_gendata.cmake seam.
if(AUTRA_GENDATA_DIR)
    if(NOT EXISTS "${AUTRA_GENDATA_DIR}/autra_gendata.cmake")
        message(FATAL_ERROR "AUTRA_GENDATA_DIR missing autra_gendata.cmake: ${AUTRA_GENDATA_DIR}")
    endif()
    set(AUTRA_EXTERNAL_SDK_DIR "${CMAKE_CURRENT_SOURCE_DIR}" CACHE PATH "" FORCE)
    set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS "${cortex_m_include}" CACHE STRING "" FORCE)
    set(AUTRA_BSW_INCLUDE_DIRS
        "${staged_common_include}"
        ${module_includes}
        "${bsw_root}/comm/Com/src"
        "${host_include}"
        "${os_include}"
        CACHE STRING "" FORCE
    )
    include("${AUTRA_GENDATA_DIR}/autra_gendata.cmake")
    target_compile_options(autra_gendata PRIVATE -Os)
    add_library(autra_gendata_archive STATIC $<TARGET_OBJECTS:autra_gendata>)
endif()

# 3. Link Autra's generic Apache-2.0 Cortex-M target port (unified PRIMASK nested SchM
#    covering all 33/33 BSW/MCAL exclusive areas + SWS_Os_00425 ShutdownOS halt).
set(AUTRA_CORTEXM_EXTERNAL_INCLUDE_DIRS
    "${cortex_m_include}"
    "${c_fixtures}"
    "${staged_common_include}"
    "${os_include}"
    CACHE STRING "" FORCE
)
set(AUTRA_CORTEXM_ENABLE_SHUTDOWN_LOOP_HOOK ON CACHE BOOL "" FORCE)
include("${cortex_m_port_dir}/autra_target_cortex_m.cmake")
target_compile_options(autra_target_cortex_m PRIVATE -Os)

# 4. Runnable bare-metal Cortex-M4/M7 QEMU preemption, SchM & ShutdownOS halt probe ELF + map.
set(probe_main src/probe_main.c)
if(AUTRA_OSEKNM_PROBE)
    set(probe_main src/oseknm_probe.c src/oseknm_stubs.c)
    set(generated_include ${AUTRA_GENDATA_INCLUDE_DIRS}
        ${AUTRA_GENDATA_MCAL_FALLBACK_INCLUDE_DIRS}
        ${AUTRA_GENDATA_PLATFORM_FALLBACK_INCLUDE_DIRS}
        ${AUTRA_GENDATA_OS_FALLBACK_INCLUDE_DIRS})
    if(NOT EXISTS "${AUTRA_GENDATA_DIR}/generated/include/OsekNm_Cfg.h")
        message(FATAL_ERROR "OsekNm probe requires OsekNm Config-Only GenData")
    endif()
    # Source includes precede the fixture defaults in the full budget archive.
    foreach(module IN ITEMS CanIf LSduR CanSM ComM Nm OsekNm)
        set_property(SOURCE "${bsw_root}/comm/${module}/src/${module}.c"
            PROPERTY INCLUDE_DIRECTORIES "${generated_include}")
    endforeach()
    target_include_directories(autra_target_cortex_m BEFORE PRIVATE "${generated_include}")
    target_compile_options(autra_gendata PRIVATE -Werror)
endif()
add_executable(autra_baremetal_probe.elf
    src/startup.c
    src/cortex_m_port.c
    src/baremetal_stubs.c
    ${probe_main}
)
if(AUTRA_OSEKNM_PROBE)
    target_include_directories(autra_baremetal_probe.elf BEFORE PRIVATE
        ${generated_include} "${AUTRA_GENDATA_DIR}/generated/probe" "${bsw_root}/comm/ComM/src")
    # Observe OsekNm callbacks and forward each one to the real Nm implementation.
    set_property(SOURCE "${bsw_root}/comm/OsekNm/src/OsekNm.c" APPEND PROPERTY COMPILE_DEFINITIONS
        Nm_NetworkMode=Probe_NetworkMode
        Nm_PrepareBusSleepMode=Probe_PrepareBusSleepMode
        Nm_BusSleepMode=Probe_BusSleepMode)
endif()
target_include_directories(autra_baremetal_probe.elf PRIVATE
    "${cortex_m_include}"
    "${CMAKE_CURRENT_SOURCE_DIR}/src"
    "${c_fixtures}"
    "${staged_common_include}"
    ${module_includes}
    "${bsw_root}/diag/Det/src"
    "${host_include}"
    "${os_include}"
)
target_compile_options(autra_baremetal_probe.elf PRIVATE
    -std=c99
    -Wall
    -Wextra
    -Werror
    -Os
)
set_source_files_properties(src/baremetal_stubs.c PROPERTIES
    COMPILE_OPTIONS "-fno-builtin"
)
set(probe_link_libs autra_bsw_mcal_stack)
if(TARGET autra_gendata_archive)
    list(APPEND probe_link_libs autra_gendata_archive)
    if(AUTRA_OSEKNM_PROBE)
        # Generated callback tables reference additional BSW entry points.
        list(APPEND probe_link_libs autra_bsw_mcal_stack)
    endif()
endif()
list(APPEND probe_link_libs autra_target_cortex_m gcc)
target_link_libraries(autra_baremetal_probe.elf PRIVATE ${probe_link_libs})

set(AUTRA_LINKER_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/mps2_an386.ld"
    CACHE FILEPATH "Linker script for bare-metal probe image"
)
if(NOT EXISTS "${AUTRA_LINKER_SCRIPT}")
    message(FATAL_ERROR "AUTRA_LINKER_SCRIPT does not exist: ${AUTRA_LINKER_SCRIPT}")
endif()
set(linker_script "${AUTRA_LINKER_SCRIPT}")
set_target_properties(autra_baremetal_probe.elf PROPERTIES
    LINK_DEPENDS "${linker_script}"
)
target_link_options(autra_baremetal_probe.elf PRIVATE
    "-T${linker_script}"
    "-Wl,-Map=${CMAKE_CURRENT_BINARY_DIR}/autra_baremetal_probe.map"
    "-Wl,--gc-sections"
    "-nostdlib"
)
