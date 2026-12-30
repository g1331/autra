//! Persistent Dem image: fixed status entries followed by per-event history.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct EventLayout {
    pub frame_bytes: usize,
    pub history_bytes: usize,
}

impl EventLayout {
    pub fn new(
        aging: bool,
        records: usize,
        mut did_lengths: impl ExactSizeIterator<Item = u16>,
    ) -> Option<Self> {
        // Record number and DID count, then a two-byte identifier per payload.
        let header = match (records, did_lengths.len()) {
            (0, 0) => 0usize,
            (0, _) | (_, 0) => return None,
            _ => 2,
        };
        let frame_bytes = did_lengths.try_fold(header, |size, length| {
            size.checked_add(2)?.checked_add(usize::from(length))
        })?;
        let history_bytes = records
            .checked_mul(frame_bytes)?
            .checked_add(usize::from(aging))?;
        Some(Self {
            frame_bytes,
            history_bytes,
        })
    }
}

pub(crate) fn image_size(mut events: impl Iterator<Item = EventLayout>) -> Option<u16> {
    let bytes = events.try_fold(0usize, |total, event| {
        total
            .checked_add(crate::DEM_ENTRY_BYTES)?
            .checked_add(event.history_bytes)
    })?;
    u16::try_from(bytes).ok()
}
