import { cloneDeep } from 'lodash';
import { OpenAPIObject } from './openapi-typings';

/**
 * Base used to resolve a relative `$self`, as the retrieval URI of the document is not known here
 */
const DEFAULT_BASE = 'https://ng-openapi-gen.invalid/';

/**
 * OpenAPI 3.2 allows a document to declare its own URI in `$self`, which is then the base URI for
 * relative references. The generator resolves references within the document only, so references
 * which point to the document itself through that URI are rewritten to the local `#/...` form.
 * References to other documents are left untouched.
 * Returns the given object when there is no `$self`, or a rewritten copy otherwise.
 */
export function localizeSelfReferences(openApi: OpenAPIObject): OpenAPIObject {
  const self = (openApi as any).$self;
  if (typeof self !== 'string' || self === '') {
    return openApi;
  }
  const selfUri = resolveUri(self, DEFAULT_BASE).split('#')[0];
  const result = cloneDeep(openApi);
  const visited = new Set<any>();

  const localize = (ref: string, base: string): string => {
    const hash = ref.indexOf('#');
    // Fragment-only references are already local
    if (hash <= 0) {
      return ref;
    }
    return resolveUri(ref.substring(0, hash), base) === selfUri ? ref.substring(hash) : ref;
  };

  const walk = (node: any, base: string) => {
    if (!node || typeof node !== 'object' || visited.has(node)) {
      return;
    }
    visited.add(node);
    // A schema with $id changes the base URI for everything inside it
    if (typeof node.$id === 'string') {
      base = resolveUri(node.$id, base);
    }
    if (typeof node.$ref === 'string') {
      node.$ref = localize(node.$ref, base);
    }
    // The discriminator mapping values may be URI references as well
    const discriminator = node.discriminator;
    if (discriminator && typeof discriminator === 'object') {
      const mapping = discriminator.mapping || {};
      for (const key of Object.keys(mapping)) {
        if (typeof mapping[key] === 'string') {
          mapping[key] = localize(mapping[key], base);
        }
      }
      if (typeof discriminator.defaultMapping === 'string') {
        discriminator.defaultMapping = localize(discriminator.defaultMapping, base);
      }
    }
    // Security requirements may name a Security Scheme by URI
    if (Array.isArray(node.security)) {
      node.security = node.security.map((requirement: any) => {
        const renamed: any = {};
        for (const key of Object.keys(requirement)) {
          renamed[localize(key, base)] = requirement[key];
        }
        return renamed;
      });
    }
    Object.values(node).forEach(value => walk(value, base));
  };

  walk(result, selfUri);
  return result;
}

/**
 * Resolves a URI reference, returning it unchanged when it cannot be resolved against the base
 * (such as a relative reference against a URN)
 */
function resolveUri(reference: string, base: string): string {
  try {
    return new URL(reference, base).href;
  } catch {
    return reference;
  }
}
