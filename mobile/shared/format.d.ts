// Types for ../../web/format.mjs, the number formatting shared with the web app.
type Units = bigint | string | number
export function number(value: number): string
export function units(value: Units): string
export function usdc(value: Units): string
export function roughUsdc(value: Units): string
export function signedUsdc(value: Units): string
export function headlineUsdc(value: Units): string
export function signedAmount(value: number, digits?: number): string
export function price(value: number): string
export function percent(ratio: number, digits?: number): string
export function volume(value: number): string
export function tone(value: number): 'positive' | 'negative' | ''
export function clock(seconds: number): string
export function countdown(seconds: number): string
export function shortKey(key: string): string
