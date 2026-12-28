export type CalcValue = { n: number; int: boolean }

export type CalcSession = {
  vars: Map<string, CalcValue>
  last: CalcValue | null
}

export type CalcOutcome =
  | { kind: 'empty' }
  | { kind: 'clear' }
  | { kind: 'help'; text: string }
  | { kind: 'assign' }
  | { kind: 'value'; text: string; value: CalcValue }
  | { kind: 'error'; text: string }

type Token =
  | { type: 'num'; value: CalcValue }
  | { type: 'name'; value: string }
  | { type: 'op'; value: string }
  | { type: 'end' }

const HELP = [
  '像 Python 命令行一样输入表达式，回车计算。',
  '运算：+  -  *  /  //  %  **    括号    变量赋值    _ 表示上次结果',
  '函数：abs round min max pow int float sqrt floor ceil sin cos tan log log10 exp',
  '常数：pi  e    也可写 math.sqrt(2)、math.pi',
  'help 看这段说明，clear 清屏。',
].join('\n')

const MATH_FUNCS = new Set([
  'sqrt',
  'floor',
  'ceil',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'log',
  'log10',
  'log2',
  'exp',
  'fabs',
  'degrees',
  'radians',
])

const MATH_CONST: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  inf: Infinity,
  nan: NaN,
}

export function createCalcSession(): CalcSession {
  return { vars: new Map(), last: null }
}

export function evalCalcLine(source: string, session: CalcSession): CalcOutcome {
  const line = source.trim()
  if (!line) return { kind: 'empty' }
  if (line === 'help' || line === 'help()') return { kind: 'help', text: HELP }
  if (line === 'clear' || line === 'clear()') return { kind: 'clear' }
  try {
    const parser = new Parser(tokenize(line), session)
    const result = parser.parseStatement()
    if (result.assigned) return { kind: 'assign' }
    session.last = result.value
    return { kind: 'value', text: formatCalcValue(result.value), value: result.value }
  } catch (error) {
    return { kind: 'error', text: error instanceof CalcError ? error.message : '计算失败' }
  }
}

export function formatCalcValue(value: CalcValue): string {
  const { n, int } = value
  if (Number.isNaN(n)) return 'nan'
  if (n === Infinity) return 'inf'
  if (n === -Infinity) return '-inf'
  if (int && Number.isSafeInteger(n)) return String(n)
  if (Object.is(n, -0)) return '-0.0'
  if (Number.isInteger(n) && Math.abs(n) < 1e16) return `${n}.0`
  const text = String(n)
  if (!/[eE]/.test(text)) return text
  return text.replace(/e([+-]?)(\d+)$/i, (_, sign: string, digits: string) => `e${sign || '+'}${digits.padStart(2, '0')}`)
}

class CalcError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CalcError'
  }
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    if (ch === ' ' || ch === '\t') {
      i += 1
      continue
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && source[i + 1] >= '0' && source[i + 1] <= '9')) {
      const number = readNumber(source, i)
      if (!number) throw new CalcError('SyntaxError: invalid syntax')
      tokens.push({ type: 'num', value: number.value })
      i = number.end
      continue
    }
    if (isNameStart(ch)) {
      let j = i + 1
      while (j < source.length && isNamePart(source[j])) j += 1
      tokens.push({ type: 'name', value: source.slice(i, j) })
      i = j
      continue
    }
    const two = source.slice(i, i + 2)
    if (two === '**' || two === '//') {
      tokens.push({ type: 'op', value: two })
      i += 2
      continue
    }
    if ('+-*/%(),=.'.includes(ch)) {
      tokens.push({ type: 'op', value: ch })
      i += 1
      continue
    }
    throw new CalcError('SyntaxError: invalid syntax')
  }
  tokens.push({ type: 'end' })
  return tokens
}

