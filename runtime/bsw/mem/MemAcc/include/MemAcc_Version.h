/** @file MemAcc AUTOSAR release identity shared by its delivered headers. */
#ifndef MEMACC_VERSION_H
#define MEMACC_VERSION_H
#include "Autra_Version.h"
/** Module identity (SWS_BSW_00059/00256, Appendix A.2). */
#define MEMACC_MODULE_ID 41u
/* R24-11 MOD DOC-REVISION; SWS_BSW_00059/00256 release identity.
 * Formal vendor identity remains unassigned. */
#define MEMACC_AR_RELEASE_MAJOR_VERSION 4U
#define MEMACC_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define MEMACC_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: project implementation software release.
 * MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define MEMACC_SW_MAJOR_VERSION AUTRA_SW_MAJOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define MEMACC_SW_MINOR_VERSION AUTRA_SW_MINOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define MEMACC_SW_PATCH_VERSION AUTRA_SW_PATCH_VERSION
#endif
