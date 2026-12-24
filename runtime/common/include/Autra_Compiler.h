/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Autra_Compiler.h
 *  @module    Autra  (Common / Types)
 *  @brief     Compiler primitives used by the native host adapters.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTRA_COMPILER_H
#define AUTRA_COMPILER_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#if defined(_MSC_VER)
#include <intrin.h>
#endif

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#if defined(_MSC_VER)
#define AUTRA_NORETURN     __declspec(noreturn) /**< Declares that the function does not return. */
#define AUTRA_THREAD_LOCAL __declspec(thread)   /**< Storage belongs to the calling actor. */
#define AUTRA_FORCE_INLINE __forceinline        /**< Inline even in unoptimized builds. */
#define AUTRA_ALIGNOF      __alignof            /**< Get the byte alignment of a type. */
#define AUTRA_TRAP         __ud2                /**< Halt via an invalid instruction. */
#else
#define AUTRA_NORETURN     __attribute__((noreturn))             /**< Function never returns. */
#define AUTRA_THREAD_LOCAL __thread                              /**< Storage belongs to the calling actor. */
#define AUTRA_FORCE_INLINE inline __attribute__((always_inline)) /**< Inline even in unoptimized builds. */
#define AUTRA_ALIGNOF      __alignof__                           /**< Get the byte alignment of a type. */
#define AUTRA_TRAP         __builtin_trap                        /**< Halt via an invalid instruction. */
#endif

#endif
