/** @file Standalone BSW test fixture for CanNm_Cfg. */
#ifndef TEST_C_CANNM_CFG_H
#define TEST_C_CANNM_CFG_H

#include "CanNm.h"

#ifndef CANNM_DEV_ERROR_DETECT
#define CANNM_DEV_ERROR_DETECT STD_ON
#endif
#define CANNM_CHANNEL_CAPACITY 1u
#define CANNM_PDU_CAPACITY     8u

#endif
