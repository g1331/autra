/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemMap_Compiler.h
 *  @module    MemMap  (Common / Types)
 *  @brief     Section placement for the native ECU toolchains.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef MEMMAP_COMPILER_H
#define MEMMAP_COMPILER_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemMap_Version.h"

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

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
#define MEMMAP_CONST(section_name) /* MSVC uses the enclosing const_seg or default .rdata. */
/** Place writable data in a data section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_DATA(section_name) /* MSVC uses the enclosing data_seg or bss_seg. */
/** Emit a section pragma at a MemMap boundary on MSVC.
 * @param[in] directive A matched section push or pop.
 * @return Compiler section directive.
 * Preconditions: a valid MemMap request is active.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_MSVC_PRAGMA __pragma /**< Applies the directive at the START/STOP boundary. */
/** Place an object whose declaration uses a prefix attribute.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated writable memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_ALLOCATE(section_name) __pragma(section(section_name, read, write)) __declspec(allocate(section_name))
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
#define MEMMAP_VECTOR(section_name) MEMMAP_ALLOCATE(section_name) __declspec(align(8))
#else
/** Place a function in an executable section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_CODE(section_name)  __attribute__((section(section_name)))
/** Place constant data in a read-only section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_CONST(section_name) __attribute__((section(section_name)))
/** Place writable data in a data section.
 * @param[in] section_name Section name string literal.
 * @return Declaration attributes for the selected compiler.
 * Preconditions: declaration belongs to the indicated memory class.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_DATA(section_name)  __attribute__((section(section_name)))
/** Ignore native MSVC section directives while using GNU declaration attributes.
 * @param[in] directive A matched section push or pop.
 * @return Empty token sequence.
 * Preconditions: a valid MemMap request is active.
 * Context: file scope. Reentrancy: compile-time only. Ownership: no runtime storage.
 */
#define MEMMAP_MSVC_PRAGMA(directive)
#define MEMMAP_ALLOCATE             MEMMAP_DATA /**< GNU prefix allocation uses the same section attribute. */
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
