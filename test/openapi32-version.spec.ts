import { NgOpenApiGen } from '../lib/ng-openapi-gen';
import { OpenAPIObject } from '../lib/openapi-typings';
import { generate, read, typeCheck } from './openapi32-utils';
import options from './openapi32-version.config.json';
import spec from './openapi32-version.json';

describe('OpenAPI 3.2 version and tags', () => {
  it('accepts 3.2.x and rejects later versions', () => {
    const create = (openapi: string) => new NgOpenApiGen({ ...spec, openapi } as unknown as OpenAPIObject, { ...options });
    expect(() => create('3.2.0')).not.toThrow();
    expect(() => create('3.2.7')).not.toThrow();
    expect(() => create('3.3.0')).toThrow(/Unsupported OpenAPI version/);
  });

  it('documents the tag summary and generates code which compiles', () => {
    const gen = generate(spec, options);
    expect(read(gen, 'services/pets.service.ts')).toMatch(/\* Pet operations\n \*\n \* Everything about pets/);
    // Nothing of the optional runtime code is added when no 3.2 feature needs it
    expect(read(gen, 'request-builder.ts')).not.toMatch(/querystring|sequentialBody|multipartBody/);
    expect(typeCheck(gen)).toEqual([]);
  }, 60000);
});
