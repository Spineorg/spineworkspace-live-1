// Dependency-free TOML parser for Wrangler configuration files.
//
// It implements TOML 1.0 (plus the TOML 1.1 relaxations for newlines and trailing commas inside
// inline tables) and is strict about redefinitions, so its view of a file matches Wrangler's. It also
// records every statement-level key assignment with its line and enclosing table header. The deploy
// tool uses that record to report keys that TOML scoped to a table the author did not intend, such as
// a Worker `name` written below `[observability.traces]`.

export class TomlError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message)
    this.name = 'TomlError'
    this.line = line
  }
}

const BARE_KEY = /[A-Za-z0-9_-]/
const DELIMITER = /[\s,\]}#]/
const INTEGER = /^[+-]?(?:0|[1-9](?:_?\d)*)$/
const HEX = /^0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*$/
const OCTAL = /^0o[0-7](?:_?[0-7])*$/
const BINARY = /^0b[01](?:_?[01])*$/
const FLOAT = /^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/
const SPECIAL_FLOAT = /^[+-]?(?:inf|nan)$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:\d{2})?$/
const TIME = /^\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/

export function parseToml(source) {
  return new Parser(String(source)).parse()
}

class Parser {
  constructor(source) {
    this.src = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source
    this.pos = 0
    this.line = 1
    this.root = {}
    this.current = this.root
    this.currentPath = []
    this.currentKind = 'root'
    this.assignments = []
    this.explicit = new WeakSet() // tables opened by a [header]
    this.dotted = new WeakSet() // tables created by dotted keys
    this.inline = new WeakSet() // inline tables and the tables nested in them: immutable
    this.tableArrays = new WeakSet() // arrays created by [[header]]
  }

  parse() {
    for (;;) {
      this.skipBlank()
      if (this.eof()) break
      if (this.peek() === '[') this.parseHeader()
      else this.parseStatement()
      this.endOfStatement()
    }
    return { value: this.root, assignments: this.assignments }
  }

  // ---- low-level scanning ----
  eof() { return this.pos >= this.src.length }
  peek(offset = 0) { return this.src[this.pos + offset] }
  startsWith(text) { return this.src.startsWith(text, this.pos) }
  fail(message) { throw new TomlError(message, this.line) }

  skipSpaces() {
    while (!this.eof() && (this.peek() === ' ' || this.peek() === '\t')) this.pos++
  }

  skipComment() {
    if (this.peek() !== '#') return
    while (!this.eof() && this.peek() !== '\n' && !this.startsWith('\r\n')) this.pos++
  }

  newline() {
    if (this.peek() === '\n') { this.pos++; this.line++; return true }
    if (this.startsWith('\r\n')) { this.pos += 2; this.line++; return true }
    return false
  }

  // Spaces, comments and newlines between statements, array items and (TOML 1.1) inline-table items.
  skipBlank() {
    for (;;) {
      this.skipSpaces()
      this.skipComment()
      if (!this.newline()) return
    }
  }

  endOfStatement() {
    this.skipSpaces()
    this.skipComment()
    if (this.eof() || this.newline()) return
    this.fail(`expected a new line after the value, found ${JSON.stringify(this.peek())}`)
  }

  // ---- keys and headers ----
  parseKey() {
    const keys = []
    for (;;) {
      this.skipSpaces()
      const ch = this.peek()
      if (ch === '"') keys.push(this.parseBasicString())
      else if (ch === "'") keys.push(this.parseLiteralString())
      else {
        const start = this.pos
        while (!this.eof() && BARE_KEY.test(this.peek())) this.pos++
        if (this.pos === start) this.fail(`invalid key character ${JSON.stringify(ch ?? 'end of file')}`)
        keys.push(this.src.slice(start, this.pos))
      }
      this.skipSpaces()
      if (this.peek() !== '.') return keys
      this.pos++
    }
  }

