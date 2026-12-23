declare const serverFactField: unique symbol

export type ServerFact<Field extends string, T = boolean> = T & {
  readonly [serverFactField]: Field
}

export type FactValue<T> = T extends boolean ? boolean : T

export function receiveServerFact<Field extends string, T>(
  _field: Field,
  value: T,
): ServerFact<Field, FactValue<T>> {
  return value as ServerFact<Field, FactValue<T>>
}

export function narrowServerFact<Field extends string>(
  fact: ServerFact<Field>,
  localAllows: boolean,
): ServerFact<Field> {
  return localAllows ? fact : (false as ServerFact<Field>)
}
