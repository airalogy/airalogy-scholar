// Only reject standalone references. Prose may mention a URL or a file.
export const isAbstractReference = (value?: string | null): boolean => {
  const text = value?.trim().normalize('NFKC') ?? ''
  if (!text) return false
  if (/[\r\n]/u.test(text)) return false
  if (
    /^(?:(?:https?|s?ftp|ftps|file|blob):\/\/|data:[^,\s]*,|www\.|(?:[a-z]:|\.{0,2})[\\/]|\\\\)/iu.test(
      text,
    )
  )
    return true
  return /^[^\r\n。！？；!?]{1,1024}\.(?:txt|text|docx?|rtf|pdf|html?|xml|zip|md)(?:[?#]\S*)?$/iu.test(
    text,
  )
}
