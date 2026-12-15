export const isInstitutionSlug = (value: string): boolean =>
  value.length <= 200 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)

// These public aliases are only for old browser links, never for API or SSO lookups.
export const parseLegacyInstitutionSlugs = (
  value: string | undefined,
  current: string,
): string[] => {
  if (!value?.trim()) return []
  const aliases = value.split(',').map((slug) => slug.trim())
  if (aliases.length > 20 || aliases.some((slug) => !/^[\p{L}\p{M}\p{N}_-]{1,200}$/u.test(slug))) {
    throw new Error('Invalid INSTITUTION_SLUG_ALIASES: expected up to 20 comma-separated old slugs')
  }
  return [...new Set(aliases)].filter((slug) => slug !== current)
}
