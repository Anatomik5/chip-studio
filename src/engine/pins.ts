import type { Netlist } from '../types/netlist'

export function pinNames(netlist: Netlist) {
  return Object.values(netlist.signals).filter(s => s.kind === 'input' || s.kind === 'output')
    .flatMap(s => s.width === 1 ? [s.name] : Array.from({ length: s.width }, (_, i) => s.name + '[' + i + ']'))
}

/** PCF subset for HX8K CT256. nextpnr checks actual package availability. */
export function checkPins(names: string[], text: string) {
  const expected = new Set(names)
  const pins = new Map<string, string>()
  const used = new Map<string, string>()
  const errors: { line: number; ru: string; en: string }[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const row = raw.split('#')[0].trim()
    if (!row) return
    const [cmd, port, value, extra] = row.split(/\s+/)
    const pin = value?.toUpperCase()
    const fail = (ru: string, en: string) => errors.push({ line: i + 1, ru, en })
    if (cmd !== 'set_io' || !pin || extra) fail('Ожидается set_io сигнал вывод', 'Expected set_io signal pin')
    else if (!expected.has(port)) fail('Нет порта ' + port, 'Unknown port ' + port)
    else if (pins.has(port)) fail('Повтор порта ' + port, 'Duplicate port ' + port)
    else if (pin === '?') return
    else if (!/^[A-HJ-NPRT]([1-9]|1[0-6])$/.test(pin)) fail('Неверный вывод CT256: ' + pin, 'Invalid CT256 pin: ' + pin)
    else if (used.has(pin)) fail(pin + ' уже занят ' + used.get(pin), pin + ' already used by ' + used.get(pin))
    else { pins.set(port, pin); used.set(pin, port) }
  })
  const missing = names.filter(name => !pins.has(name))
  const valid = names.length > 0 && !missing.length && !errors.length
  const pcf = Array.from(pins, ([name, pin]) => 'set_io ' + name + ' ' + pin).join('\n') + '\n'
  return { valid, missing, errors, pcf, count: pins.size }
}
