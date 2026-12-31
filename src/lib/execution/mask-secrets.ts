import { canonicalNodeType } from './engine/graph';
import { asRecord, dataFields } from './node-data';

// HTTP steps hold keys of other services: in headers, but as easily in the
// address (?token=…, or the path of a webhook) or the body. Wherever steps are
// shown or handed to somebody who may not change them, they go through here.

export const HIDDEN = '••••••';

const REFERENCES = /\{\{[^}]*\}\}/g;
/** Only {{references}} to other steps, maybe after "Bearer": nothing to hide. */
const isOpen = (value: string) => value.replace(REFERENCES, '').replace(/^\s*(bearer|basic|token)\b/i, '').trim() === '';
const hide = (value: unknown) => (typeof value === 'string' && isOpen(value) ? value : value == null ? value : HIDDEN);

const HARMLESS_HEADERS = /^(content-type|accept|accept-language)$/i;
const SECRET_NAMES = /api[-_]?key|token|secret|passw|authorization|credential/i;

function maskHeaders(headers: unknown) {
  const text = String(headers ?? '');
  const one = (name: string, value: unknown) => (HARMLESS_HEADERS.test(name.trim()) ? value : hide(value));
  if (/^\s*\{(?!\{)/.test(text)) {
    try {
      return JSON.stringify(Object.fromEntries(Object.entries(asRecord(JSON.parse(text))).map(([name, value]) => [name, one(name, value)])));
    } catch {
      return HIDDEN;
    }
  }
  return text
    .split('\n')
    .map((line) => {
      const colon = line.indexOf(':');
      if (colon < 1) return hide(line);
      const value = line.slice(colon + 1).trim();
      return `${line.slice(0, colon)}: ${one(line.slice(0, colon), value)}`;
    })
    .join('\n');
}

/** Keeps which server is called, nothing else. */
function maskUrl(url: unknown) {
  const text = String(url ?? '').trim();
  if (isOpen(text)) return text;
  const parts = text.match(/^(https?:\/\/)(?:[^/?#@]*@)?([^/?#@:]+(?::\d+)?)([/?#].*)?$/i);
  if (!parts) return HIDDEN;
  const [, scheme, host, rest = ''] = parts;
  return `${scheme}${host}${rest.length > 1 ? `/${HIDDEN}` : rest}`;
}

function maskData(type: string, data: Record<string, unknown>) {
  const masked = { ...data };
  if (type === 'httpNode') {
    if (data.headers) masked.headers = maskHeaders(data.headers);
    if (data.url) masked.url = maskUrl(data.url);
    if (data.body) masked.body = hide(data.body);
  }
  // A test value of a form field called "api_key" goes into a header just the same.
  if (Array.isArray(data.fields)) {
    masked.fields = dataFields(data).map((field) =>
      SECRET_NAMES.test(`${field.name ?? ''} ${field.label ?? ''}`) && field.value ? { ...field, value: HIDDEN } : field
    );
  }
  // Imported files can hold settings no step of ours uses.
  for (const [name, value] of Object.entries(data)) if (SECRET_NAMES.test(name) && typeof value === 'string') masked[name] = hide(value);
  return masked;
}

/** The same steps without the keys in them. */
export function maskSecrets<T>(nodes: T): T {
  if (!Array.isArray(nodes)) return nodes;
  return nodes.map((node) => {
    const { type, data } = asRecord(node);
    if (!data || typeof data !== 'object') return node;
    return { ...node, data: maskData(canonicalNodeType(typeof type === 'string' ? type : undefined), asRecord(data)) };
  }) as T;
}

/** For the copy of the steps that is kept with a run: { nodes, edges }. */
export function maskDefinition<T>(definition: T): T {
  const { nodes } = asRecord(definition);
  return Array.isArray(nodes) ? { ...definition, nodes: maskSecrets(nodes) } : definition;
}
