import { XMLParser } from 'fast-xml-parser'

/**
 * XML reports from other platforms (JUnit, NUnit, PIT, JaCoCo, Cobertura; docs/multiplatform.md).
 * Every element is parsed as an array so single and repeated children read the same way;
 * attributes are plain strings on the element object. DOCTYPE entities are not expanded.
 */
export type XmlNode = { [key: string]: unknown }

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  textNodeName: '#text',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  // `<lineNumber>12</lineNumber>` → { '#text': '12' } like every other element.
  alwaysCreateTextNode: true,
  isArray: (_name, _path, _leaf, isAttribute) => !isAttribute,
})

export function parseXml(text: string): XmlNode {
  return parser.parse(text) as XmlNode
}

/** Child elements named `name` (always an array). */
export function children(node: XmlNode | undefined, name: string): XmlNode[] {
  const value = node?.[name]
  if (!Array.isArray(value)) return []
  return value.filter((v): v is XmlNode => typeof v === 'object' && v !== null)
}

/** Whether `node` has a `name` child, including empty ones such as `<skipped/>`. */
export function has(node: XmlNode | undefined, name: string): boolean {
  const value = node?.[name]
  return Array.isArray(value) && value.length > 0
}

export const first = (node: XmlNode | undefined, name: string): XmlNode | undefined =>
  children(node, name)[0]

/** Attribute value as a string, or undefined. */
export function attr(node: XmlNode | undefined, name: string): string | undefined {
  const value = node?.[name]
  return typeof value === 'string' ? value : undefined
}

/** Text of a leaf element such as `<lineNumber>12</lineNumber>`. */
export function text(node: XmlNode | undefined, name: string): string | undefined {
  const child = children(node, name)[0]
  const value = child?.['#text']
  return typeof value === 'string' ? value : undefined
}

export const num = (value: string | undefined, fallback = 0): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}