  parseHeader() {
    const isArray = this.startsWith('[[')
    this.pos += isArray ? 2 : 1
    const keys = this.parseKey()
    if (isArray ? !this.startsWith(']]') : this.peek() !== ']') this.fail(`unterminated table header [${keys.join('.')}`)
    this.pos += isArray ? 2 : 1

    let table = this.root
    for (const key of keys.slice(0, -1)) {
      if (!Object.hasOwn(table, key)) table[key] = {}
      const value = table[key]
      if (this.tableArrays.has(value)) table = value[value.length - 1]
      else if (isTable(value) && !this.inline.has(value)) table = value
      else this.fail(`key "${key}" in [${keys.join('.')}] is not a table`)
    }
    const last = keys[keys.length - 1]
    if (isArray) {
      if (!Object.hasOwn(table, last)) {
        table[last] = []
        this.tableArrays.add(table[last])
      }
      const array = table[last]
      if (!this.tableArrays.has(array)) this.fail(`cannot append [[${keys.join('.')}]] to a value that is not an array of tables`)
      const entry = {}
      array.push(entry)
      this.current = entry
    } else {
      if (Object.hasOwn(table, last)) {
        const existing = table[last]
        if (!isTable(existing) || this.tableArrays.has(existing) || this.inline.has(existing) || this.explicit.has(existing) || this.dotted.has(existing)) {
          this.fail(`table [${keys.join('.')}] is defined more than once`)
        }
        this.explicit.add(existing)
        this.current = existing
      } else {
        const created = {}
        table[last] = created
        this.explicit.add(created)
        this.current = created
      }
    }
    this.currentPath = keys
    this.currentKind = isArray ? 'array' : 'table'
  }

  parseStatement() {
    const line = this.line
    const keys = this.parseKey()
    if (this.peek() !== '=') this.fail(`expected "=" after key ${keys.join('.')}`)
    this.pos++
    this.skipSpaces()
    const value = this.parseValue()
    this.assign(this.current, keys, value, false)
    this.assignments.push({ line, table: [...this.currentPath], tableKind: this.currentKind, key: keys })
  }

  assign(table, keys, value, inline) {
    let target = table
    for (const key of keys.slice(0, -1)) {
      if (!Object.hasOwn(target, key)) {
        target[key] = {}
        this.dotted.add(target[key])
        if (inline) this.inline.add(target[key])
      }
      const next = target[key]
      if (!isTable(next) || this.tableArrays.has(next) || (this.inline.has(next) && !inline) || this.explicit.has(next)) {
        this.fail(`cannot add keys to "${key}" with a dotted key`)
      }
      target = next
    }
    const last = keys[keys.length - 1]
    if (Object.hasOwn(target, last)) this.fail(`key "${keys.join('.')}" is defined more than once`)
    target[last] = value
  }

  // ---- values ----
  parseValue() {
    const ch = this.peek()
    if (ch === '"') return this.startsWith('"""') ? this.parseMultilineBasicString() : this.parseBasicString()
    if (ch === "'") return this.startsWith("'''") ? this.parseMultilineLiteralString() : this.parseLiteralString()
    if (ch === '[') return this.parseArray()
    if (ch === '{') return this.parseInlineTable()
    if (this.startsWith('true') && this.isDelimiter(4)) { this.pos += 4; return true }
    if (this.startsWith('false') && this.isDelimiter(5)) { this.pos += 5; return false }
    return this.parseScalar()
  }

  isDelimiter(offset) {
    const ch = this.peek(offset)
    return ch === undefined || DELIMITER.test(ch)
  }

  parseScalar() {
    const start = this.pos
    while (!this.eof() && !DELIMITER.test(this.peek())) this.pos++
    let token = this.src.slice(start, this.pos)
    // A local date may be followed by a space and a time: 1979-05-27 07:32:00
    if (DATE.test(token) && this.peek() === ' ' && /\d{2}:\d{2}/.test(this.src.slice(this.pos + 1, this.pos + 6))) {
      this.pos++
      const timeStart = this.pos
      while (!this.eof() && !DELIMITER.test(this.peek())) this.pos++
      token = `${token} ${this.src.slice(timeStart, this.pos)}`
    }
    if (!token) this.fail(`expected a value, found ${JSON.stringify(this.peek() ?? 'end of file')}`)
    if (INTEGER.test(token)) {
      const digits = token.replace(/_/g, '')
      const number = Number(digits)
      return Number.isSafeInteger(number) ? number : BigInt(digits)
    }
    if (HEX.test(token) || OCTAL.test(token) || BINARY.test(token)) {
      const value = BigInt(token.replace(/_/g, ''))
      return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value
    }
    if (FLOAT.test(token)) return Number(token.replace(/_/g, ''))
    if (SPECIAL_FLOAT.test(token)) return token.endsWith('nan') ? NaN : token.startsWith('-') ? -Infinity : Infinity
    // Dates and times are kept as their source text; Wrangler only reads them as strings.
    if (DATE.test(token) || DATE_TIME.test(token) || TIME.test(token)) return token
    this.fail(`invalid value ${JSON.stringify(token)}`)
  }

