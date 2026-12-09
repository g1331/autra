/** @file NvM AUTOSAR release identity shared by its delivered headers. */
#ifndef NVM_VERSION_H
#define NVM_VERSION_H
#include "Autsaro_Version.h"
/** Module identity (SWS_BSW_00059/00256, Appendix A.2). */
#define NVM_MODULE_ID 20u
/* R24-11 MOD DOC-REVISION; SWS_BSW_00059/00256 release identity.
 * Formal vendor identity remains unassigned. */
#define NVM_AR_RELEASE_MAJOR_VERSION 4U
#define NVM_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define NVM_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: project implementation software release.
 * MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define NVM_SW_MAJOR_VERSION AUTSARO_SW_MAJOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define NVM_SW_MINOR_VERSION AUTSARO_SW_MINOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define NVM_SW_PATCH_VERSION AUTSARO_SW_PATCH_VERSION
#endif
