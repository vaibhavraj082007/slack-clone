import { describe, expect, it } from 'vitest'
import { renderText } from '../src/utils/renderText.jsx'

describe('renderText', () => {
  it('renders plain text and handles empty input', () => {
    expect(renderText('')).toEqual([''])
    expect(renderText(null)).toEqual([''])
    expect(renderText('hello world')).toEqual(['hello world'])
  })

  it('parses bold, code, links, and @mentions in order', () => {
    const out = renderText('Hey @Ada check **this** and `npm test` at https://example.com/docs')
    expect(out[0]).toBe('Hey ')
    expect(out[1].type).toBe('span')
    expect(out[1].props.className).toBe('mention')
    expect(out[1].props.children).toBe('@Ada')

    expect(out[3].type).toBe('strong')
    expect(out[3].props.children).toBe('this')

    expect(out[5].type).toBe('code')
    expect(out[5].props.children).toBe('npm test')

    expect(out[7].type).toBe('a')
    expect(out[7].props.href).toBe('https://example.com/docs')
    expect(out[7].props.target).toBe('_blank')
    expect(out[7].props.rel).toBe('noreferrer')
  })
})
