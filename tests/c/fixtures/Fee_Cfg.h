/** @file Standalone Fee pre-compile switches for C unit tests and baremetal probes. */
#ifndef TEST_C_FEE_CFG_H
#define TEST_C_FEE_CFG_H

#include "Std_Types.h"

#ifndef FEE_DEV_ERROR_DETECT
#define FEE_DEV_ERROR_DETECT STD_ON /**< ECUC_Fee_00111: enable Fee DET reporting in tests. */
#endif
#ifndef FEE_POLLING_MODE
#define FEE_POLLING_MODE STD_ON /**< ECUC_Fee_00114: poll MemAcc job status by default. */
#endif
#ifndef FEE_VERSION_INFO_API
#define FEE_VERSION_INFO_API \
    STD_OFF /**< ECUC_Fee_00115: version info disabled pending vendor ID. */
#endif
#ifndef FEE_VIRTUAL_PAGE_SIZE
#define FEE_VIRTUAL_PAGE_SIZE 32u /**< ECUC_Fee_00116: default virtual page size. */
#endif
#ifndef FEE_MINIMUM_READ_PAGE_SIZE
#define FEE_MINIMUM_READ_PAGE_SIZE 1u /**< ECUC_Fee_00156: default minimum read granularity. */
#endif
#ifndef FEE_BLOCK_OVERHEAD
#define FEE_BLOCK_OVERHEAD 64u /**< ECUC_Fee_00117: default record management overhead. */
#endif
#ifndef FEE_PAGE_OVERHEAD
#define FEE_PAGE_OVERHEAD 0u /**< ECUC_Fee_00118: default per-page overhead. */
#endif

#endif
