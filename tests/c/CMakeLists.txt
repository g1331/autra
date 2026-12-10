cmake_minimum_required(VERSION 3.20)
project(autra_c_tests LANGUAGES C)

set(CMAKE_C_STANDARD 99)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(MSVC)
    add_compile_options(/W4 /WX)
else()
    add_compile_options(-Wall -Wextra -Werror)
endif()

get_filename_component(repo "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
set(bsw "${repo}/runtime/bsw")
set(mcal "${repo}/runtime/mcal")
set(unity "${repo}/third_party/unity/src")

# Compile every BSW and MCAL module for clangd. The linker pulls only the modules
# exercised by each test from this archive.
file(GLOB bsw_sources CONFIGURE_DEPENDS "${bsw}/src/*.c")
file(GLOB mcal_sources CONFIGURE_DEPENDS "${mcal}/src/*.c")
add_library(bsw_reference STATIC ${bsw_sources} ${mcal_sources}
    "${repo}/runtime/host/src/Fls_HostSector.c")
target_include_directories(bsw_reference PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/fixtures"
    "${bsw}/include"
    "${mcal}/include"
    "${mcal}/src"
    "${repo}/runtime/ecu/include"
    "${repo}/runtime/ecu/src"
    "${repo}/runtime/host/include"
)

add_library(unity STATIC "${unity}/unity.c")
target_include_directories(unity PUBLIC "${unity}")

enable_testing()
add_executable(test_crc test_crc.c)
target_link_libraries(test_crc PRIVATE bsw_reference unity)
add_test(NAME crc COMMAND test_crc)

add_executable(test_cantp test_cantp.c)
target_link_libraries(test_cantp PRIVATE bsw_reference unity)
add_test(NAME cantp COMMAND test_cantp)

add_executable(test_fls test_fls.c)
target_link_libraries(test_fls PRIVATE bsw_reference unity)
file(MAKE_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fls")
add_test(NAME fls COMMAND test_fls WORKING_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/fls")
