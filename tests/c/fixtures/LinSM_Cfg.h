/** @file Standalone BSW test fixture for LinSM_Cfg. */
#ifndef TEST_C_LINSM_CFG_H
#define TEST_C_LINSM_CFG_H

#include "LinSM.h"

#ifndef LINSM_DEV_ERROR_DETECT
#define LINSM_DEV_ERROR_DETECT STD_ON
#endif

extern const LinSM_ConfigType LinSM_Config;

#endif