function readNumber(source: string, start: number): { value: CalcValue; end: number } | null {
  const hex = readPrefixed(source, start, /0[xX]/, /[0-9a-fA-F_]/, 16)
  if (hex) return hex
  const oct = readPrefixed(source, start, /0[oO]/, /[0-7_]/, 8)
  if (oct) return oct
  const bin = readPrefixed(source, start, /0[bB]/, /[01_]/, 2)
  if (bin) return bin

  let i = start
  let sawDigit = false
  let sawDot = false
  let sawExp = false
  if (source[i] === '.') {
    sawDot = true
    i += 1
  }
  while (i < source.length) {
    const ch = source[i]
    if (ch >= '0' && ch <= '9') {
      sawDigit = true
      i += 1
      continue
    }
    if (ch === '_') {
      i += 1
      continue
    }
    if (ch === '.' && !sawDot && !sawExp) {
      sawDot = true
      i += 1
      continue
    }
    if ((ch === 'e' || ch === 'E') && sawDigit && !sawExp) {
      sawExp = true
      sawDot = true
      i += 1
      if (source[i] === '+' || source[i] === '-') i += 1
      continue
    }
    break
  }
  if (!sawDigit) return null
  const raw = source.slice(start, i).replaceAll('_', '')
  if (raw === '.' || raw === '') return null
  const n = Number(raw)
  if (Number.isNaN(n)) throw new CalcError('SyntaxError: invalid syntax')
  const int = !sawDot && !/[eE]/.test(raw)
  return { value: { n, int }, end: i }
}

function readPrefixed(
  source: string,
  start: number,
  prefix: RegExp,
  body: RegExp,
  radix: number,
): { value: CalcValue; end: number } | null {
  if (!prefix.test(source.slice(start, start + 2))) return null
  let i = start + 2
  let saw = false
  while (i < source.length && (body.test(source[i]) || source[i] === '_')) {
    if (source[i] !== '_') saw = true
    i += 1
  }
  if (!saw) throw new CalcError('SyntaxError: invalid syntax')
  const n = Number.parseInt(source.slice(start + 2, i).replaceAll('_', ''), radix)
  return { value: { n, int: true }, end: i }
}

function isNameStart(ch: string) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_'
}

function isNamePart(ch: string) {
  return isNameStart(ch) || (ch >= '0' && ch <= '9')
}

class Parser {
  private index = 0
  private readonly tokens: Token[]
  private readonly session: CalcSession

  constructor(tokens: Token[], session: CalcSession) {
    this.tokens = tokens
    this.session = session
  }

  parseStatement(): { assigned: boolean; value: CalcValue } {
    if (this.peek().type === 'name' && this.peekAhead(1).type === 'op' && (this.peekAhead(1) as { value: string }).value === '=') {
      const name = (this.next() as { value: string }).value
      this.expectOp('=')
      if (name === '_' || name === 'pi' || name === 'e' || name === 'math') {
        throw new CalcError(`SyntaxError: cannot assign to ${name}`)
      }
      const value = this.parseExpr()
      this.expectEnd()
      this.session.vars.set(name, value)
      return { assigned: true, value }
    }
    const value = this.parseExpr()
    this.expectEnd()
    return { assigned: false, value }
  }

