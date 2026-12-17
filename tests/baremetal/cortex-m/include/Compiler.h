/** @file Bare-metal ARM Cortex-M AUTOSAR Compiler.h abstraction macros. */
#ifndef COMPILER_H
#define COMPILER_H

#define COMPILER_AR_RELEASE_MAJOR_VERSION 4U
#define COMPILER_AR_RELEASE_MINOR_VERSION 10U

#define AUTOMATIC
#define TYPEDEF
#define STATIC                                    static
#define INLINE                                    inline
#define LOCAL_INLINE                              static inline
#define FUNC(rettype, memclass)                   rettype
#define P2VAR(ptrtype, memclass, ptrclass)        ptrtype *
#define P2CONST(ptrtype, memclass, ptrclass)      const ptrtype *
#define CONSTP2VAR(ptrtype, memclass, ptrclass)   ptrtype *const
#define CONSTP2CONST(ptrtype, memclass, ptrclass) const ptrtype *const
#define CONST(consttype, memclass)                const consttype
#define VAR(vartype, memclass)                    vartype

#endif
