/** @file Virtual flash geometry, byte budgets and switches for C unit tests. */
#ifndef TEST_C_FLS_CFG_H
#define TEST_C_FLS_CFG_H

#include "Std_Types.h"

#define TEST_FLS_TOTAL_SIZE  32u
#define TEST_FLS_SECTOR_SIZE 16u
#define TEST_FLS_PAGE_SIZE   4u
#define TEST_FLS_SLOW_READ   3u
#define TEST_FLS_FAST_READ   8u
#define TEST_FLS_FAST_WRITE  8u

#ifndef FLS_DEV_ERROR_DETECT
#define FLS_DEV_ERROR_DETECT STD_ON /**< ECUC_Fls_00287: enable Fls DET checks. */
#endif
#ifndef FLS_CANCEL_API
#define FLS_CANCEL_API STD_ON /**< ECUC_Fls_00285: enable Fls_Cancel. */
#endif
#ifndef FLS_COMPARE_API
#define FLS_COMPARE_API STD_ON /**< ECUC_Fls_00286: enable Fls_Compare. */
#endif
#ifndef FLS_BLANK_CHECK_API
#define FLS_BLANK_CHECK_API STD_ON /**< ECUC_Fls_00319: enable Fls_BlankCheck. */
#endif
#ifndef FLS_GET_JOB_RESULT_API
#define FLS_GET_JOB_RESULT_API STD_ON /**< ECUC_Fls_00289: enable Fls_GetJobResult. */
#endif
#ifndef FLS_GET_STATUS_API
#define FLS_GET_STATUS_API STD_ON /**< ECUC_Fls_00290: enable Fls_GetStatus. */
#endif
#ifndef FLS_SET_MODE_API
#define FLS_SET_MODE_API STD_ON /**< ECUC_Fls_00291: enable Fls_SetMode. */
#endif
#ifndef FLS_VERSION_INFO_API
#define FLS_VERSION_INFO_API STD_OFF /**< ECUC_Fls_00293: disabled pending vendor ID. */
#endif
#ifndef FLS_ERASE_VERIFICATION_ENABLED
#define FLS_ERASE_VERIFICATION_ENABLED STD_OFF /**< ECUC_Fls_00321: erase verification switch. */
#endif
#ifndef FLS_WRITE_VERIFICATION_ENABLED
#define FLS_WRITE_VERIFICATION_ENABLED STD_OFF /**< ECUC_Fls_00320: write verification switch. */
#endif

#endif