  private parseExpr(): CalcValue {
    let left = this.parseTerm()
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.nextOp()
      const right = this.parseTerm()
      left = op === '+' ? add(left, right) : sub(left, right)
    }
    return left
  }

  private parseTerm(): CalcValue {
    let left = this.parseUnary()
    while (this.isOp('*') || this.isOp('/') || this.isOp('//') || this.isOp('%')) {
      const op = this.nextOp()
      const right = this.parseUnary()
      if (op === '*') left = mul(left, right)
      else if (op === '/') left = div(left, right)
      else if (op === '//') left = floorDiv(left, right)
      else left = mod(left, right)
    }
    return left
  }

  private parseUnary(): CalcValue {
    if (this.isOp('+')) {
      this.next()
      return this.parseUnary()
    }
    if (this.isOp('-')) {
      this.next()
      const value = this.parseUnary()
      return { n: -value.n, int: value.int }
    }
    return this.parsePower()
  }

  private parsePower(): CalcValue {
    const base = this.parseAtom()
    if (!this.isOp('**')) return base
    this.next()
    const exp = this.parseUnary()
    return power(base, exp)
  }

  private parseAtom(): CalcValue {
    const token = this.peek()
    if (token.type === 'num') {
      this.next()
      return token.value
    }
    if (token.type === 'name') {
      this.next()
      if (token.value === 'math' && this.isOp('.')) {
        this.next()
        const attr = this.peek()
        if (attr.type !== 'name') throw new CalcError('SyntaxError: invalid syntax')
        this.next()
        return this.readName(`math.${attr.value}`, attr.value, true)
      }
      return this.readName(token.value, token.value, false)
    }
    if (this.isOp('(')) {
      this.next()
      const value = this.parseExpr()
      this.expectOp(')')
      return value
    }
    throw new CalcError('SyntaxError: invalid syntax')
  }

  private readName(label: string, name: string, fromMath: boolean): CalcValue {
    if (this.isOp('(')) {
      this.next()
      const args: CalcValue[] = []
      if (!this.isOp(')')) {
        args.push(this.parseExpr())
        while (this.isOp(',')) {
          this.next()
          if (this.isOp(')')) break
          args.push(this.parseExpr())
        }
      }
      this.expectOp(')')
      return callFunc(fromMath ? name : label, args, fromMath)
    }
    if (fromMath) {
      if (name in MATH_CONST) return { n: MATH_CONST[name], int: false }
      throw new CalcError(`AttributeError: module 'math' has no attribute '${name}'`)
    }
    if (name === '_') {
      if (!this.session.last) throw new CalcError("NameError: name '_' is not defined")
      return this.session.last
    }
    if (name === 'pi' || name === 'e') return { n: MATH_CONST[name], int: false }
    const stored = this.session.vars.get(name)
    if (stored) return stored
    throw new CalcError(`NameError: name '${name}' is not defined`)
  }

  private peek(): Token {
    return this.tokens[this.index] ?? { type: 'end' }
  }

  private peekAhead(offset: number): Token {
    return this.tokens[this.index + offset] ?? { type: 'end' }
  }

  private next(): Token {
    const token = this.peek()
    this.index += 1
    return token
  }

  private isOp(op: string) {
    const token = this.peek()
    return token.type === 'op' && token.value === op
  }

  private nextOp() {
    const token = this.next()
    if (token.type !== 'op') throw new CalcError('SyntaxError: invalid syntax')
    return token.value
  }

  private expectOp(op: string) {
    if (!this.isOp(op)) throw new CalcError('SyntaxError: invalid syntax')
    this.next()
  }

  private expectEnd() {
    if (this.peek().type !== 'end') throw new CalcError('SyntaxError: invalid syntax')
  }
}

function callFunc(name: string, args: CalcValue[], fromMath: boolean): CalcValue {
  if (fromMath && MATH_FUNCS.has(name)) return callMath(name, args)
  if (!fromMath && MATH_FUNCS.has(name)) return callMath(name, args)
  switch (name) {
    case 'abs':
    case 'fabs': {
      needArgs(name, args, 1)
      return { n: Math.abs(args[0].n), int: name === 'abs' ? args[0].int : false }
    }
    case 'round': {
      if (args.length < 1 || args.length > 2) throw new CalcError(`TypeError: round expected 1 or 2 arguments, got ${args.length}`)
      const digits = args[1] ? asIndex(args[1], 'round') : 0
      const rounded = pyRound(args[0].n, digits)
      if (args.length === 1) return { n: rounded, int: true }
      return { n: rounded, int: false }
    }
    case 'min':
    case 'max': {
      if (args.length < 1) throw new CalcError(`TypeError: ${name} expected at least 1 argument, got 0`)
      let chosen = args[0]
      for (const arg of args.slice(1)) {
        if (name === 'min' ? arg.n < chosen.n : arg.n > chosen.n) chosen = arg
      }
      return chosen
    }
    case 'pow': {
      needArgs(name, args, 2)
      return power(args[0], args[1])
    }
    case 'int': {
      needArgs(name, args, 1)
      if (!Number.isFinite(args[0].n)) throw new CalcError('ValueError: cannot convert float infinity to integer')
      return { n: Math.trunc(args[0].n), int: true }
    }
    case 'float': {
      needArgs(name, args, 1)
      return { n: args[0].n, int: false }
    }
    default:
      throw new CalcError(`NameError: name '${name}' is not defined`)
  }
}

