/**
 * @deprecated Use the V2 spec.
 */
export const legacy = 1
/** @deprecated Use replacement instead. */
export const old = 1
/**
 * @callback Visitor
 * @param {string} [name='guest']
 */
export const chunk = () => import(/* webpackChunkName: "some chunk" */ './x.mjs')
/* eslint no-restricted-syntax: ["error", "CallExpression[callee.name='eval']"] */
export const z = 1
