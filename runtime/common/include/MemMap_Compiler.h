/** @file Section placement for the native ECU toolchains. */
#ifndef MEMMAP_COMPILER_H
#define MEMMAP_COMPILER_H

/* === Includes =========================================================== */
#include "MemMap_Version.h"

/* === Public Macros ====================================================== */
#if defined(_MSC_VER)
/** Place a function in an executable section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_CODE(section_name) __declspec(code_seg(section_name))
/** Place constant data in a read-only section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_CONST(section_name) \
    __pragma(section(section_name, read)) __declspec(allocate(section_name))
/** Place writable data in a data section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_DATA(section_name) \
    __pragma(section(section_name, read, write)) __declspec(allocate(section_name))
/** Select the compiler placement for a thread-local object.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_TLS(section_name) /* __declspec(thread) supplies PE TLS storage. */
/** Place and align the writable vector table.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_VECTOR(section_name) MEMMAP_DATA(section_name) __declspec(align(8))
#else
/** Place a function in an executable section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_CODE(section_name)   __attribute__((section(section_name)))
/** Place constant data in a read-only section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_CONST(section_name)  __attribute__((section(section_name)))
/** Place writable data in a data section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_DATA(section_name)   __attribute__((section(section_name)))
/** Select the compiler placement for a thread-local object.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_TLS(section_name)    __attribute__((section(section_name)))
/** Place and align the writable vector table.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_VECTOR(section_name) __attribute__((section(section_name), aligned(8)))
#endif

#endif
