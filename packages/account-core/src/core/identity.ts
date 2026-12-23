import type { AccountUser } from './sessionContracts'

export interface IdentityPort<TUser extends AccountUser = AccountUser> {
  onUserChanged: (callback: (user: TUser | null) => void) => () => void
}

export const identityBrand: unique symbol = Symbol(
  '@comfyorg/account-core identity',
)

export interface AccountIdentity<
  TUser extends AccountUser = AccountUser,
> extends IdentityPort<TUser> {
  readonly [identityBrand]: true
}

export function brandIdentity<TUser extends AccountUser>(
  port: IdentityPort<TUser>,
): AccountIdentity<TUser> {
  return { ...port, [identityBrand]: true }
}
