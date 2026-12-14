/** @file CanNm AUTOSAR release identity shared by its delivered headers. */
#ifndef CANNM_VERSION_H
#define CANNM_VERSION_H
#include "Autra_Version.h"
/* Module identity (SWS_BSW_00059/00256, Appendix A.2).
 * MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define CANNM_MODULE_ID 31u
/* R24-11 MOD DOC-REVISION; SWS_BSW_00059/00256 release identity.
 * Formal vendor identity remains unassigned. */
#define CANNM_AR_RELEASE_MAJOR_VERSION    4U
#define CANNM_AR_RELEASE_MINOR_VERSION    10U
#define CANNM_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: project implementation software release. */
#define CANNM_SW_MAJOR_VERSION AUTRA_SW_MAJOR_VERSION
#define CANNM_SW_MINOR_VERSION AUTRA_SW_MINOR_VERSION
#define CANNM_SW_PATCH_VERSION AUTRA_SW_PATCH_VERSION
#endif
