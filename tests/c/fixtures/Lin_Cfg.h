/** @file Standalone BSW test fixture for Lin_Cfg. */
#ifndef TEST_C_LIN_CFG_H
#define TEST_C_LIN_CFG_H

#include "Lin.h"

#ifndef LIN_DEV_ERROR_DETECT
#define LIN_DEV_ERROR_DETECT STD_ON
#endif

extern const Lin_ConfigType Lin_Config;

#endif
