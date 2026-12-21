/** @file E2E module identity. */
#ifndef E2E_VERSION_H
#define E2E_VERSION_H
#include "Autra_Version.h"
/** Published library identity. Vendor 0 is unassigned, module 207 follows BSWGeneral A.2. */
#define E2E_VENDOR_ID                0u
#define E2E_MODULE_ID                207u
#define E2E_AR_RELEASE_MAJOR_VERSION 4U
#define E2E_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 publishes revision even for major/minor checks. */
#define E2E_AR_RELEASE_REVISION_VERSION 0U
#define E2E_SW_MAJOR_VERSION            AUTRA_SW_MAJOR_VERSION
#define E2E_SW_MINOR_VERSION            AUTRA_SW_MINOR_VERSION
#define E2E_SW_PATCH_VERSION            AUTRA_SW_PATCH_VERSION
#endif
