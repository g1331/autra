# Standard CMake cross-compilation toolchain for bare-metal ARM Cortex-M4/M7.
# Consumes arm-none-eabi-gcc and binutils from PATH without vendoring any third-party SDK.

set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_SYSTEM_PROCESSOR arm)
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)

set(AUTRA_ARM_CPU "cortex-m4" CACHE STRING "Target Cortex-M CPU (cortex-m4 or cortex-m7)")
if(NOT AUTRA_ARM_CPU STREQUAL "cortex-m4" AND NOT AUTRA_ARM_CPU STREQUAL "cortex-m7")
    message(FATAL_ERROR "Unsupported AUTRA_ARM_CPU='${AUTRA_ARM_CPU}'; expected cortex-m4 or cortex-m7")
endif()

find_program(ARM_NONE_EABI_GCC NAMES arm-none-eabi-gcc REQUIRED)
find_program(ARM_NONE_EABI_AR NAMES arm-none-eabi-ar REQUIRED)
find_program(ARM_NONE_EABI_OBJCOPY NAMES arm-none-eabi-objcopy REQUIRED)
find_program(ARM_NONE_EABI_OBJDUMP NAMES arm-none-eabi-objdump REQUIRED)
find_program(ARM_NONE_EABI_SIZE NAMES arm-none-eabi-size REQUIRED)

set(CMAKE_C_COMPILER "${ARM_NONE_EABI_GCC}")
set(CMAKE_AR "${ARM_NONE_EABI_AR}")
set(CMAKE_OBJCOPY "${ARM_NONE_EABI_OBJCOPY}")
set(CMAKE_OBJDUMP "${ARM_NONE_EABI_OBJDUMP}")
set(CMAKE_SIZE "${ARM_NONE_EABI_SIZE}")

set(AUTRA_ARM_COMMON_FLAGS
    "-mcpu=${AUTRA_ARM_CPU} -mthumb -mfloat-abi=soft -ffunction-sections -fdata-sections -fno-common -fomit-frame-pointer"
)

set(CMAKE_C_FLAGS_INIT "${AUTRA_ARM_COMMON_FLAGS}")
set(CMAKE_EXE_LINKER_FLAGS_INIT "-mcpu=${AUTRA_ARM_CPU} -mthumb -mfloat-abi=soft -Wl,--gc-sections")

set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
