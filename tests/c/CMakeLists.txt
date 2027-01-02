cmake_minimum_required(VERSION 3.20)
project(autra_c_tests LANGUAGES C)

set(CMAKE_C_STANDARD 99)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(WIN32)
    add_compile_definitions(_CRT_SECURE_NO_WARNINGS)
endif()

if(MSVC)
    add_compile_options(/W4 /WX)
else()
    add_compile_options(-Wall -Wextra -Werror)
endif()

get_filename_component(repo "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
option(AUTRA_FULL_COVERAGE "Run the complete Linux C coverage workflow" OFF)
if(AUTRA_FULL_COVERAGE)
    enable_testing()
    set(lcov "${repo}/build/c-tests/coverage/lcov.info")
    set(report "${repo}/build/c-coverage-full/report")
    if(WIN32)
        set(linux_runner wsl.exe -d Ubuntu-24.04 --exec)
    endif()
    add_custom_target(coverage-prepare
        COMMAND "${CMAKE_COMMAND}" -E rm -f "${lcov}" "${report}/coverage.json"
        VERBATIM)
    add_test(NAME ci_c_coverage
        COMMAND ${linux_runner} bash tests/c/coverage-full.sh
        WORKING_DIRECTORY "${repo}")
    add_custom_target(coverage-report
        COMMAND "${CMAKE_COMMAND}" -E env "PYTHONPATH=${repo}/tools/python/src"
            python -m autosar_tooling.c_coverage_local export "${report}"
        WORKING_DIRECTORY "${repo}"
        VERBATIM USES_TERMINAL)
    return()
endif()
set(bsw "${repo}/runtime/bsw")
set(mcal "${repo}/runtime/mcal")
set(common "${repo}/runtime/common/include")
set(ecu "${repo}/runtime/ecu")
set(host "${repo}/runtime/host")
set(os "${repo}/runtime/os")
set(freertos "${repo}/third_party/freertos")
set(unity "${repo}/third_party/unity/src")

# Compile every BSW and MCAL module for clangd. The linker pulls only the modules
# exercised by each test from this archive.
file(GLOB bsw_sources CONFIGURE_DEPENDS "${bsw}/*/*/src/*.c")
file(GLOB mcal_sources CONFIGURE_DEPENDS "${mcal}/*/src/*.c")
file(GLOB module_includes CONFIGURE_DEPENDS
    "${bsw}/*/*/include"
    "${mcal}/*/include"
)
add_library(bsw_reference STATIC ${bsw_sources} ${mcal_sources}
    "${host}/src/Fls_HostSector.c")
target_include_directories(bsw_reference PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/fixtures"
    "${common}"
    ${module_includes}
    "${ecu}/include"
    "${ecu}/src"
    "${host}/include"
    "${os}/include"
)

# Export compile commands at configure time without adding OS and ECU objects to
# the default Unity build. CI compiles this target separately with warnings as errors.
if(WIN32 OR UNIX)
    if(WIN32)
        set(os_host "${os}/src/host/windows")
        set(kernel_port "${freertos}/portable/MSVC-MingW")
    else()
        set(os_host "${os}/src/host/linux")
        set(kernel_port "${freertos}/portable/ThirdParty/GCC/Posix")
    endif()
    file(GLOB runtime_ide_sources CONFIGURE_DEPENDS
        "${ecu}/src/*.c"
        "${host}/src/*.c"
        "${os}/src/*.c"
        "${os}/src/host/common/*.c"
        "${os_host}/*.c"
    )
    add_library(runtime_ide_index OBJECT EXCLUDE_FROM_ALL ${runtime_ide_sources})
    target_link_libraries(runtime_ide_index PRIVATE bsw_reference)
    target_compile_definitions(runtime_ide_index PRIVATE AUTRA_HOST_FIM=1)
    target_include_directories(runtime_ide_index PRIVATE
        "${bsw}/comm/CanTp/src"
        "${bsw}/comm/Com/src"
        "${bsw}/comm/ComM/src"
        "${bsw}/diag/Det/src"
        "${mcal}/Can/src"
        "${os}"
        "${os}/include"
        "${os}/src"
        "${os}/src/host/common"
        "${os_host}"
        "${freertos}/include"
        "${kernel_port}"
    )
    if(UNIX)
        target_include_directories(runtime_ide_index PRIVATE "${kernel_port}/utils")
        target_compile_options(runtime_ide_index PRIVATE -pthread)
    endif()
    if(NOT MSVC)
        target_compile_options(runtime_ide_index PRIVATE -fexceptions)
    endif()
endif()

file(GLOB fuzz_ide_sources CONFIGURE_DEPENDS "${repo}/fuzz/c/*.c")
add_library(fuzz_ide_index OBJECT EXCLUDE_FROM_ALL ${fuzz_ide_sources})
target_link_libraries(fuzz_ide_index PRIVATE bsw_reference)
# The real replay executable selects its driver at link time.
set_source_files_properties("${repo}/fuzz/c/replay.c" PROPERTIES
    COMPILE_DEFINITIONS FUZZ_ENTRY=CanTpFuzz_TestOneInput)

add_library(unity STATIC "${unity}/unity.c")
target_include_directories(unity PUBLIC "${unity}")

enable_testing()
option(AUTRA_COVERAGE_BUILD "Build the instrumented Unity executables for CMake Tools" OFF)
if(NOT AUTRA_COVERAGE_BUILD)
    configure_file(coverage.cmake "${CMAKE_CURRENT_BINARY_DIR}/coverage.cmake" COPYONLY)
    set_property(DIRECTORY APPEND PROPERTY TEST_INCLUDE_FILES "${CMAKE_CURRENT_BINARY_DIR}/coverage.cmake")
    add_custom_target(coverage-reset
        COMMAND "${CMAKE_COMMAND}" -E rm -f "${CMAKE_CURRENT_BINARY_DIR}/coverage/active"
        VERBATIM)
    foreach(action IN ITEMS prepare report)
        add_custom_target(coverage-${action}
            COMMAND "${CMAKE_COMMAND}" -E env "PYTHONPATH=${repo}/tools/python/src"
                python -m autosar_tooling.c_coverage_local ${action} "${CMAKE_CURRENT_BINARY_DIR}/coverage"
            WORKING_DIRECTORY "${repo}"
            VERBATIM USES_TERMINAL)
    endforeach()
endif()
file(GLOB crc_sources CONFIGURE_DEPENDS "${bsw}/mem/Crc/src/*.c")
foreach(suite IN ITEMS crc crc_runtime)
    add_executable(test_${suite} test_crc.c ${crc_sources})
    target_include_directories(test_${suite} PRIVATE fixtures "${common}" "${bsw}/mem/Crc/include")
    target_link_libraries(test_${suite} PRIVATE unity)
    add_test(NAME ${suite} COMMAND test_${suite})
endforeach()
target_compile_definitions(test_crc_runtime PRIVATE CRC_TEST_MODE=CRC_RUNTIME)

add_executable(test_e2e test_e2e.c)
target_link_libraries(test_e2e PRIVATE bsw_reference unity)
add_test(NAME e2e COMMAND test_e2e)

add_executable(test_det test_det.c)
target_include_directories(test_det PRIVATE "${bsw}/diag/Det/src")
target_link_libraries(test_det PRIVATE bsw_reference unity)
add_test(NAME det COMMAND test_det)

add_executable(test_lsdur test_lsdur.c)
target_link_libraries(test_lsdur PRIVATE bsw_reference unity)
add_test(NAME lsdur COMMAND test_lsdur)

find_package(Threads REQUIRED)
add_executable(test_bswm test_bswm.c)
target_link_libraries(test_bswm PRIVATE bsw_reference unity Threads::Threads)
add_test(NAME bswm COMMAND test_bswm)

add_executable(test_nm test_nm.c)
target_link_libraries(test_nm PRIVATE bsw_reference unity)
add_test(NAME nm COMMAND test_nm)
add_executable(test_nm_callout test_nm.c "${bsw}/comm/Nm/src/Nm.c")
target_compile_definitions(test_nm_callout PRIVATE NM_CAR_WAKE_UP_CALLOUT_ENABLED=STD_ON NM_CAR_WAKE_UP_CALLOUT=Test_CarWakeUp)
target_link_libraries(test_nm_callout PRIVATE bsw_reference unity)
add_test(NAME nm_callout COMMAND test_nm_callout)
foreach(provider IN ITEMS CANNM OSEKNM)
    add_executable(test_nm_passive_${provider} test_nm.c "${bsw}/comm/Nm/src/Nm.c")
    target_compile_definitions(test_nm_passive_${provider} PRIVATE ${provider}_PASSIVE_MODE_ENABLED=STD_ON)
    target_link_libraries(test_nm_passive_${provider} PRIVATE bsw_reference unity)
    add_test(NAME nm_passive_${provider} COMMAND test_nm_passive_${provider})
endforeach()
add_library(nm_minimal OBJECT test_nm_minimal.c "${bsw}/comm/Nm/src/Nm.c" "${bsw}/comm/CanNm/src/CanNm.c")
target_include_directories(nm_minimal BEFORE PRIVATE fixtures/nm_minimal)
target_link_libraries(nm_minimal PRIVATE bsw_reference)
if(UNIX)
    add_executable(test_nm_partition test_nm_partition.c "${bsw}/comm/Nm/src/Nm.c" "${bsw}/comm/CanNm/src/CanNm.c")
    target_compile_definitions(test_nm_partition PRIVATE NM_DEV_ERROR_DETECT=STD_OFF CANNM_DEV_ERROR_DETECT=STD_OFF)
    target_link_libraries(test_nm_partition PRIVATE bsw_reference unity Threads::Threads)
    add_test(NAME nm_partition COMMAND test_nm_partition)
endif()
add_executable(test_cansm test_cansm.c)
target_link_libraries(test_cansm PRIVATE bsw_reference unity)
add_test(NAME cansm COMMAND test_cansm)
add_executable(test_cannm test_cannm.c)
target_link_libraries(test_cannm PRIVATE bsw_reference unity)
add_test(NAME cannm COMMAND test_cannm)

add_executable(test_oseknm test_oseknm.c)
target_link_libraries(test_oseknm PRIVATE bsw_reference unity)
add_test(NAME oseknm COMMAND test_oseknm)

add_executable(test_cantp test_cantp.c)
target_link_libraries(test_cantp PRIVATE bsw_reference unity)
add_test(NAME cantp COMMAND test_cantp)

add_executable(test_canif test_canif.c)
target_link_libraries(test_canif PRIVATE bsw_reference unity)
add_test(NAME canif COMMAND test_canif)

add_executable(test_com test_com.c)
target_include_directories(test_com PRIVATE "${bsw}/comm/Com/src")
target_link_libraries(test_com PRIVATE bsw_reference unity)
add_test(NAME com COMMAND test_com)

add_executable(test_fls test_fls.c)
target_link_libraries(test_fls PRIVATE bsw_reference unity)
file(MAKE_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fls")
add_test(NAME fls COMMAND test_fls WORKING_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fls")

add_executable(test_fls_verify test_fls_verify.c "${mcal}/Fls/src/Fls.c" "${host}/src/Fls_HostSector.c")
target_compile_definitions(test_fls_verify PRIVATE
    FLS_ERASE_VERIFICATION_ENABLED=STD_ON
    FLS_WRITE_VERIFICATION_ENABLED=STD_ON)
target_include_directories(test_fls_verify PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/fixtures"
    "${common}"
    ${module_includes}
    "${host}/include")
target_link_libraries(test_fls_verify PRIVATE unity)
add_test(NAME fls_verify COMMAND test_fls_verify)

add_executable(test_memif test_memif.c)
target_link_libraries(test_memif PRIVATE bsw_reference unity)
add_test(NAME memif COMMAND test_memif)

add_executable(test_memacc test_memacc.c)
target_link_libraries(test_memacc PRIVATE bsw_reference unity)
add_test(NAME memacc COMMAND test_memacc)

add_executable(test_gpt test_gpt.c)
target_link_libraries(test_gpt PRIVATE bsw_reference unity)
add_test(NAME gpt COMMAND test_gpt)

add_executable(test_ecum test_ecum.c)
target_link_libraries(test_ecum PRIVATE bsw_reference unity)
add_test(NAME ecum COMMAND test_ecum)

add_executable(test_wdg_stack test_wdg_stack.c)
target_link_libraries(test_wdg_stack PRIVATE bsw_reference unity)
add_test(NAME wdg_stack COMMAND test_wdg_stack)

add_executable(test_cantrcv test_cantrcv.c "${host}/src/CanTrcv_Host.c")
target_link_libraries(test_cantrcv PRIVATE bsw_reference unity)
add_test(NAME cantrcv COMMAND test_cantrcv)

add_executable(test_dio test_dio.c "${host}/src/Dio_Host.c")
target_link_libraries(test_dio PRIVATE bsw_reference unity)
add_test(NAME dio COMMAND test_dio)

add_executable(test_adc test_adc.c "${host}/src/Adc_Host.c")
target_link_libraries(test_adc PRIVATE bsw_reference unity)
add_test(NAME adc COMMAND test_adc)

add_executable(test_pwm test_pwm.c "${host}/src/Pwm_Host.c")
target_link_libraries(test_pwm PRIVATE bsw_reference unity)
add_test(NAME pwm COMMAND test_pwm)

add_executable(test_iohwab test_iohwab.c "${host}/src/Dio_Host.c" "${host}/src/Adc_Host.c" "${host}/src/Pwm_Host.c")
target_link_libraries(test_iohwab PRIVATE bsw_reference unity)
add_test(NAME iohwab COMMAND test_iohwab)

add_executable(test_lin test_lin.c "${host}/src/Lin_Host.c")
target_link_libraries(test_lin PRIVATE bsw_reference unity)
add_test(NAME lin COMMAND test_lin)

add_executable(test_lintrcv test_lintrcv.c "${host}/src/LinTrcv_Host.c")
target_link_libraries(test_lintrcv PRIVATE bsw_reference unity)
add_test(NAME lintrcv COMMAND test_lintrcv)

add_executable(test_linif test_linif.c "${host}/src/Lin_Host.c")
target_link_libraries(test_linif PRIVATE bsw_reference unity)
add_test(NAME linif COMMAND test_linif)

add_executable(test_linsm test_linsm.c)
target_link_libraries(test_linsm PRIVATE bsw_reference unity)
add_test(NAME linsm COMMAND test_linsm)

add_executable(test_fee test_fee.c)
target_link_libraries(test_fee PRIVATE bsw_reference unity)
file(MAKE_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fee")
add_test(NAME fee COMMAND test_fee WORKING_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fee")

# The polling fallback must not hide a lost inline completion.
add_executable(test_fee_notification test_fee.c "${bsw}/mem/Fee/src/Fee.c")
target_compile_definitions(test_fee_notification PRIVATE FEE_POLLING_MODE=STD_OFF)
target_link_libraries(test_fee_notification PRIVATE bsw_reference unity)
file(MAKE_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fee_notification")
add_test(NAME fee_notification COMMAND test_fee_notification
    WORKING_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fee_notification")

add_executable(test_nvm test_nvm.c)
target_link_libraries(test_nvm PRIVATE bsw_reference unity)
add_test(NAME nvm COMMAND test_nvm)

add_executable(test_diagnostics test_diagnostics.c)
target_link_libraries(test_diagnostics PRIVATE bsw_reference unity)
add_test(NAME diagnostics COMMAND test_diagnostics)

add_executable(test_dem_writes test_dem_writes.c)
target_link_libraries(test_dem_writes PRIVATE bsw_reference unity)
add_test(NAME dem_writes COMMAND test_dem_writes)

add_executable(test_pdur test_pdur.c "${bsw}/comm/PduR/src/PduR.c")
target_compile_definitions(test_pdur PRIVATE ECU_CDD_TX_ENABLED=STD_ON)
target_link_libraries(test_pdur PRIVATE bsw_reference unity)
add_test(NAME pdur COMMAND test_pdur)

add_executable(test_routing test_routing.c)
target_link_libraries(test_routing PRIVATE bsw_reference unity)
add_test(NAME routing COMMAND test_routing)

add_executable(test_fim test_fim.c)
target_link_libraries(test_fim PRIVATE bsw_reference unity)
add_test(NAME fim COMMAND test_fim)

add_executable(test_fim_polling test_fim.c)
target_compile_definitions(test_fim_polling PRIVATE TEST_FIM_POLLING)
target_link_libraries(test_fim_polling PRIVATE bsw_reference unity)
add_test(NAME fim_polling COMMAND test_fim_polling)

add_executable(test_xcp test_xcp.c)
target_link_libraries(test_xcp PRIVATE bsw_reference unity)
add_test(NAME xcp COMMAND test_xcp)

# Override just the module under test. The reference archive supplies its dependencies.
function(add_diag_det_off module suite)
    string(TOUPPER "${module}" prefix)
    string(TOLOWER "${module}_det_off" name)
    add_executable(test_${name} test_${suite}.c "${bsw}/diag/${module}/src/${module}.c")
    target_compile_definitions(test_${name} PRIVATE ${prefix}_DEV_ERROR_DETECT=STD_OFF)
    target_link_libraries(test_${name} PRIVATE bsw_reference unity)
    add_test(NAME ${name} COMMAND test_${name})
endfunction()
add_diag_det_off(Xcp xcp)
add_diag_det_off(Dem diagnostics)

add_executable(test_xcp_header test_xcp_header.c)
target_link_libraries(test_xcp_header PRIVATE bsw_reference unity)
add_test(NAME xcp_header COMMAND test_xcp_header)

add_executable(test_cortex_m_port
    test_cortex_m_port.c
    "${repo}/runtime/ports/cortex-m/src/Target_CortexM_SchM.c"
    "${repo}/runtime/ports/cortex-m/src/Target_CortexM_SchM_Areas.c"
    "${repo}/runtime/ports/cortex-m/src/Target_CortexM_Os.c"
)
target_compile_definitions(test_cortex_m_port PRIVATE
    TARGET_CORTEXM_HOST_MOCK=STD_ON
    TARGET_CORTEXM_OS_SHUTDOWN_LOOP_HOOK=STD_ON
)
target_include_directories(test_cortex_m_port PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/fixtures"
    "${common}"
    "${os}/include"
    "${repo}/runtime/ports/cortex-m/include"
    "${repo}/runtime/ports/cortex-m/src"
)
target_link_libraries(test_cortex_m_port PRIVATE unity)
add_test(NAME cortex_m_port COMMAND test_cortex_m_port)

# CTest checks the original executable dependency even when the test
# command is redirected to the instrumented binary (e.g. on a clean tree).
if(TARGET coverage-prepare)
    get_property(unity_tests DIRECTORY PROPERTY TESTS)
    foreach(suite IN LISTS unity_tests)
        add_dependencies(coverage-prepare test_${suite})
    endforeach()
endif()
