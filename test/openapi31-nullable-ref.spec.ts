import { NgOpenApiGen } from '../lib/ng-openapi-gen';
import { OpenAPIObject } from '../lib/openapi-typings';
import options from './openapi31-nullable-ref.config.json';
import nullableRefSpec from './openapi31-nullable-ref.json';
const spec = nullableRefSpec as OpenAPIObject;

const gen = new NgOpenApiGen(spec, options);
gen.generate();

describe('OpenAPI 3.1 nullable array of $ref Tests', () => {
  it('should keep the model referenced by a nullable array property', () => {
    expect(gen.models.get('ItemListResponse')).toBeDefined();
    expect(gen.models.get('Entry')).toBeDefined();
  });
});