function callMath(name: string, args: CalcValue[]): CalcValue {
  if (name === 'log') {
    if (args.length < 1 || args.length > 2) throw new CalcError(`TypeError: log expected 1 or 2 arguments, got ${args.length}`)
    if (args[0].n <= 0) throw new CalcError('ValueError: math domain error')
    const value = args.length === 2 ? Math.log(args[0].n) / Math.log(args[1].n) : Math.log(args[0].n)
    return { n: value, int: false }
  }
  needArgs(name, args, 1)
  const x = args[0].n
  let n = NaN
  if (name === 'sqrt') {
    if (x < 0) throw new CalcError('ValueError: math domain error')
    n = Math.sqrt(x)
  } else if (name === 'floor') n = Math.floor(x)
  else if (name === 'ceil') n = Math.ceil(x)
  else if (name === 'sin') n = Math.sin(x)
  else if (name === 'cos') n = Math.cos(x)
  else if (name === 'tan') n = Math.tan(x)
  else if (name === 'asin') {
    if (x < -1 || x > 1) throw new CalcError('ValueError: math domain error')
    n = Math.asin(x)
  } else if (name === 'acos') {
    if (x < -1 || x > 1) throw new CalcError('ValueError: math domain error')
    n = Math.acos(x)
  } else if (name === 'atan') n = Math.atan(x)
  else if (name === 'log10') {
    if (x <= 0) throw new CalcError('ValueError: math domain error')
    n = Math.log10(x)
  } else if (name === 'log2') {
    if (x <= 0) throw new CalcError('ValueError: math domain error')
    n = Math.log2(x)
  } else if (name === 'exp') n = Math.exp(x)
  else if (name === 'fabs') n = Math.abs(x)
  else if (name === 'degrees') n = (x * 180) / Math.PI
  else if (name === 'radians') n = (x * Math.PI) / 180
  if (name === 'floor' || name === 'ceil') return { n, int: true }
  return { n, int: false }
}

function needArgs(name: string, args: CalcValue[], count: number) {
  if (args.length !== count) throw new CalcError(`TypeError: ${name} expected ${count} argument${count === 1 ? '' : 's'}, got ${args.length}`)
}

function asIndex(value: CalcValue, name: string) {
  if (!value.int && !Number.isInteger(value.n)) throw new CalcError(`TypeError: ${name}() cannot be applied to non-integers`)
  return Math.trunc(value.n)
}

function add(a: CalcValue, b: CalcValue): CalcValue {
  return { n: a.n + b.n, int: a.int && b.int }
}

function sub(a: CalcValue, b: CalcValue): CalcValue {
  return { n: a.n - b.n, int: a.int && b.int }
}

function mul(a: CalcValue, b: CalcValue): CalcValue {
  return { n: a.n * b.n, int: a.int && b.int }
}

function div(a: CalcValue, b: CalcValue): CalcValue {
  if (b.n === 0) throw new CalcError('ZeroDivisionError: division by zero')
  return { n: a.n / b.n, int: false }
}

function floorDiv(a: CalcValue, b: CalcValue): CalcValue {
  if (b.n === 0) throw new CalcError('ZeroDivisionError: integer division or modulo by zero')
  return { n: Math.floor(a.n / b.n), int: a.int && b.int }
}

function mod(a: CalcValue, b: CalcValue): CalcValue {
  if (b.n === 0) throw new CalcError('ZeroDivisionError: integer division or modulo by zero')
  const n = a.n - Math.floor(a.n / b.n) * b.n
  return { n, int: a.int && b.int }
}

function power(a: CalcValue, b: CalcValue): CalcValue {
  if (a.n === 0 && b.n < 0) throw new CalcError('ZeroDivisionError: 0.0 cannot be raised to a negative power')
  const n = a.n ** b.n
  const int = a.int && b.int && b.n >= 0 && Number.isSafeInteger(n)
  return { n, int }
}

function pyRound(n: number, digits: number): number {
  if (!Number.isFinite(n)) return n
  const factor = 10 ** digits
  const scaled = n * factor
  const sign = scaled < 0 ? -1 : 1
  const abs = Math.abs(scaled)
  const floor = Math.floor(abs)
  const frac = abs - floor
  let rounded = floor
  if (frac > 0.5) rounded = floor + 1
  else if (frac === 0.5) rounded = floor % 2 === 0 ? floor : floor + 1
  return (sign * rounded) / factor
}
