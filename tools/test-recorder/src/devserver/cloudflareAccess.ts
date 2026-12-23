export function hasAccessServiceToken(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(
    env.DEV_SERVER_CF_ACCESS_CLIENT_ID &&
    env.DEV_SERVER_CF_ACCESS_CLIENT_SECRET,
  )
}