  parseBasicString() {
    this.pos++ // opening quote
    let out = ''
    for (;;) {
      if (this.eof()) this.fail('unterminated string')
      const ch = this.peek()
      if (ch === '"') { this.pos++; return out }
      if (ch === '\n' || ch === '\r') this.fail('new lines are not allowed in a single-line string')
      if (ch === '\\') { out += this.parseEscape(); continue }
      out += ch
      this.pos++
    }
  }

  parseEscape() {
    const ch = this.peek(1)
    const simple = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }
    if (Object.hasOwn(simple, ch)) { this.pos += 2; return simple[ch] }
    if (ch === 'u' || ch === 'U') {
      const length = ch === 'u' ? 4 : 8
      const hex = this.src.slice(this.pos + 2, this.pos + 2 + length)
      if (!new RegExp(`^[0-9A-Fa-f]{${length}}$`).test(hex)) this.fail('invalid unicode escape')
      const code = parseInt(hex, 16)
      if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) this.fail('invalid unicode scalar value')
      this.pos += 2 + length
      return String.fromCodePoint(code)
    }
    this.fail(`invalid escape \\${ch ?? ''}`)
  }

  parseMultilineBasicString() {
    this.pos += 3
    this.newline() // a newline right after the opening delimiter is trimmed
    let out = ''
    for (;;) {
      if (this.eof()) this.fail('unterminated multi-line string')
      if (this.startsWith('"""')) {
        let quotes = 3
        while (this.peek(quotes) === '"' && quotes < 5) quotes++
        out += '"'.repeat(quotes - 3)
        this.pos += quotes
        return out
      }
      const ch = this.peek()
      if (ch === '\\') {
        // A line-ending backslash trims the newline and all following whitespace.
        let look = this.pos + 1
        while (this.src[look] === ' ' || this.src[look] === '\t') look++
        if (this.src[look] === '\n' || this.src.startsWith('\r\n', look)) {
          this.pos = look
          for (;;) {
            this.skipSpaces()
            if (!this.newline()) break
          }
          continue
        }
        out += this.parseEscape()
        continue
      }
      if (this.newline()) { out += '\n'; continue }
      out += ch
      this.pos++
    }
  }

  parseLiteralString() {
    this.pos++
    const start = this.pos
    while (!this.eof() && this.peek() !== "'") {
      if (this.peek() === '\n' || this.peek() === '\r') this.fail('new lines are not allowed in a single-line literal string')
      this.pos++
    }
    if (this.eof()) this.fail('unterminated literal string')
    const value = this.src.slice(start, this.pos)
    this.pos++
    return value
  }

  parseMultilineLiteralString() {
    this.pos += 3
    this.newline()
    let out = ''
    for (;;) {
      if (this.eof()) this.fail('unterminated multi-line literal string')
      if (this.startsWith("'''")) {
        let quotes = 3
        while (this.peek(quotes) === "'" && quotes < 5) quotes++
        out += "'".repeat(quotes - 3)
        this.pos += quotes
        return out
      }
      if (this.newline()) { out += '\n'; continue }
      out += this.peek()
      this.pos++
    }
  }

  parseArray() {
    this.pos++
    const array = []
    for (;;) {
      this.skipBlank()
      if (this.peek() === ']') { this.pos++; return array }
      if (this.eof()) this.fail('unterminated array')
      array.push(this.parseValue())
      this.skipBlank()
      if (this.peek() === ',') { this.pos++; continue }
      if (this.peek() === ']') { this.pos++; return array }
      this.fail(`expected "," or "]" in array, found ${JSON.stringify(this.peek() ?? 'end of file')}`)
    }
  }

  parseInlineTable() {
    this.pos++
    const table = {}
    for (;;) {
      this.skipBlank()
      if (this.peek() === '}') { this.pos++; break }
      if (this.eof()) this.fail('unterminated inline table')
      const keys = this.parseKey()
      if (this.peek() !== '=') this.fail(`expected "=" after key ${keys.join('.')}`)
      this.pos++
      this.skipSpaces()
      this.assign(table, keys, this.parseValue(), true)
      this.skipBlank()
      if (this.peek() === ',') { this.pos++; continue }
      if (this.peek() === '}') { this.pos++; break }
      this.fail(`expected "," or "}" in inline table, found ${JSON.stringify(this.peek() ?? 'end of file')}`)
    }
    this.inline.add(table)
    return table
  }
}

function isTable(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
