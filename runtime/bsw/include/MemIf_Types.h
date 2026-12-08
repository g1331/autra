/** @file R24-11 memory abstraction status and job result types. */
#ifndef MEMIF_TYPES_H
#define MEMIF_TYPES_H
/** State of the selected memory device. */
typedef enum {
    MEMIF_UNINIT,       /**< Device initialization has not completed. */
    MEMIF_IDLE,         /**< Device can accept a new job. */
    MEMIF_BUSY,         /**< An upper-layer job is in flight. */
    MEMIF_BUSY_INTERNAL /**< Internal housekeeping is in flight. */
} MemIf_StatusType;

/** Result of the last accepted device job. */
typedef enum {
    MEMIF_JOB_OK,             /**< Completed successfully. */
    MEMIF_JOB_FAILED,         /**< Processing failed. */
    MEMIF_JOB_PENDING,        /**< Processing is pending. */
    MEMIF_JOB_CANCELED,       /**< Processing was canceled. */
    MEMIF_BLOCK_INCONSISTENT, /**< Data failed a consistency check. */
    MEMIF_BLOCK_INVALID       /**< The requested data is invalidated. */
} MemIf_JobResultType;
#endif
