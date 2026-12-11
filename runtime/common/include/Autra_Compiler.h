/** @file Compiler primitives used by the native host adapters. */
#ifndef AUTRA_COMPILER_H
#define AUTRA_COMPILER_H

/* === Includes =========================================================== */
#if defined(_MSC_VER)
#include <intrin.h>
#endif

/* === Public Macros ====================================================== */
#if defined(_MSC_VER)
#define AUTRA_NORETURN     __declspec(noreturn) /**< Declares that the function does not return. */
#define AUTRA_THREAD_LOCAL __declspec(thread)   /**< Storage belongs to the calling actor. */
#define AUTRA_FORCE_INLINE __forceinline        /**< Inline even in unoptimized builds. */
#define AUTRA_ALIGNOF      __alignof            /**< Get the byte alignment of a type. */
#define AUTRA_TRAP         __ud2                /**< Halt via an invalid instruction. */
#else
#define AUTRA_NORETURN     __attribute__((noreturn)) /**< Function never returns. */
#define AUTRA_THREAD_LOCAL __thread                  /**< Storage belongs to the calling actor. */
#define AUTRA_FORCE_INLINE \
    inline __attribute__((always_inline)) /**< Inline even in unoptimized builds. */
#define AUTRA_ALIGNOF __alignof__         /**< Get the byte alignment of a type. */
#define AUTRA_TRAP    __builtin_trap      /**< Halt via an invalid instruction. */
#endif

#endif
