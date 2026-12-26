/** @file Standalone BSW test fixture for LinIf_Cfg. */
#ifndef TEST_C_LINIF_CFG_H
#define TEST_C_LINIF_CFG_H

#include "LinIf.h"

#ifndef LINIF_DEV_ERROR_DETECT
#define LINIF_DEV_ERROR_DETECT STD_ON
#endif

extern const LinIf_ConfigType LinIf_Config;

#endif
