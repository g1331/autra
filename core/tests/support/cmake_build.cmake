# Configure and build a generated ECU CMake package for native tests.
# Usage:
#   cmake -DPROJECT=<dir> -DBUILD=<dir> -DTARGET=<ecu_host_batch|ecu_probe>
#         -DCC=<compiler> [-DNINJA=<ninja>] [-DCONTROL=<file.c>]
#         [-DTEST_MODE=1] [-DSANITIZE=<kinds>] [-DCOVERAGE=1]
#         -P cmake_build.cmake -- [extra compiler/linker flags...]

if("${TARGET}" STREQUAL "ecu_host_batch" AND CONTROL)
  message(FATAL_ERROR "ecu_host_batch production builds do not accept a caller control source")
endif()

set(config_args -S "${PROJECT}" -B "${BUILD}" "-DCMAKE_C_COMPILER=${CC}")
if(NINJA)
  list(APPEND config_args -G Ninja "-DCMAKE_MAKE_PROGRAM=${NINJA}")
endif()
if(CONTROL)
  list(APPEND config_args "-DAUTRA_CONTROL_SOURCE=${CONTROL}")
endif()

set(c_flags "")
set(link_flags "")

if(TEST_MODE)
  list(APPEND c_flags "-DECU_TARGET_TESTS" "-DOS_HOST_FAILURE_TESTS")
endif()
if(SANITIZE)
  list(APPEND c_flags "-fsanitize=${SANITIZE}" "-fno-sanitize-recover=all" "-fno-omit-frame-pointer" "-g")
  list(APPEND link_flags "-fsanitize=${SANITIZE}")
endif()
if(COVERAGE)
  file(MAKE_DIRECTORY "${BUILD}")
  get_filename_component(tests_root "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)
  set(gcov_exit_src "${tests_root}/fixtures/os/gcov_exit.c")
  set(gcov_exit_obj "${BUILD}/gcov_exit.o")
  execute_process(
    COMMAND "${CC}" -std=c99 -O1 -c "${gcov_exit_src}" -o "${gcov_exit_obj}"
    RESULT_VARIABLE gcov_rc
  )
  if(NOT gcov_rc EQUAL 0)
    message(FATAL_ERROR "Failed to compile gcov_exit.c (${gcov_rc})")
  endif()
  list(APPEND c_flags "-fprofile-instr-generate" "-fprofile-update=atomic" "-fcoverage-mapping")
  list(APPEND link_flags "-fprofile-instr-generate" "-Wl,--wrap=_exit" "${gcov_exit_obj}")
endif()

# Collect any extra flags appended after `--`.
set(after_sep FALSE)
math(EXPR last_arg "${CMAKE_ARGC} - 1")
foreach(idx RANGE 0 ${last_arg})
  set(arg "${CMAKE_ARGV${idx}}")
  if(after_sep)
    if(arg MATCHES "^-Wl,")
      list(APPEND link_flags "${arg}")
    elseif(arg MATCHES "^(-fsanitize=|-fprofile-instr-generate)")
      list(APPEND c_flags "${arg}")
      list(APPEND link_flags "${arg}")
    else()
      list(APPEND c_flags "${arg}")
    endif()
  elseif(arg STREQUAL "--")
    set(after_sep TRUE)
  endif()
endforeach()

if(c_flags)
  list(JOIN c_flags " " c_flags_str)
  list(APPEND config_args "-DCMAKE_C_FLAGS=${c_flags_str}")
endif()
if(link_flags)
  list(JOIN link_flags " " link_flags_str)
  list(APPEND config_args "-DCMAKE_EXE_LINKER_FLAGS=${link_flags_str}")
endif()

execute_process(
  COMMAND "${CMAKE_COMMAND}" ${config_args}
  RESULT_VARIABLE rc
)
if(NOT rc EQUAL 0)
  message(FATAL_ERROR "CMake configure failed (${rc})")
endif()

execute_process(
  COMMAND "${CMAKE_COMMAND}" --build "${BUILD}" --target "${TARGET}" --parallel
  RESULT_VARIABLE rc
)
if(NOT rc EQUAL 0)
  message(FATAL_ERROR "CMake build failed (${rc})")
endif()
