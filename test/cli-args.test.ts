import { describe, expect, it } from 'vitest'
import { parseArgs } from '../src/cli-args.js'

describe('parseArgs', () => {
  it('defaults to tree format, no confidence, no text', () => {
    const opts = parseArgs([])
    expect(opts.format).toBe('tree')
    expect(opts.confidence).toBe(false)
    expect(opts.text).toBeUndefined()
  })

  it('joins positional args into the text', () => {
    expect(parseArgs(['太郎は花子に本を渡した。']).text).toBe('太郎は花子に本を渡した。')
  })

  it('parses -f/--format', () => {
    expect(parseArgs(['-f', 'json']).format).toBe('json')
    expect(parseArgs(['--format', 'list']).format).toBe('list')
  })

  it('rejects an invalid format value', () => {
    expect(() => parseArgs(['-f', 'nope'])).toThrow(/invalid --format/)
  })

  it('rejects --format with no value', () => {
    expect(() => parseArgs(['-f'])).toThrow(/invalid --format/)
  })

  it('parses -c/--confidence', () => {
    expect(parseArgs(['-c']).confidence).toBe(true)
    expect(parseArgs(['--confidence']).confidence).toBe(true)
  })

  it('parses --model and --dic', () => {
    const opts = parseArgs(['--model', '/tmp/m.json', '--dic', '/tmp/dic'])
    expect(opts.model).toBe('/tmp/m.json')
    expect(opts.dicPath).toBe('/tmp/dic')
  })

  it('parses -h/--help and -v/--version', () => {
    expect(parseArgs(['-h']).help).toBe(true)
    expect(parseArgs(['--version']).version).toBe(true)
  })

  it('defaults --chunk to list format when tree was not explicitly requested', () => {
    expect(parseArgs(['--chunk']).format).toBe('list')
  })

  it('rejects --chunk combined with an explicit tree format', () => {
    expect(() => parseArgs(['--chunk', '-f', 'tree'])).toThrow(/--chunk/)
  })

  it('allows --chunk with an explicit json format', () => {
    expect(parseArgs(['--chunk', '-f', 'json']).format).toBe('json')
  })

  it('rejects unknown options', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(/unknown option/)
  })
})
