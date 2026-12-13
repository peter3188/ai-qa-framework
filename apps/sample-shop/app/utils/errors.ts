/** The message of an API error (`createError({ message })`), or `fallback`. */
export function messageOf(error: unknown, fallback: string): string {
  const data = (error as { data?: { message?: unknown } } | null)?.data
  return typeof data?.message === 'string' && data.message !== '' ? data.message : fallback
}

/** Field errors of a 400 response (`createError({ data: { errors } })`). */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  const data = (error as { data?: { data?: { errors?: unknown } } } | null)?.data?.data
  const errors = data?.errors
  return errors && typeof errors === 'object' ? (errors as Record<string, string>) : {}
}
