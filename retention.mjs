// Committed attachments are ordered by completion, regardless of chat.
export const maxFileBytes = 1024 ** 3
export const capacity = 2 * maxFileBytes
const lowWater = Math.floor(capacity * 0.8)

export function* evictionCandidates(messages, used, incoming) {
  let total = used + incoming
  if (total <= capacity) return
  for (const message of messages) {
    total -= message.file.size
    yield message
    if (total <= lowWater) return
  }
}
