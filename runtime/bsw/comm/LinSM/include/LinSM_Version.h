/** @file LinSM AUTOSAR release identity shared by its delivered headers. */
#ifndef LINSM_VERSION_H
#define LINSM_VERSION_H
#include "Autra_Version.h"
/* Module identity (SWS_BSW_00059/00256, Appendix A.2). */
#define LINSM_MODULE_ID 141u
/* R24-11 MOD DOC-REVISION; SWS_BSW_00059/00256 release identity.
 * Formal vendor identity remains unassigned. */
#define LINSM_AR_RELEASE_MAJOR_VERSION 4U
#define LINSM_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINSM_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: project implementation software release.
 * MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINSM_SW_MAJOR_VERSION AUTRA_SW_MAJOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINSM_SW_MINOR_VERSION AUTRA_SW_MINOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINSM_SW_PATCH_VERSION AUTRA_SW_PATCH_VERSION
#endif
