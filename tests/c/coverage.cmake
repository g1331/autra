# CMake Tools runs the same CTest selection between its two coverage hooks.
# Keep ordinary test commands intact, including their debugger entry points.
set(coverage_dir "${CMAKE_CURRENT_LIST_DIR}/coverage")
if(EXISTS "${coverage_dir}/active")
    function(add_test name binary)
        get_filename_component(exe "${binary}" NAME)
        _add_test("${name}" "${coverage_dir}/${exe}" ${ARGN})
        set_tests_properties("${name}" PROPERTIES
            ENVIRONMENT "LLVM_PROFILE_FILE=${coverage_dir}/${exe}.%p.profraw")
    endfunction()
endif()
